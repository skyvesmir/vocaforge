const {chromium}=require("playwright-core");
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN || '/usr/bin/chromium',args:['--no-sandbox']});
 try{
 for(const scenario of ['switch','tabs']){
 const dir=process.argv[2]||'.';
 const ctx=await browser.newContext(); const openTab=async()=>{const p=await ctx.newPage(); await p.route('**/*',r=>r.request().url()==='http://127.0.0.1:3037/'?r.fulfill({contentType:'text/html',body:'<button id="import-btn"></button><input type=file id="import-file">'}):r.abort());
 await p.goto('http://127.0.0.1:3037/');
 await p.evaluate(()=>{
   let auth=[],user={uid:'A'}; window.sent=[];
   localStorage.setItem('vocaforge:outbox:local-owner','A');
   window.__VFApp={bindAccount(){},go(){}};
   const client={from(){return {select(){return this},eq(){return this},order(){return this},async limit(){return {data:[]}},async maybeSingle(){return {data:null}},async range(){return {data:[]}},async upsert(rows){sent.push(...rows);return {}},async insert(row){sent.push(row);return {}}}}};
   window.VFAuth={client,current:()=>user,onChange(f){auth.push(f);f(user)},async saveCloud(){return {ok:true}},async loadCloud(){return {ok:true,data:null,settingsVersion:0}}};
   window.change=()=>{user={uid:'B'};auth.forEach(f=>f(user))};
   window.confirm=()=>true; window.alert=()=>{};
   const read=FileReader.prototype.readAsText;
   FileReader.prototype.readAsText=function(file){window.resume=()=>read.call(this,file)};
 });
 for(const name of ['fsrs','store','outbox','cloud-sync','app-settings'])await p.addScriptTag({path:dir+'/public/static/'+name+'.js'});
 await p.waitForFunction(()=>VFSync.enabled&&!VFSync._initializing);
 await p.evaluate(()=>__VFApp.bindSettings());return p};const other=await openTab(),p=await openTab();
 await p.setInputFiles('input',{name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({type:'vocaforge-backup',data:{logs:Array.from({length:scenario==='tabs'?1001:1},(_,i)=>({card_id:'A-test-'+i,reviewed_at:1730000000000+i,correct:true,grade:3}))}}))});
 if(scenario==='switch'){
   await p.evaluate(()=>change());
   await p.waitForFunction(()=>VFAuth.current().uid==='B'&&!VFSync._initializing);
   await p.evaluate(()=>resume());
   await p.waitForTimeout(4200);
   const r=await p.evaluate(()=>[Store.getLogs().length,sent.length,VFOutbox.queueReport().items.length]);
   assert.deepEqual(r,[0,0,0]);console.log('PASS B Store, sends, queue',r);
   await ctx.close();continue;
 }
 await p.evaluate(()=>resume());
 await p.waitForFunction(()=>Store.getLogs().length===1001,null,{timeout:3000});
 const decision=await other.evaluate(async()=>{let decision=await VFSync.flushBeforeLogout();return decision});
 const before=await p.evaluate(()=>sent.length); if(decision.ok)await other.evaluate(()=>change());
 await other.waitForTimeout(200);
 const status=await other.evaluate(()=>({owner:localStorage.getItem('vocaforge:outbox:local-owner'),backup:JSON.parse(localStorage.getItem('vocaforge:last_logout_backup')||'null')?.data?.logs?.length,first:Object.values(localStorage).some(x=>x.includes('"A-test-0"')),count:Store.getLogs().length, sent:sent.length}));
 assert.equal(decision.ok,false);assert.equal(status.first,true);assert.equal(status.count,1001);
 console.log(dir,JSON.stringify({decision,status,before,writerAfter:await p.evaluate(()=>window.sent?.length??'reloaded')}));await ctx.close();
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
