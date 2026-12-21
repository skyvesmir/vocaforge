import postgres from 'npm:postgres@3.4.8';
import {createLedger} from './ledger.mjs';
import {reduce} from './reducer.mjs';
import {VFSchema} from './schema.mjs';
import {edgeHandler} from './transport.mjs';
// Dedicated least-privilege login (member of vf_api), never postgres or service_role.
const secret = Deno.env.get('VF_EDGE_SECRET');
const dsn = new URL(Deno.env.get('VF_POOL_URL'));
if (!/^postgres(ql)?:$/.test(dsn.protocol) || !/^vf_worker(\.[a-z0-9]+)?$/.test(dsn.username)
    || !dsn.hostname.endsWith('.pooler.supabase.com') || dsn.port !== '6543' || dsn.search)
  throw new Error('Invalid transaction pooler configuration');
const sql = postgres(dsn.href,{ssl:'verify-full',prepare:false,max:1,idle_timeout:10,connect_timeout:8,max_lifetime:60});
const ledger = createLedger(sql,reduce,data => { VFSchema.validate(data); return true; });
Deno.serve(edgeHandler(ledger,secret));
