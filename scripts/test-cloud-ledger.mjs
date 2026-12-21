import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import postgres from 'postgres';
import { createLedger } from '../server/cloud/ledger.mjs';

const { VF_LEDGER_TEST_SOCKET: path, VF_LEDGER_TEST_USER: username } = process.env;
const database = 'vf_ledger';
assert.ok(path && isAbsolute(path) && /\/\.s\.PGSQL\.\d+$/.test(path) && username,
  'Set VF_LEDGER_TEST_SOCKET and VF_LEDGER_TEST_USER for the dedicated local vf_ledger database');
const sql = postgres({ path, database, username, max: 12, prepare: false });
const alpha = crypto.randomUUID();
const bravo = crypto.randomUUID();
const large = crypto.randomUUID();
const session = crypto.randomUUID();
const midnight = Date.parse('2026-12-18T15:00:00Z');
const day = '2026-12-18';
const op = (kind, fields) => ({ id: crypto.randomUUID(), kind, at: midnight, ...fields });
const study = (ms = 1) => op('study', { day, ms });
const reduce = (state, cmd, now) => {
  const date = cmd.kind === 'answer' ? new Date(cmd.at - cmd.offset * 60_000).toISOString().slice(0, 10) : cmd.day;
  if (cmd.invalid) throw Object.assign(new Error('test operation rejected'), { status: 400 });
  const patch = { updatedAt: now };
  if (cmd.kind === 'study') return { ...patch, daily: { [date]: { studyMs: (state.daily[date]?.studyMs ?? 0) + cmd.ms } } };
  if (cmd.kind === 'settings') return { ...patch, settings: { ...state.settings, ...cmd.patch } };
  if (cmd.kind === 'seen') {
    return { ...patch, seen: Object.fromEntries(Object.entries(cmd.patch).map(([id, time]) =>
      [id, Math.max(time, state.seen[id] ?? 0)])) };
  }
  if (cmd.kind === 'baseline') {
    return { ...patch, dailyFixed: { [date]: { ...state.dailyFixed[date], dueTotal: 1 } } };
  }
  if (cmd.kind === 'answer') {
    assert.equal(Object.keys(state.cards).length, state.cards[cmd.cardId] ? 1 : 0);
    assert.equal(Object.keys(state.daily).length, state.daily[date] ? 1 : 0);
    assert.equal(Object.keys(state.seen).length, state.seen[cmd.cardId] ? 1 : 0);
    const count = (state.cards[cmd.cardId]?.reps ?? 0) + 1;
    const currentSession = state.sessions[cmd.sessionId];
    if (currentSession) assert.equal(currentSession.startedAt, cmd.startedAt);
    const dueDone = (currentSession?.dueDone ?? 0) + 1;
    return { ...patch, cards: { [cmd.cardId]: { reps: count } }, reviewCount: state.reviewCount + 1,
      ...(cmd.sessionId ? { sessions: { [cmd.sessionId]: { dueDone, startedAt: cmd.startedAt } } } : {}),
      log: { id: cmd.id, date, seen: state.seen[cmd.cardId] ?? 0, fixed: state.dailyFixed[date]?.dueTotal ?? 0, dueDone } };
  }
  throw new Error('Unexpected test operation');
};
const validateRestore = data => {
  assert.equal(typeof data.reviewCount, 'number');
  assert.ok(Array.isArray(data.logs));
  return true;
};
const ledger = createLedger(sql, reduce, validateRestore, {fixture:true});
const push = (owner, epoch, ops) => ledger.push(owner, { owner, epoch, ops });
const pull = (owner, epoch = 0, after = 0, until) =>
  ledger.pull(owner, { owner, epoch, after, ...(until === undefined ? {} : { until }) });
const revisions = (first, last) => Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
const reject = (request, status) => assert.rejects(request, { status });

