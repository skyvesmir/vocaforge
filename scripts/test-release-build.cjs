const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
(async()=>{
 const worker=(await import('../dist/_worker.js')).default;
 const res=await worker.request('/');
 assert.equal(res.headers.get('cache-control'),'no-store');
 const html=await res.text();
 const origin='http://127.0.0.1:3145';
 const variant=process.argv[2];
 const config=fs.readFileSync('dist/static/config.js','utf8');
 for(const host of ['https://preview.vocaforgestudyedition.pages.dev','https://vocaforgestudyedition.pages.dev']){
  const c={window:{},location:{origin:host}};
  vm.runInNewContext(config,c);
  assert.equal(!!c.window.VF_CONFIG.SUPABASE_URL,variant==='release'&&host==='https://vocaforgestudyedition.pages.dev');
 }
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||'/usr/bin/chromium',args:['--no-sandbox']});
 try {
  const ctx=await browser.newContext();let tamper=false;
  await ctx.route('**/*',r=>{
   const u=new URL(r.request().url());
   if(u.origin!==origin)return r.abort();
   if(u.pathname==='/')return r.fulfill({contentType:'text/html',body:html});
   if(tamper && u.pathname.endsWith('/store.js'))return r.fulfill({contentType:'text/javascript',body:'window.BAD=true'});
   const file=path.resolve('dist','.'+u.pathname);
   if(!file.startsWith(path.resolve('dist/static')+'/')||!fs.existsSync(file))return r.abort();
   return r.fulfill({path:file});
  });
  const a=await ctx.newPage(); await a.goto(origin);
  await a.waitForFunction(()=>window.Store && document.querySelector('[data-nav]'),null,{timeout:8000});
  assert.equal(await a.evaluate(()=>!!window.VFAuth),false);
  const b=await ctx.newPage();await b.goto(origin);
  await b.waitForFunction(()=>document.body.innerText.includes('別のタブ'),null,{timeout:3000});
  assert.equal(await b.evaluate(()=>!!window.Store),false);
  await a.close();tamper=true;await b.reload();
  await b.waitForFunction(()=>document.body.innerText.includes('読み込めません'),null,{timeout:4000});
  assert.equal(await b.evaluate(()=>!!window.BAD||!!window.Store),false);
  await b.close();
  const c=await ctx.newPage();await c.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
  await c.goto(origin);assert.equal(await c.evaluate(()=>!!window.Store),false);
  assert.match(await c.innerText('body'),/対応ブラウザ/);
  console.log('PASS',variant,'host isolation, startup, second tab, integrity mismatch, missing locks');
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
