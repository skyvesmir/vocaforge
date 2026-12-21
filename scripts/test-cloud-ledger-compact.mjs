// Run on the disposable local ledger after test-cloud-ledger.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import postgres from 'postgres';
import { createLedger } from '../server/cloud/ledger.mjs';

const { VF_LEDGER_TEST_SOCKET: path, VF_LEDGER_TEST_USER: username } = process.env;
assert.ok(path && isAbsolute(path) && /\/\.s\.PGSQL\.\d+$/.test(path) && username,
  'Use only the dedicated local vf_ledger test database');
const sql = postgres({ path, database: 'vf_ledger', username, max: 1, prepare: false });
const owner = crypto.randomUUID();
const ledger = createLedger(sql, (_, op) => ({ settings: op.patch }), undefined, { fixture: true });
const operation = patch => ({ kind: 'settings', id: crypto.randomUUID(), at: 1, patch });
const ops = [
  operation({ '復習': ['𠮷', '"quote"\n\\', null, false, 1e-12, 0.1, Number.MAX_SAFE_INTEGER] }),
  operation({ a: '学'.repeat(180_000) }),
  operation({ b: '習'.repeat(180_000) })
];
const request = { owner, epoch: 0, ops };
try {
  const [column] = await sql`
    select data_type from information_schema.columns
    where table_schema = 'vf_cloud' and table_name = 'event' and column_name = 'patch'`;
  if (column?.data_type === 'jsonb') {
    const migration = new URL('../supabase/migrations/20261219032935_vf_cloud_compact.sql', import.meta.url);
    const ddl = await readFile(migration, 'utf8');
    await sql.begin(async tx => {
      await tx`create temporary table previous_events on commit drop as select * from vf_cloud.event`;
      await tx.unsafe(ddl);
      const [{ unchanged }] = await tx`
        select not exists (
          select 1 from previous_events p full join vf_cloud.event e using (owner, revision)
          where p.id is distinct from e.id or p.hash is distinct from e.hash
            or p.epoch is distinct from e.epoch or p.patch is distinct from e.patch::jsonb
            or e.patch_bytes is distinct from octet_length(e.patch::text)
        ) as unchanged`;
      assert.equal(unchanged, true, 'all existing events and receipts survive the migration');
    });
  }
  const first = await ledger.push(owner, request);
  const rows = await sql`
    select pg_typeof(patch)::text as type, patch::text as serialized, patch_bytes
    from vf_cloud.event where owner = ${owner} order by revision`;
  assert.equal(rows.length, ops.length);
  for (const [i, row] of rows.entries()) {
    const expected = JSON.stringify({ settings: ops[i].patch });
    assert.equal(row.type, 'json');
    assert.equal(row.serialized, expected);
    assert.equal(row.patch_bytes, Buffer.byteLength(expected));
  }
  // The last two patches fit together by JS string length, but not UTF-8 bytes.
  const prefix = await ledger.pull(owner, { owner, epoch: 0, after: 0 });
  assert.deepEqual(prefix.changes.map(x => x.revision), [1, 2]);
  const tail = await ledger.pull(owner, { owner, epoch: 0, after: 2, until: prefix.until });
  assert.deepEqual(tail.changes.map(x => x.revision), [3]);
  assert.deepEqual([...prefix.changes, ...tail.changes].map(x => x.patch.settings), ops.map(x => x.patch));
  assert.deepEqual((await ledger.push(owner, request)).receipts, first.receipts);
  await assert.rejects(ledger.push(owner, { ...request, ops: [{ ...ops[0], patch: {} }] }), { status: 409 });
  await assert.rejects(sql`
    insert into vf_cloud.event (owner, revision, id, epoch, hash, patch, patch_bytes)
    values (${owner}, 4, ${crypto.randomUUID()}, 0, ${Buffer.alloc(32)}, '[]', 2)`,
  { code: '23514', constraint_name: 'event_patch_check' });
  console.log('compact ledger: exact JSON, UTF-8 page budget, round trip, receipts and object constraint passed');
} finally {
  await sql.end();
}
