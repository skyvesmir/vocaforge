import { seal } from '../server/release.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, lstat, unlink, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { serve } from '../server/astra-gateway.mjs';

const run = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), 'astra-gateway-'));
const services = new Set();
const db = join(directory, 'fixture.sqlite');
const normal = process.argv[2] ? resolve(process.argv[2]) : join(directory, 'normal');
const tester = process.argv[3] ? resolve(process.argv[3]) : join(directory, 'tester');
const live = { dist: normal, port: 0, fixture: true, db };
const writeHeaders = { 'Content-Type': 'application/json', 'X-VF': '1' };

async function syntheticBuild(path, tester, protocol = 1) {
  await mkdir(join(path, 'static'), { recursive: true });
  await writeFile(join(path, '_worker.js'), `export default { fetch(req) {
    if (new URL(req.url).pathname === '/api/health') return Response.json(${JSON.stringify({ tester, protocol })});
    return new Response('synthetic app');
  }}`);
  await writeFile(join(path, 'static', 'test.js'), 'export default true;');
  await seal(path);
}

async function start(options) {
  const service = await serve(options);
  services.add(service);
  return service;
}

async function stop(service) {
  await new Promise((done, fail) => service.server.close(error => error ? fail(error) : done()));
  services.delete(service);
}

async function exchange(service, path, { method = 'GET', data, cookie, headers = {}, status = 200, lose = false } = {}) {
  const payload = data === undefined ? undefined : JSON.stringify(data);
  const requestHeaders = {
    ...(payload === undefined ? {} : { ...writeHeaders, 'Content-Length': Buffer.byteLength(payload) }),
    ...(cookie ? { Cookie: cookie } : {}),
    ...headers
  };
  return new Promise((done, fail) => {
    const req = httpRequest(service.origin + path, { method, headers: requestHeaders }, res => {
      try {
        assert.equal(res.statusCode, status, method + ' ' + path);
      } catch (error) {
        res.resume();
        fail(error);
        return;
      }
      if (lose) {
        // Headers are sent after SQLite commits. Abort before reading the acknowledgment body.
        res.destroy();
        done();
        return;
      }
      const chunks = [];
      res.on('error', fail);
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString();
          const body = res.headers['content-type']?.includes('application/json') ? JSON.parse(raw) : raw;
          done({ body, headers: res.headers });
        } catch (error) {
          fail(error);
        }
      });
    });
    req.setTimeout(15_000, () => req.destroy(new Error('gateway request timed out')));
    req.on('error', fail);
    req.end(payload);
  });
}

const cookieOf = response => response.headers['set-cookie'][0].split(';')[0];
const login = async (service, uid) => {
  const response = await exchange(service, '/astra/fixture', { method: 'POST', data: { uid } });
  assert.equal(response.body.user.uid, uid);
  assert.match(response.headers['set-cookie'][0], /HttpOnly; SameSite=Lax$/);
  return cookieOf(response);
};
const get = async (service, cookie, owner, status = 200) =>
  (await exchange(service, '/astra/snapshot?owner=' + owner, { cookie, status })).body;
const write = async (service, cookie, data, status = 200, extra = {}) =>
  (await exchange(service, '/astra/snapshot', { method: 'PUT', data, cookie, status, ...extra }))?.body;
const entry = i => ({ card_id: 'card-' + i % 77, reviewed_at: 1700000000000 + Math.floor(i / 2),
  grade: i % 4 + 1, eventId: randomUUID(), elapsed_days: null });
const rows = size => ({ cards: {}, logs: Array.from({ length: size }, (_, i) => entry(i)),
  daily: {}, settings: {}, seen: {}, reviewCount: size });
const operation = (base, data, owner = 'alice', mode = 'merge') => ({ owner, base, op: randomUUID(), data, mode });

function checkSnapshot(s, op, revision, lastReplace = 0, lastReplaceOp = null) {
  assert.equal(s.owner, op.owner);
  assert.equal(s.revision, revision);
  assert.equal(s.lastOp, op.op);
  assert.equal(s.lastReplace, lastReplace);
  assert.equal(s.lastReplaceOp, lastReplaceOp);
  assert.ok(Number.isSafeInteger(s.serverTime));
  assert.ok(Math.abs(Date.now() - s.serverTime) < 10000);
  assert.deepEqual(s.data, op.data);
}

async function copy(command, from, to) {
  return run(process.execPath, ['server/astra-gateway.mjs', command, from, to], {
    cwd: new URL('../', import.meta.url)
  });
}

