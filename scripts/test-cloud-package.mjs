import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile,readdir,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {activeSession,application,edgeHandler,response} from '../server/cloud/transport.mjs';
import worker from '../cloud-build/pages/_worker.js';

const origin = 'https://study.invalid';
const endpoint = 'https://edge.invalid/functions/v1/learning';
const uid = crypto.randomUUID(), other = crypto.randomUUID();
const secret = crypto.randomUUID()+crypto.randomUUID();
function call(owner=uid, target=origin, path='pull') {
  return new Request(origin+'/astra/'+path,{method:'POST',headers:{
    'content-type':'application/json','x-vf':'1',origin:target
  },body:JSON.stringify({owner,epoch:0,after:0})});
}

test('same-origin worker and authenticated edge, no cookies forwarded', async () => {
  const session = {id:crypto.randomUUID(),exp:Math.floor(Date.now()/1000)+3600};
  let hits=0, trusted;
  const service = edgeHandler({pull(subject,body,proof){
    assert.deepEqual(proof,session);
    hits++; assert.equal(subject,uid); assert.equal(body.owner,uid); return {owner:subject};
  }},secret);
  const adapter = application({origin,endpoint,secret,
    auth:{verify:async()=>({user:{uid},cookies:['saved=ok; HttpOnly'],session})},
    send:req=>{trusted=req.clone(); return service(req);}
  });
  const res = await adapter(call());
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{owner:uid});
  assert.match(res.headers.get('cache-control'),/no-store/);
  assert.equal(res.headers.getSetCookie().length,1);
  assert.equal(trusted.headers.get('cookie'),null);
  assert.equal(trusted.headers.get('authorization'),null);
  for (const [name,value] of [
    ['x-vf-session',crypto.randomUUID()], ['x-vf-session',''], ['x-vf-exp',String(session.exp+1)],
    ['x-vf-exp','1'], ['x-vf-exp','0'+session.exp]
  ]) {
    const altered = trusted.clone();
    altered.headers.set(name,value);
    assert.equal((await service(altered)).status,403);
  }
  assert.equal((await service(new Request(endpoint+'/pull',{method:'POST',body:'{}'}))).status,403);
  assert.equal((await adapter(call(uid,'https://other.invalid'))).status,403);
  assert.equal((await adapter(call(other))).status,403);
  assert.equal(hits,1);
});

test('transport refuses absent or expired sessions before contacting the edge', async () => {
  let hits=0;
  for (const session of [undefined,{}, {id:crypto.randomUUID(),exp:1}]) {
    const adapter = application({origin,endpoint,secret,
      auth:{verify:async()=>({user:{uid},cookies:[],session})},
      send:()=>{hits++; return response(200,{});}
    });
    assert.equal((await adapter(call())).status,401);
  }
  assert.equal(hits,0);
});

test('a gateway error cannot confirm session revocation', async () => {
  const session = {id:crypto.randomUUID(),exp:Math.floor(Date.now()/1000)+3600};
  for (const [status,data] of [[401,{error:'gateway'}],[503,{active:false}],[200,{}]]) {
    const send=async()=>response(status,data);
    await assert.rejects(activeSession({secret,endpoint,send},uid,session),{status:503});
  }
});

test('Pages build has no fixture login or DB settings and is pinned to its configured origin', async () => {
  const env={VF_APP_ORIGIN:origin,VF_SUPABASE_URL:'https://fixture.supabase.co',
    VF_PUBLISHABLE_KEY:'sb_publishable_fixture',VF_EDGE_SECRET:secret,
    ASSETS:{fetch:()=>response(200,{asset:true})}};
  const original=globalThis.fetch;
  let requests=0;
  globalThis.fetch=async()=>{requests++; throw Error('unexpected egress')};
  try {
    assert.equal((await worker.fetch(new Request(origin+'/astra/session'),{})).status,503);
    assert.equal((await worker.fetch(new Request('https://other.invalid/astra/session'),env)).status,503);
    assert.deepEqual(await (await worker.fetch(new Request(origin+'/astra/session'),env)).json(),
      {user:null,enabled:true,fixture:false,protocol:2});
    assert.equal((await worker.fetch(call(),env)).status,401);
    assert.equal((await worker.fetch(call(uid,origin,'fixture'),env)).status,404);
    const start=await worker.fetch(new Request(origin+'/astra/login'),env);
    assert.equal(start.status,302);
    assert.equal(new URL(start.headers.get('location')).searchParams.get('redirect_to'),origin+'/astra/callback');
    assert.equal(requests,0);
  } finally {globalThis.fetch=original;}
});

