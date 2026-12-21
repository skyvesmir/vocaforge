// Run test-cloud-ledger-capacity once on a fresh compact vf_ledger first.
// This read-only drill measures warm local pulls, without HTTP or authentication.
import assert from 'node:assert/strict';
import { isAbsolute } from 'node:path';
import postgres from 'postgres';
import { createLedger } from '../server/cloud/ledger.mjs';

const { VF_LEDGER_TEST_SOCKET: path, VF_LEDGER_TEST_USER: username } = process.env;
assert.ok(path && isAbsolute(path) && /\/\.s\.PGSQL\.\d+$/.test(path) && username,
  'Use only the dedicated local vf_ledger test database');
const sql = postgres({ path, database: 'vf_ledger', username, max: 1, prepare: false });
const ledger = createLedger(sql, undefined, undefined, { fixture: true });
const count = 10_000;

function stats(times) {
  const sorted = times.slice().sort((a, b) => a - b);
  const percentile = p => +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2);
  return { n: times.length, p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) };
}

try {
  const accounts = await sql`select owner, meta from vf_cloud.account where revision = ${count}`;
  assert.equal(accounts.length, 1, 'expected one test-cloud-ledger-capacity run');
  const [{ owner, meta }] = accounts;
  const events = await sql`
    select id, patch, revision::int from vf_cloud.event where owner = ${owner} order by revision`;
  assert.equal(events.length, count);
  const cards = {}, daily = {}, logs = new Set();
  const pageTimes = [], incrementalTimes = [];
  let after = 0, bytes = 0, incrementalBytes;
  const start = performance.now();
  while (after < count) {
    const begin = performance.now();
    const page = await ledger.pull(owner, { owner, epoch: 0, after, ...(after ? { until: count } : {}) });
    pageTimes.push(performance.now() - begin);
    bytes += Buffer.byteLength(JSON.stringify(page));
    assert.equal(page.changes.length, 100);
    assert.equal(page.until, count);
    for (const event of page.changes) {
      assert.deepEqual(event, events[after]);
      after++;
      assert.equal(event.revision, after);
      const { patch } = event;
      assert.equal(patch.reviewCount, after);
      assert.equal(patch.log.eventId, event.id);
      assert.ok(!Object.hasOwn(patch, 'sessions'));
      logs.add(patch.log.eventId);
      Object.assign(cards, patch.cards);
      Object.assign(daily, patch.daily);
    }
  }
  const elapsed = performance.now() - start;
  assert.equal(logs.size, count);
  assert.equal(meta.reviewCount, logs.size);
  const expected = await sql`
    select kind, key, value from vf_cloud.projection where owner = ${owner} and kind in (1, 2)`;
  assert.equal(expected.length, Object.keys(cards).length + Object.keys(daily).length);
  for (const { kind, key, value } of expected) assert.deepEqual((kind === 1 ? cards : daily)[key], value);

  for (let i = 0; i < 100; i++) {
    const begin = performance.now();
    const tail = await ledger.pull(owner, { owner, epoch: 0, after: count - 3 });
    incrementalTimes.push(performance.now() - begin);
    incrementalBytes = Buffer.byteLength(JSON.stringify(tail));
    assert.deepEqual(tail.changes, events.slice(-3));
  }
  console.log(JSON.stringify({
    resolved: logs.size, cards: Object.keys(cards).length, days: Object.keys(daily).length,
    bytes, elapsedIncludingVerificationMs: +elapsed.toFixed(2),
    pageMs: stats(pageTimes), incrementalMs: stats(incrementalTimes),
    incrementalBytes, meanBytesPerAnswer: bytes / after
  }, null, 2));
} finally {
  await sql.end();
}
