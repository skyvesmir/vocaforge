// Only for an empty disposable PostgreSQL instance on a private Unix socket.
// No network DB parameters, Supabase credentials or real user accounts.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {extname,resolve} from 'node:path';
import postgres from 'postgres';
import {openRelease} from '../server/release.mjs';
import {application,edgeHandler,response} from '../server/cloud/transport.mjs';
import {createLedger} from '../server/cloud/ledger.mjs';
import {VFSchema} from '../server/cloud/schema.mjs';
import {reduce} from '../server/cloud/reducer.mjs';

const users = {alice:'11111111-1111-4111-8111-111111111111',bob:'22222222-2222-4222-8222-222222222222'};
function syntheticAuth() {
  const sessions = new Map();
  const session = r => r.headers.get('cookie')?.match(/(?:^|;\s*)vf-test=([\da-f-]+)/)?.[1];
  const verify = async r => ({user:sessions.get(session(r)) || null,cookies:[],session:{id:session(r),exp:Math.floor(Date.now()/1000)+600}});
  async function handle(r) {
    const path = new URL(r.url).pathname;
    const {user} = await verify(r);
    if (path === '/astra/session') return response(200,{enabled:true,protocol:2,fixture:true,user});
    if (path === '/astra/fixture') {
      const {uid} = await r.json();
      if (user || !Object.hasOwn(users,uid)) return response(403,{});
      const token = crypto.randomUUID();
      sessions.set(token,{uid:users[uid],email:uid+'@example.invalid'});
      return response(200,{},['vf-test='+token+'; HttpOnly; SameSite=Strict; Path=/']);
    }
    if (path === '/astra/logout' && user && (await r.json()).owner === user.uid) {
      sessions.delete(session(r));
      return response(200,{},['vf-test=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/']);
    }
    return response(404,{});
  }
  return {handle,verify};
}
const mime = {'.js':'text/javascript','.svg':'image/svg+xml','.css':'text/css','.json':'application/json','.woff2':'font/woff2','.webp':'image/webp','.ico':'image/x-icon','.png':'image/png','.ttf':'font/ttf'};
export async function start({sql,port=0,dist='dist'}) {
  const {assets}=await openRelease(dist);
  const shell=await readFile(resolve(dist,'astra-offline-shell.txt'));
  const sw=await readFile(resolve(dist,'sw.js'));
  if (!shell.toString().includes('TESTER: false')) throw new Error('Use the normal release');
  const secret = crypto.randomUUID()+crypto.randomUUID();
  const ledger=createLedger(sql,reduce,d=>{VFSchema.validate(d);return true},{fixture:true});
  let origin,handle;
  const http = createServer(async (req,res)=>{
    try {
      if (req.headers.host!==new URL(origin).host) {res.writeHead(403).end();return}
      const u=new URL(req.url,origin);
      if (u.origin!==origin) {res.writeHead(403).end();return}
      if (u.pathname.startsWith('/astra/')) {
        const init={method:req.method,headers:req.headers};
        if (req.method==='POST') Object.assign(init,{body:req,duplex:'half'});
        const r=await handle(new Request(u,init));
        res.writeHead(r.status,{...Object.fromEntries(r.headers),'set-cookie':r.headers.getSetCookie()});
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      let data,type;
      if (u.pathname==='/'||u.pathname==='/astra-offline-shell.txt') {data=shell;type='text/html; charset=utf-8'}
      else if (u.pathname==='/sw.js') {data=sw;type='text/javascript'}
      else if (u.pathname.startsWith('/static/')) {data=assets.get(u.pathname.slice(8));type=mime[extname(u.pathname)]}
      if (!data) {res.writeHead(404).end();return}
      res.writeHead(200,{'content-type':type||'application/octet-stream','cache-control':'no-store','content-length':data.length});
      res.end(data);
    } catch {res.writeHead(500).end();}
  });
  await new Promise((ok,fail)=>http.once('error',fail).listen(port,'127.0.0.1',ok));
  origin='http://127.0.0.1:'+http.address().port;
  handle=application({auth:syntheticAuth(),secret,origin,endpoint:'https://edge.invalid/learning',send:edgeHandler(ledger,secret)});
  return {origin,close:()=>new Promise(done=>http.close(done))};
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [path,database,port='3320',username='vf_local'] = process.argv.slice(2);
  if (!/^vf_(audit|cloud|ci|trial)$/.test(database) || !path?.startsWith('/') || !(await stat(path)).isSocket() ||
      !['vf_local','vf_worker'].includes(username)) throw new Error('Expected an isolated test database and socket');
  const sql=postgres({path,database,username,prepare:false,max:4});
  await sql`select 1`;
  const server=await start({sql,port:Number(port)});
  console.log('Fixture ready',server.origin);
}