test('public assets match the offline manifest and release, with no database, game or server code', async () => {
  const pages='cloud-build/pages/';
  const manifest=JSON.parse(await readFile('dist/.astra-release.json','utf8'));
  const html=await readFile(pages+'index.html','utf8');
  assert.equal(html,await readFile(pages+'astra-offline-shell.txt','utf8'));
  assert.ok(html.includes('TESTER: false') && html.includes('astra-cloud.js'));
  const routes=JSON.parse(await readFile(pages+'_routes.json','utf8'));
  assert.deepEqual(routes.include,['/astra/*']);
  const files=await readdir(pages,{recursive:true});
  let total=0, max=0;
  for(const path of files) {
    const st=await stat(pages+path);
    if (!st.isFile()) continue;
    total++; max=Math.max(max,st.size);
    if(path.startsWith('static/')) {
      const digest=createHash('sha256').update(await readFile(pages+path)).digest('hex');
      assert.equal(digest,manifest.files[path.slice(7)]);
    } else assert.ok(['api/health','_headers','_routes.json','_worker.js','index.html','astra-offline-shell.txt','sw.js'].includes(path));
  }
  assert.equal(total,Object.keys(manifest.files).length+7);
  assert.ok(total < 20000 && max < 25*1024*1024);
  assert.doesNotMatch(await readFile(pages+'_worker.js','utf8'),/VF_POOL_URL|vf_cloud\.event|service_role/);
  console.log({total,max});
});

test('bundled worker and Edge reject replay after local logout while Auth still accepts the bearer', async () => {
  const env = {VF_EDGE_REGION:'ap-northeast-1',VF_APP_ORIGIN:origin,VF_SUPABASE_URL:'https://fixture.supabase.co',
    VF_PUBLISHABLE_KEY:'sb_publishable_fixture',VF_EDGE_SECRET:secret};
  const session = {id:crypto.randomUUID(),exp:Math.floor(Date.now()/1000)+3600};
  const claims = {sub:uid,session_id:session.id,exp:session.exp};
  const bearer = 'mock.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.verified';
  const namespace = 'a'.repeat(22);
  const cookies = [
    '__Host-vf_cloud_session='+namespace,
    '__Host-vf_cloud_gate_'+namespace+'='+uid+'.'+session.exp,
    '__Host-vf_cloud_access_'+namespace+'='+bearer
  ].join('; ');
  function request(route) {
    const headers = {cookie:cookies,'x-region':'eu-central-1'};
    if (route==='session') return new Request(origin+'/astra/session',{headers});
    Object.assign(headers,{'x-vf':'1','content-type':'application/json',origin});
    return new Request(origin+'/astra/'+route,{method:'POST',headers,body:JSON.stringify({owner:uid})});
  }
  let live=true;
  const calls=[];
  function guarded(route) {
    return (owner,_,proof) => {
      assert.equal(owner,uid);
      assert.deepEqual(proof,session);
      calls.push(route);
      if (!live) throw Object.assign(new Error('inactive'),{status:401});
      return route==='session' ? {active:true} : {owner};
    };
  }
  const service = edgeHandler({session:guarded('session'),push:guarded('push'),pull:guarded('pull')},secret);
  const original=globalThis.fetch;
  globalThis.fetch=async (target,options)=>{
    if (target instanceof Request) {
      assert.equal(target.headers.get('x-region'),'ap-northeast-1');
      assert.equal(target.headers.get('cookie'),null);
      assert.equal(target.headers.get('authorization'),null);
      return service(target);
    }
    assert.equal(options.headers.get('authorization'),'Bearer '+bearer);
    if (target===env.VF_SUPABASE_URL+'/auth/v1/user') return response(200,{id:uid,email:'a@example.invalid'});
    assert.equal(target,env.VF_SUPABASE_URL+'/auth/v1/logout?scope=local');
    live=false;
    return new Response(null,{status:204});
  };
  try {
    assert.equal((await worker.fetch(request('session'),{...env,VF_EDGE_REGION:'invalid'})).status,503);
    const sessionResult=await worker.fetch(request('session'),env);
    assert.deepEqual((await sessionResult.json()).user,{uid,email:'a@example.invalid'});
    for (const route of ['push','pull']) assert.equal((await worker.fetch(request(route),env)).status,200);
    assert.deepEqual(calls,['session','push','pull']);
    assert.equal((await worker.fetch(request('logout'),env)).status,200);
    assert.equal((await (await worker.fetch(request('session'),env)).json()).user,null);
    for (const route of ['push','pull']) assert.equal((await worker.fetch(request(route),env)).status,401);
    assert.deepEqual(calls,['session','push','pull','session','session','push','pull']);
  } finally {globalThis.fetch=original;}
});
