// Load the assembled Edge bundle in Deno, overriding only the hosting harness.
// Caller supplies an empty process environment and no network permission.
import assert from 'node:assert/strict';
const proof = crypto.randomUUID()+crypto.randomUUID();
Deno.env.set('VF_EDGE_SECRET',proof);
Deno.env.set('VF_POOL_URL','postgresql://vf_worker.fixture@fixture.pooler.supabase.com:6543/postgres');
let handler;
Deno.serve = fn => { handler=fn; };
await import('../cloud-build/supabase/functions/learning/index.js');
assert.equal(typeof handler,'function');
for (const method of ['pull','push']) {
  const r=await handler(new Request('https://edge.invalid/learning/'+method,{method:'POST',body:'{}'}));
  assert.equal(r.status,403);
}
console.log('PASS assembled Edge initializes on Deno',Deno.version.deno,'and rejects unsigned calls before SQL');
