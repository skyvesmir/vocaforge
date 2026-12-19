import assert from 'node:assert/strict';
import { isAbsolute } from 'node:path';
import postgres from 'postgres';
import { createLedger } from '../server/cloud/ledger.mjs';
import { reduce } from '../server/cloud/reducer.mjs';
import { groups } from '../server/cloud/vocabulary.generated.mjs';

const { VF_LEDGER_TEST_SOCKET: path, VF_LEDGER_TEST_USER: username } = process.env;
assert.ok(path && isAbsolute(path) && /\/\.s\.PGSQL\.\d+$/.test(path) && username,
  'Set VF_LEDGER_TEST_SOCKET and VF_LEDGER_TEST_USER for the dedicated local vf_ledger database');
const sql = postgres({ path, database: 'vf_ledger', username, max: 1, prepare: false });
const ledger = createLedger(sql, reduce, undefined, {fixture:true});
const owner = crypto.randomUUID();
const eventCount = 10_000;
const perDay = 250;
const cardCount = 2_500;
const dayMs = 86_400_000;
const ids = [...new Set(groups['words:full'].flatMap(([, , , terms]) => terms))];
assert.ok(ids.length >= cardCount);
const cards = Array.from({ length: cardCount }, (_, index) => ids[Math.floor(index * ids.length / cardCount)]);
const start = Date.now() - 45 * dayMs;
const sessions = Array.from({ length: eventCount / perDay }, () => crypto.randomUUID());
const sizes = async () => Object.fromEntries((await sql`
  select relname, pg_total_relation_size(oid)::int as bytes from pg_class
  where relnamespace = 'vf_cloud'::regnamespace and relkind = 'r'
`).map(row => [row.relname, row.bytes]));

try {
  const before = await sizes();
  const write = performance.now();
  for (let position = 0; position < eventCount; position += 32) {
    const ops = Array.from({ length: Math.min(32, eventCount - position) }, (_, batchIndex) => {
      const n = position + batchIndex;
      const day = Math.floor(n / perDay);
      const startedAt = start + day * dayMs;
      return { id: crypto.randomUUID(), kind: 'answer', at: startedAt + (n % perDay) * 1_000,
        startedAt, sessionId: sessions[day], cardId: cards[n % cardCount], dataset: 'full', grade: 3,
        correct: true, format: 'mc-ej', judge: 'ok', duration: 800, weak: false, offset: -540,
        before: Math.floor(n / cardCount), retention: 0.9 };
    });
    const receipt = await ledger.push(owner, { owner, epoch: 0, ops });
    assert.equal(receipt.revision, position + ops.length);
  }
  const writeMs = Math.round(performance.now() - write);
  const afterSizes = await sizes();
  const totalBytes = Object.fromEntries(Object.keys(afterSizes).map(name => [name, afterSizes[name] - before[name]]));
  const [eventMetrics] = await sql`select count(*)::int as events, avg(patch_bytes)::int as mean_patch_bytes,
    max(patch_bytes) as max_patch_bytes, avg(pg_column_size(patch))::int as mean_stored_patch_bytes
    from vf_cloud.event where owner = ${owner}`;
  const projection = await sql`select kind, count(*)::int as rows from vf_cloud.projection where owner = ${owner} group by kind order by kind`;
  assert.equal(eventMetrics.events, eventCount);
  const first = performance.now();
  const page = await ledger.pull(owner, { owner, epoch: 0, after: 0 });
  const firstPageMs = Math.round(performance.now() - first);
  assert.equal(page.changes.length, 100);
  assert.equal(page.until, eventCount);
  const incremental = performance.now();
  const latest = await ledger.pull(owner, { owner, epoch: 0, after: eventCount - 3 });
  const incrementalMs = Math.round(performance.now() - incremental);
  assert.deepEqual(latest.changes.map(event => event.revision), [9_998, 9_999, 10_000]);
  console.log(JSON.stringify({ eventCount, cardCount, writeMs, totalRelationBytesDelta: totalBytes, eventMetrics, projection,
    firstPageMs, firstPageBytes: Buffer.byteLength(JSON.stringify(page)),
    incrementalMs, incrementalBytes: Buffer.byteLength(JSON.stringify(latest)) }, null, 2));
} finally {
  await sql.end();
}