try {
  const [{ current_database }] = await sql`select current_database()`;
  assert.equal(current_database, database);
  if (!(await sql`select 1 from information_schema.schemata where schema_name = 'vf_cloud'`).length) {
    const migration = new URL('../supabase/migrations/202612180001_vf_cloud_ledger.sql', import.meta.url);
    await sql.unsafe(await readFile(migration, 'utf8'));
  }
  const [constraint] = await sql`
    select pg_get_constraintdef(oid) as definition from pg_constraint
    where conrelid = 'vf_cloud.projection'::regclass and conname = 'projection_kind_check'`;
  if (constraint.definition.includes('<= 4')) {
    const migration = new URL('../supabase/migrations/202612180002_vf_cloud_sessions.sql', import.meta.url);
    await sql.unsafe(await readFile(migration, 'utf8'));
  }
  assert.deepEqual((await pull(alpha)).changes, []);
  assert.equal((await pull(alpha)).until, 0);
  await reject(ledger.push(alpha, { owner: bravo, epoch: 0, ops: [study()] }), 403);
  await reject(ledger.pull(bravo, { owner: alpha, epoch: 0, after: 0 }), 403);
  await reject(pull(alpha, 0, -1), 400);
  await reject(pull(alpha, 0, 0, 1), 400);
  await reject(pull(alpha, 1), 409);
  await reject(push(alpha, 0, []), 400);
  await reject(push(alpha, 0, Array.from({ length: 33 }, () => study())), 400);
  const first = study(10);
  await reject(push(alpha, 0, [first, first]), 400);
  await reject(push(alpha, 0, [first, { ...study(), invalid: true }]), 400);
  assert.equal((await pull(alpha)).until, 0, 'rejection rolls back the complete batch');
  const reordered = { ms: first.ms, day: first.day, at: first.at, kind: first.kind, id: first.id.toUpperCase() };
  const duplicates = await Promise.all(Array.from({ length: 8 }, (_, i) => push(alpha, 0, [i % 2 ? first : reordered])));
  assert.ok(duplicates.every(result => result.revision === 1 && result.receipts[0].revision === 1));
  await reject(push(alpha, 0, [{ ...first, ms: 11 }]), 409);
  const concurrent = await Promise.all(Array.from({ length: 16 }, () => push(alpha, 0, [study(5)])));
  assert.deepEqual(concurrent.map(result => result.revision).sort((a, b) => a - b), revisions(2, 17));
  const last = (await pull(alpha)).changes.at(-1);
  assert.equal(last.patch.daily[day].studyMs, 90, 'per-owner row lock preserves every concurrent increment');
  const bravoFirst = await push(bravo, 0, [first]);
  assert.equal(bravoFirst.revision, 1, 'operation IDs are scoped to the authenticated owner');
  assert.equal((await pull(bravo)).changes.at(-1).patch.daily[day].studyMs, 10);
  const seen = op('seen', { patch: { word_one: 100, word_two: 500 } });
  const midnightOps = [seen, op('seen', { patch: { word_one: 50 } }), op('baseline', { day: '2026-12-19' }),
    op('answer', { cardId: 'word_one', sessionId: session, at: midnight - 1, startedAt: midnight - 2, offset: -540 }),
    op('answer', { cardId: 'word_one', sessionId: session, startedAt: midnight - 2, offset: -540 }),
    op('answer', { cardId: 'word_two', offset: 300 })];
  await push(alpha, 0, midnightOps);
  const boundary = (await pull(alpha, 0, 17)).changes;
  assert.deepEqual(boundary.map(row => row.revision), [18, 19, 20, 21, 22, 23]);
  assert.equal(boundary[1].patch.seen.word_one, 100);
  assert.deepEqual(boundary.slice(3).map(row => [row.patch.log.date, row.patch.log.seen, row.patch.log.fixed, row.patch.log.dueDone, row.patch.reviewCount]),
    [['2026-12-18', 100, 0, 1, 1], ['2026-12-19', 100, 1, 2, 2], ['2026-12-18', 500, 0, 1, 3]]);
  assert.equal(boundary[4].patch.cards.word_one.reps, 2);
  assert.ok(boundary.every(row => !Object.hasOwn(row.patch, 'sessions')), 'session projection remains private across day boundaries');
  await push(bravo, 0, [op('answer', { cardId: 'word_one', sessionId: session, startedAt: midnight - 15, offset: -540 })]);
  assert.equal((await pull(bravo, 0, 1)).changes[0].patch.log.dueDone, 1, 'same session ID is independent for another owner');
  for (let i = 0; i < 3; i++) await push(alpha, 0, Array.from({ length: 32 }, () => study()));
  const oldPage = await pull(alpha);
  assert.deepEqual(oldPage.changes.map(change => change.revision), revisions(1, 100));
  assert.equal(oldPage.until, 119);
  const data = { cards: { word_one: { reps: 100 } }, logs: [{ historic: true }], reviewCount: 200,
    daily: {}, settings: { newPerDay: 25 }, seen: { word_one: 1000 }, dailyFixed: { '2026-12-19': { dueTotal: 1 } } };
  const restore = op('restore', { base: 119, data });
  await reject(push(alpha, 0, [restore, study()]), 400);
  await reject(push(alpha, 0, [{ ...restore, base: 118 }]), 409);
  await reject(push(alpha, 0, [{ ...restore, data: {} }]), 400);
  const restored = await push(alpha, 0, [restore]);
  assert.deepEqual([restored.epoch, restored.revision], [1, 120]);
  const oldTail = await pull(alpha, oldPage.epoch, 100, oldPage.until);
  assert.equal(oldTail.epoch, 0, 'pinned pull reflects its own watermark when a newer restore commits');
  assert.deepEqual(oldTail.changes.map(change => change.revision), revisions(101, 119));
  await reject(push(alpha, 0, [study()]), 409);
  await reject(push(alpha, 0, [first, study()]), 409);
  const replays = await Promise.all([push(alpha, 0, [restore]), push(alpha, 0, [first])]);
  assert.deepEqual(replays.map(result => [result.epoch, result.revision, result.receipts[0].revision]), [[1, 120, 120], [1, 120, 1]]);
  assert.equal((await pull(alpha, 0, 119)).epoch, 1);
  assert.deepEqual((await pull(alpha, 0, 119)).changes[0].patch, { replace: data });
  await reject(pull(alpha, 0, 120), 409);
  await reject(pull(alpha, 1, 119), 409);
  await push(alpha, 1, [op('answer', { cardId: 'word_one', sessionId: session, startedAt: midnight - 20, offset: -540 }),
    op('answer', { cardId: 'word_two', offset: 300 }), study(25)]);
  const post = (await pull(alpha, 1, 120)).changes;
  assert.deepEqual(post.map(row => row.revision), [121, 122, 123]);
  assert.equal(post[0].patch.cards.word_one.reps, 101);
  assert.equal(post[0].patch.reviewCount, 201);
  assert.equal(post[0].patch.log.fixed, 1);
  assert.equal(post[0].patch.log.dueDone, 1, 'restore cleared the previous generation of private session counters');
  assert.equal(post[1].patch.cards.word_two.reps, 1, 'an omitted card from the prior generation was cleared');
  assert.equal(post[1].patch.log.seen, 0, 'an omitted seen record from the prior generation was cleared');
  assert.equal(post[2].patch.daily[day].studyMs, 25, 'an omitted day from the prior generation was cleared');
  const anyRestore = op('restore', { base: 123, data });
  const race = await Promise.allSettled([push(alpha, 1, [anyRestore]), push(alpha, 1, [study()])]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(race.find(result => result.status === 'rejected').reason.status, 409);
  const postRace = await pull(alpha, 1, 123);
  assert.equal(postRace.until, 124);
  assert.equal(postRace.changes.length, 1);
  const settings = size => op('settings', { patch: { sample: 'x'.repeat(size) } });
  await push(large, 0, [settings(425_000), settings(425_000), settings(425_000), settings(1_100_000)]);
  const page = await pull(large);
  assert.deepEqual(page.changes.map(change => change.revision), [1, 2]);
  const next = await pull(large, 0, 2, page.until);
  assert.deepEqual(next.changes.map(change => change.revision), [3]);
  const end = await pull(large, 0, 3, page.until);
  assert.deepEqual(end.changes.map(change => change.revision), [4]);
  await sql.begin(async tx => {
    await tx`set local role vf_api`;
    const visibleWithoutOwner = await tx`select owner from vf_cloud.account`;
    assert.equal(visibleWithoutOwner.length, 0);
    await tx`select set_config('vf_cloud.owner', ${bravo}, true)`;
    assert.deepEqual((await tx`select owner from vf_cloud.account`).map(row => row.owner), [bravo]);
    assert.deepEqual((await tx`select distinct owner from vf_cloud.event`).map(row => row.owner), [bravo]);
    assert.deepEqual((await tx`select distinct owner from vf_cloud.projection`).map(row => row.owner), [bravo]);
  });
  await assert.rejects(sql.begin(async tx => {
    await tx`set local role vf_api`;
    await tx`select set_config('vf_cloud.owner', ${bravo}, true)`;
    await tx`insert into vf_cloud.projection (owner, kind, key, value) values (${alpha}, 1, 'blocked', '{}'::jsonb)`;
  }), { code: '42501' });
  await assert.rejects(sql.begin(async tx => {
    await tx`set local role vf_api`;
    await tx`select set_config('vf_cloud.owner', ${bravo}, true)`;
    await tx`delete from vf_cloud.event where owner = ${bravo}`;
  }), { code: '42501' });
  await sql.begin(async tx => {
    await tx`set local role vf_api`;
    assert.equal((await tx`select owner from vf_cloud.account`).length, 0, 'pooled transaction does not inherit prior owner');
  });
  const exposure = await sql`select grantee from pg_namespace cross join lateral aclexplode(nspacl)
    where nspname = 'vf_cloud' and grantee = 0`;
  assert.equal(exposure.length, 0, 'PUBLIC gets no private schema privileges');
  console.log('cloud ledger: real PostgreSQL concurrency, idempotency, atomicity, restore generations, day boundaries, bounded pull and RLS passed');
} finally {
  await sql.end();
}
