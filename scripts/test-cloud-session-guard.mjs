// Called only by local-postgres --test on a brand new socket-only cluster.
import assert from 'node:assert/strict';
import {createLedger} from '../server/cloud/ledger.mjs';
import {reduce} from '../server/cloud/reducer.mjs';

export async function exerciseGuard(admin,worker) {
  const owner=crypto.randomUUID(),other=crypto.randomUUID(), id=crypto.randomUUID();
  const session={id,exp:Math.floor(Date.now()/1000)+600};
  const ledger=createLedger(worker,reduce);
  const state={owner,epoch:0,after:0};
  const write={owner,epoch:0,ops:[{kind:'study',at:Date.now(),id:crypto.randomUUID(),day:'2026-12-18',ms:1}]};
  const denied=p=>assert.rejects(p,{status:401});
  await denied(ledger.push(owner,write));
  await denied(ledger.pull(owner,state,session));
  await admin`insert into auth.sessions(id,user_id) values (${id},${owner})`;
  await denied(ledger.pull(owner,state,{...session,exp:1}));
  await denied(ledger.pull(other,{...state,owner:other},session));
  assert.deepEqual(await ledger.session(owner,{owner},session),{active:true});
  assert.equal((await ledger.push(owner,write,session)).revision,1);
  await admin`update auth.sessions set not_after=now()-interval '1 second' where id=${id}`;
  await denied(ledger.push(owner,write,session));
  await admin`delete from auth.sessions where id=${id}`;
  await denied(ledger.push(owner,write,session));
  await denied(ledger.pull(owner,state,session));
  await assert.rejects(worker.begin(async tx=>{
    await tx`set local role vf_api`;
    await tx`select 1 from auth.sessions`;
  }),{code:'42501'});
  const [row]=await admin`select count(*)::int n from vf_cloud.event where owner=${owner}`;
  assert.equal(row.n,1);
  console.log('PASS active session guard: worker ACL, missing, owner mismatch, expired, not_after, deleted, write count');
}