try {
  if (!process.argv[2]) await syntheticBuild(normal, false);
  if (!process.argv[3]) await syntheticBuild(tester, true);
  const incompatible = join(directory, 'incompatible');
  await syntheticBuild(incompatible, false, 2);
  await assert.rejects(start({ ...live, dist: incompatible }), /protocol marker/);
  await assert.rejects(start({ ...live, publicOrigin: 'https://app.example.invalid' }), /loopback/);
  await assert.rejects(start({ ...live, dist: tester }), /tester build/);
  await assert.rejects(start({ dist: tester, port: 0, db }), /tester build/);
  await assert.rejects(start({ dist: tester, port: 0, publicOrigin: 'https://app.example.invalid',
    oauth: { clientId: 'synthetic', clientSecret: 'synthetic' } }), /tester build/);

  const testService = await start({ dist: tester, port: 0 });
  assert.equal((await exchange(testService, '/api/health')).body.tester, true);
  for (const route of ['/astra', '/astra/session', '/astra/login', '/astra/callback', '/astra/snapshot?owner=alice']) {
    await exchange(testService, route, { status: 404 });
  }
  for (const [route, method, data] of [
    ['/astra/fixture', 'POST', { uid: 'alice' }], ['/astra/logout', 'POST', { owner: 'alice' }],
    ['/astra/snapshot', 'PUT', operation(0, rows(0))]
  ]) {
    await exchange(testService, route, { method, data, status: 404 });
  }
  await stop(testService);

  const local = await start({ dist: normal, port: 0, db: join(directory, 'local.sqlite') });
  assert.deepEqual((await exchange(local, '/astra/session')).body, { user: null, enabled: false, fixture: false });
  await exchange(local, '/astra/fixture', { method: 'POST', data: { uid: 'alice' }, status: 404 });
  await exchange(local, '/astra/login', { status: 404 });
  await stop(local);

  let service = await start(live);
  assert.equal((await exchange(service, '/api/health')).body.tester, false);
  await exchange(service, '/', { headers: { Host: 'rebound.example.invalid' }, status: 421 });
  await exchange(service, '/static/config.js', { status: 404 });
  if (!process.argv[2]) {
    await symlink(db, join(normal, 'static', 'outside.sqlite'));
    await exchange(service, '/static/outside.sqlite', { status: 404 });
    await exchange(service, '/static/test.js');
    await assert.rejects(start(live), /private asset/);
    await unlink(join(normal,'static','outside.sqlite'));
    await writeFile(join(normal,'static','test.js'), 'mixed revision');
    await assert.rejects(start(live), /mixed asset revision/);
    await writeFile(join(normal,'static','test.js'), 'export default true;');
    console.log('PASS startup rejects unknown and mixed assets');
  }
  assert.deepEqual((await exchange(service, '/astra/session')).body, { user: null, enabled: true, fixture: true });
  await exchange(service, '/astra/fixture', { method: 'POST', data: { uid: 'real-user' }, status: 400 });
  await exchange(service, '/astra/login', { status: 404 });
  assert.deepEqual(await get(service, null, 'alice', 401), { error: 'authentication-required' });
  assert.deepEqual(await write(service, null, operation(0, rows(0)), 401), { error: 'authentication-required' });
  let alice = await login(service, 'alice');
  let bob = await login(service, 'bob');
  assert.equal((await exchange(service, '/astra/session', { cookie: alice })).body.user.uid, 'alice');
  assert.deepEqual(await get(service, bob, 'alice', 403), { error: 'owner-mismatch' });
  await get(service, alice, 'alice&owner=bob', 400);
  assert.deepEqual(await write(service, alice, operation(0, rows(0), 'bob'), 403), { error: 'owner-mismatch' });
  assert.deepEqual(await exchange(service, '/astra/logout', { method: 'POST', data: { owner: 'alice' }, cookie: bob, status: 403 })
    .then(r => r.body), { error: 'owner-mismatch' });
  await exchange(service, '/astra/logout', { method: 'POST', data: {}, cookie: bob, status: 400 });
  assert.equal((await exchange(service, '/astra/session', { cookie: bob })).body.user.uid, 'bob');
  const { revision: blankRevision, data: blankData, lastOp: blankOp, lastReplace: blankReplace,
    lastReplaceOp: blankReplaceOp } = await get(service, alice, 'alice');
  assert.deepEqual([blankRevision, blankData, blankOp, blankReplace, blankReplaceOp], [0, null, null, 0, null]);
  for (const headers of [{ Origin: 'https://foreign.example.invalid' }, { 'X-VF': '0' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    assert.deepEqual(await write(service, alice, operation(0, rows(0)), 403, { headers }), { error: 'request-origin' });
  }
  await write(service, alice, operation(0, rows(0)), 415, { headers: { 'Content-Type': 'text/plain' } });
  const separate = operation(0, rows(7), 'bob');
  await write(service, bob, separate);
  checkSnapshot(await get(service, bob, 'bob'), separate, 1);
  console.log('PASS tester rejects all Astra routes and auth settings, normal local mode, fixture auth, owner boundary and mutation headers');

  const many = rows(20001);
  // Distinct events may have identical review timestamps and the same card.
  Object.assign(many.logs[1], { card_id: many.logs[0].card_id, grade: many.logs[0].grade });
  let last;
  let revision = 0;
  for (const size of [1000, 1001, 2017, 20001]) {
    const data = { ...many, logs: many.logs.slice(0, size), reviewCount: size, updatedAt: size };
    last = operation(revision, data);
    assert.deepEqual(await write(service, alice, last), { owner: 'alice', revision: ++revision, op: last.op });
    checkSnapshot(await get(service, alice, 'alice'), last, revision);
  }

  assert.deepEqual(await write(service, alice, { ...last, data: { ...many, settings: { newPerDay: 20 } } }, 422),
    { error: 'operation-conflict' });
  const invalid = operation(revision, { ...many, daily: { '0000-01-01': {} } });
  await write(service, alice, invalid, 400);
  const short = operation(revision, { ...many, logs: many.logs.slice(1) });
  assert.deepEqual(await write(service, alice, short, 422), { error: 'log-history-conflict' });
  assert.deepEqual(await write(service, alice, short, 422), { error: 'log-history-conflict' });
  checkSnapshot(await get(service, alice, 'alice'), last, revision);
  console.log('PASS SQLite HTTP round trips for 1000, 1001, 2017 and 20001 logs, legitimate repeated review, invalid day and durable log conflict');

  const lost = operation(revision, { ...many, updatedAt: 20002 });
  await write(service, alice, lost, 200, { lose: true });
  revision++;
  await stop(service);
  service = await start(live);
  await get(service, alice, 'alice', 401); // Session state is intentionally process-local.
  alice = await login(service, 'alice');
  bob = await login(service, 'bob');
  checkSnapshot(await get(service, alice, 'alice'), lost, revision);
  assert.deepEqual(await write(service, alice, lost), { owner: 'alice', revision, op: lost.op });
  const left = operation(revision, { ...many, settings: { newPerDay: 17 } });
  const right = operation(revision, { ...many, settings: { newPerDay: 18 } });
  const rival = await login(service, 'alice');
  const contenders = [[alice, left], [rival, right]];
  const outcomes = await Promise.all([
    ...contenders.map(([cookie, data]) => fetch(service.origin + '/astra/snapshot', {
      method: 'PUT', headers: { ...writeHeaders, Cookie: cookie }, body: JSON.stringify(data)
    })),
    get(service, alice, 'alice')
  ]);
  assert.deepEqual(outcomes.slice(0, 2).map(response => response.status).sort(), [200, 409]);
  const winnerIndex = outcomes.findIndex(response => response.status === 200);
  const winner = contenders[winnerIndex][1];
  const loser = contenders[1 - winnerIndex][1];
  revision++;
  assert.equal((await outcomes[winnerIndex].json()).op, winner.op);
  assert.deepEqual(await outcomes[1 - winnerIndex].json(), { error: 'stale', owner: 'alice', revision });
  if (outcomes[2].revision === revision) checkSnapshot(outcomes[2], winner, revision);
  else checkSnapshot(outcomes[2], lost, revision - 1);
  checkSnapshot(await get(service, alice, 'alice'), winner, revision);
  assert.deepEqual(await write(service, alice, loser, 409), { error: 'stale', owner: 'alice', revision });
  assert.deepEqual(await write(service, alice, lost), { owner: 'alice', revision: revision - 1, op: lost.op });
  checkSnapshot(await get(service, bob, 'bob'), separate, 1);

  // A second user signed into the same browser must survive a stale Alice logout.
  const switched = await exchange(service, '/astra/fixture', { method: 'POST', cookie: alice, data: { uid: 'bob' } });
  const switchedCookie = cookieOf(switched);
  await get(service, alice, 'alice', 401);
  await exchange(service, '/astra/logout', { method: 'POST', data: { owner: 'alice' }, cookie: switchedCookie, status: 403 });
  checkSnapshot(await get(service, switchedCookie, 'bob'), separate, 1);
  await exchange(service, '/astra/logout', { method: 'POST', data: { owner: 'bob' }, cookie: switchedCookie });
  await get(service, switchedCookie, 'bob', 401);
  console.log('PASS lost HTTP acknowledgment then process-local session reset and durable replay, CAS race, coherent snapshot and account switch/logout');

  const archive = join(directory, 'archive.sqlite');
  const restored = join(directory, 'restored.sqlite');
  await copy('backup', db, archive); // SQLite backup while the writer holds WAL open.
  await assert.rejects(copy('backup', db, archive), /destination or SQLite sidecar/);
  await assert.rejects(copy('restore', archive, db), /destination or SQLite sidecar/);
  await writeFile(restored + '-wal', 'synthetic stale sidecar');
  await assert.rejects(copy('restore', archive, restored), /destination or SQLite sidecar/);
  await rm(restored + '-wal');
  const unsafeDir = join(directory, 'world-readable');
  await mkdir(unsafeDir, { mode: 0o755 });
  await chmod(unsafeDir, 0o755);
  await assert.rejects(copy('restore', archive, join(unsafeDir, 'unsafe.sqlite')), /private to this OS user/);

  await copy('restore', archive, restored);
  const info = await lstat(restored);
  assert.equal(info.mode & 0o777, 0o600);
  assert.equal(info.nlink, 1);
  await assert.rejects(start({ ...live, fixture: false, db: restored }), /different Astra mode/);
  await assert.rejects(start({ ...live, fixture: false, db: restored, publicOrigin: 'https://app.example.invalid',
    oauth: { clientId: 'synthetic', clientSecret: 'synthetic' } }), /different Astra mode/);
  const restoredService = await start({ ...live, db: restored });
  const restoredAlice = await login(restoredService, 'alice');
  const restoredBob = await login(restoredService, 'bob');
  checkSnapshot(await get(restoredService, restoredAlice, 'alice'), winner, revision);
  checkSnapshot(await get(restoredService, restoredBob, 'bob'), separate, 1);
  await get(restoredService, restoredBob, 'alice', 403);
  assert.deepEqual(await write(restoredService, restoredAlice, loser, 409), { error: 'stale', owner: 'alice', revision });
  assert.deepEqual(await write(restoredService, restoredAlice, lost), { owner: 'alice', revision: revision - 1, op: lost.op });
  const replacement = operation(revision, rows(0), 'alice', 'replace');
  await write(restoredService, restoredAlice, replacement);
  checkSnapshot(await get(restoredService, restoredAlice, 'alice'), replacement, revision + 1, revision + 1, replacement.op);
  const followup = operation(revision + 1, rows(1));
  await write(restoredService, restoredAlice, followup);
  checkSnapshot(await get(restoredService, restoredAlice, 'alice'), followup, revision + 2, revision + 1, replacement.op);
  const staleReplace = operation(revision + 1, rows(0), 'alice', 'replace');
  await write(restoredService, restoredAlice, staleReplace, 409);
  checkSnapshot(await get(restoredService, restoredAlice, 'alice'), followup, revision + 2, revision + 1, replacement.op);
  checkSnapshot(await get(service, rival, 'alice'), winner, revision); // Restore remains isolated.
  await stop(restoredService);

  const resetArchive = join(directory, 'reset-archive.sqlite');
  const resetRestore = join(directory, 'reset-restored.sqlite');
  await copy('backup', restored, resetArchive);
  await copy('restore', resetArchive, resetRestore);
  const recoveredService = await start({ ...live, db: resetRestore });
  const recoveredAlice = await login(recoveredService, 'alice');
  checkSnapshot(await get(recoveredService, recoveredAlice, 'alice'), followup, revision + 2, revision + 1, replacement.op);
  await stop(recoveredService);

  const tampered = new DatabaseSync(restored);
  try {
    tampered.prepare('DELETE FROM operations WHERE owner = ? AND op = ?').run('alice', replacement.op);
  } finally {
    tampered.close();
  }
  const failedRestore = join(directory, 'failed.sqlite');
  await assert.rejects(copy('restore', restored, failedRestore), /operation history does not match/);
  await assert.rejects(lstat(failedRestore), { code: 'ENOENT' });
  console.log('PASS live WAL backup, verified offline copy, intact restored snapshots and receipts, persistent replacement marker, isolation and overwrite/sidecar/mode/corruption guards');
} finally {
  await Promise.all([...services].map(stop));
  await rm(directory, { recursive: true, force: true });
}
