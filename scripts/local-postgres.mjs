// Self-contained, disposable, socket-only cluster for tests or a local trial.
// This file never accepts the address or credentials of an existing database.
import {mkdtemp,rm,readFile,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import postgres from 'postgres';
import {start} from './cloud-fixture.mjs';
const bin = process.env.PG_BIN || execFileSync('pg_config',['--bindir'],{encoding:'utf8'}).trim();
const root = await mkdtemp(join(tmpdir(),'vf-pg-'));
await chmod(root,0o700);
if (!/^\/[a-zA-Z0-9_.\/-]+$/.test(root) || root.length > 85) throw Error('Use a short local TMPDIR path');
const socket = join(root,'.s.PGSQL.5486');
const pg = (name,...args) => execFileSync(join(bin,name),args,{stdio:'inherit'});
async function run(cmd,args) {
  const child = spawn(cmd,args,{stdio:'inherit',env:{...process.env,VF_LEDGER_TEST_SOCKET:socket,VF_LEDGER_TEST_USER:'vf_local'}});
  const [code] = await once(child,'exit');
  if (code !== 0) throw Error('Regression failed: '+args.join(' '));
}
let cluster=false,server,sql;
try {
  pg('initdb','-D',root+'/data','-U','vf_local','--auth-local=trust','--auth-host=scram-sha-256','--no-locale','--encoding=UTF8');
  pg('pg_ctl','-D',root+'/data','-l',root+'/pg.log','-o',"-h '' -k "+root+" -p 5486",'start');
  cluster=true;
  const connect = (database,username='vf_local')=>postgres({path:socket,database,username,prepare:false,max:4});
  sql=connect('postgres');
  await sql`create database vf_trial`;
  await sql`create database vf_ledger`;
  await sql.end();
  const test = process.argv[2]==='--test';
  sql=connect('vf_trial');
  if(test) {
    await sql`create schema auth`;
    await sql`create table auth.sessions(id uuid primary key, user_id uuid not null, not_after timestamptz)`;
  }
  for (const script of ['202612180001_vf_cloud_ledger','202612180002_vf_cloud_sessions',
    ...(test?['20261219032925_vf_cloud_session_guard']:[]),'20261219032935_vf_cloud_compact','20261219080445_vf_cloud_owner_lookup']) {
    const ddl = await readFile(new URL('../supabase/migrations/'+script+'.sql',import.meta.url),'utf8');
    await sql.begin(tx=>tx.unsafe(ddl));
  }
  await sql`create role vf_worker login noinherit nosuperuser nobypassrls`;
  await sql`grant vf_api to vf_worker`;
  await sql.end();
  sql=connect('vf_trial','vf_worker');
  if(test) {
    const admin=connect('vf_trial');
    try {
      const {exerciseGuard}=await import('./test-cloud-session-guard.mjs');
      await exerciseGuard(admin,sql);
    } finally { await admin.end(); }
  }
  server=await start({sql,port:test?0:8790});
  console.log('VocaForge fixture',server.origin);
  if (test) {
    await run(process.execPath,['scripts/test-cloud-ledger.mjs']);
    await run(process.execPath,['scripts/test-cloud-ledger-compact.mjs']);
    await run(process.execPath,['scripts/test-cloud-ledger-batch.mjs']);
    await run(process.env.PYTHON || 'python3',['-u','scripts/test-cloud-browser.py',new URL(server.origin).port]);
  } else {
    console.log('Synthetic data only. Ctrl+C ends the trial and removes this temporary cluster.');
    await Promise.race(['SIGINT','SIGTERM'].map(signal=>once(process,signal)));
  }
} finally {
  await server?.close();
  await sql?.end();
  if (cluster) pg('pg_ctl','-D',root+'/data','-m','fast','stop');
  await rm(root,{recursive:true,force:true});
}
