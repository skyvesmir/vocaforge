// Run after the compact ledger migration on a disposable PostgreSQL database.
import assert from 'node:assert/strict';
import { isAbsolute } from 'node:path';
import postgres from 'postgres';
import { createLedger } from '../server/cloud/ledger.mjs';
import { reduce } from '../server/cloud/reducer.mjs';
import { VFSchema } from '../server/cloud/schema.mjs';

const { VF_LEDGER_TEST_SOCKET: path, VF_LEDGER_TEST_USER: username } = process.env;
assert.ok(path && isAbsolute(path) && /\/\.s\.PGSQL\.\d+$/.test(path) && username,
  'Use only the dedicated local vf_ledger test database');
let statements = 0;
const sql = postgres({ path, database: 'vf_ledger', username, prepare: false, max: 2,
  debug() { statements++; } });
const uuid = () => crypto.randomUUID();
const owner = uuid(), reference = uuid(), sessionId = 'a43ed697-cd06-4e35-b197-e61699253e5f';
const day = '2026-12-19', start = Date.parse(day + 'T00:00:00Z');
const originalNow = Date.now;
const op = (kind, fields) => ({ id: uuid(), at: start, kind, ...fields });
const answer = (index, fields) => op('answer', {
  cardId: 'w-' + (1 + index % 16), at: start + index * 1000,
  grade: 3, correct: true, format: 'type-je', judge: 'ok', duration: 2000,
  weak: false, startedAt: start, offset: 0, before: 0, retention: 0.9, sessionId, ...fields
});
const ledger = createLedger(sql, reduce, VFSchema.validate, { fixture: true });
const push = (ops, epoch = 0) => ledger.push(owner, { owner, ops, epoch });
const snapshot = async uid => ({
  head: await sql`select epoch, revision, meta from vf_cloud.account where owner = ${uid}`,
  rows: await sql`select kind, key, value from vf_cloud.projection where owner = ${uid} order by kind, key`,
  events: await sql`select revision, epoch, id, hash, patch, patch_bytes from vf_cloud.event where owner = ${uid} order by revision`
});
async function compare(ops, epoch = 0) {
  statements = 0;
  const result = await push(ops, epoch);
  const count = statements;
  assert.ok(count <= 11, 'statement budget including BEGIN and COMMIT: ' + count);
  const receipts = [];
  for (const entry of ops) {
    const single = await ledger.push(reference, { owner: reference, ops: [entry], epoch });
    receipts.push(...single.receipts);
  }
  assert.deepEqual(result.receipts, receipts);
  const actual = await snapshot(owner);
  assert.deepEqual(actual, await snapshot(reference));
  for (const event of actual.events) {
    assert.equal(event.patch_bytes, Buffer.byteLength(JSON.stringify(event.patch)));
    assert.ok(!Object.hasOwn(event.patch, 'sessions'));
  }
  return count;
}

try {
  Date.now = () => start + 120_000;
  await sql`select 1`; // exclude connection setup from statement counts
  const seed = Array.from({ length: 16 }, (_, i) => answer(i, { at: start - 86_400_000 + i, startedAt: 0 }));
  await compare(seed);
  const batch = Array.from({ length: 32 }, (_, i) => answer(i, { before: i < 16 ? 1 : 2 }));
  const count = await compare(batch);
  const [session] = await sql`select value from vf_cloud.projection where owner = ${owner} and kind = 5`;
  assert.equal(session.value.dueDone, 16);
  await compare(batch);
  await compare([
    op('baseline', { day, dueTotal: 0 }), op('baseline', { day, dueTotal: 300, weakTotal: 1 }),
    op('study', { day, ms: 12 }), { ...batch[0], id: batch[0].id.toUpperCase() },
    op('settings', { patch: { newPerDay: 15 }, prior: { newPerDay: null } }),
    op('settings', { patch: { newPerDay: 17 }, prior: { newPerDay: 15 } }),
    op('seen', { patch: { 'w-1': start, 'w-2': start } }),
    op('seen', { patch: { 'w-2': start - 1 } }), answer(33), op('study', { day, ms: 22 })
  ]);
  const before = await snapshot(owner);
  await assert.rejects(push([answer(34), answer(35, { startedAt: start + 1 })]), { status: 409 });
  await assert.rejects(push([answer(34), answer(35, { sessionId: sessionId.toUpperCase() })]), { status: 400 });
  await assert.rejects(push([answer(34), { ...batch[2], grade: 2 }, answer(35, { offset: 999 })]), { status: 409 });
  assert.deepEqual(await snapshot(owner), before);
  const until = before.events.length;
  const restore = op('restore', { base: until, data: { cards: {}, daily: {}, settings: {}, seen: {}, logs: [], reviewCount: 0 } });
  await compare([restore]);
  await compare([restore]);
  await compare([answer(0), answer(1)], 1);
  const pinned = await ledger.pull(owner, { owner, epoch: 0, after: 0, until });
  assert.deepEqual(pinned.changes, before.events.map(({ revision, id, patch }) => ({ revision: Number(revision), id, patch })));
  const race = [answer(2), answer(3)];
  const [first, second] = await Promise.all([push(race, 1), push(race, 1)]);
  assert.deepEqual(first.receipts, second.receipts);
  assert.equal(first.revision, until + 5);
  console.log('32 answers in ' + count + ' statements including BEGIN and COMMIT. Serial parity, mixed retries, sessions, rollback, restore and pin passed.');
} finally {
  Date.now = originalNow;
  await sql.end();
}
