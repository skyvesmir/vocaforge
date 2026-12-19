import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'
import assert from 'node:assert/strict'
const base=process.argv[2] || '.'
const src=n=>readFileSync(base+'/public/static/'+n+'.js','utf8')
const owner='vocaforge:outbox:local-owner'
const fixture=(uid='A')=>{
  const map=new Map([[owner,uid]])
  const localStorage={get length(){return map.size}, key:i=>[...map.keys()][i],getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)}
  const published=[]
  const client={from(table){
    return {select(){return this},eq(){return this},order(){return this},async limit(){return {data:[]}},async maybeSingle(){return {data:null}},async range(){return {data:[]}},
      async upsert(rows){published.push(...rows);return {}},
      async insert(row){published.push(row);return {}}}
  }}
  const open=(initial=uid)=>{
    const events=[], auth=[], doc={'import-btn':{},'import-file':{files:[{}]}}
    let user={uid:initial}, reader
    const c=vm.createContext({
      localStorage,crypto:webcrypto,TextEncoder,navigator:{onLine:true,locks:{request:async(k,f)=>f()}},
      addEventListener:(k,f)=>events.push([k,f]),setTimeout(){return 1},clearTimeout(){},
      document:{querySelectorAll:()=>[],getElementById:k=>doc[k]??null},
      __VFApp:{bindAccount(){},go(){}},confirm:()=>true,alert(){},
      FileReader:class{readAsText(){reader=this}},
      VFAuth:{client,current:()=>user,onChange(f){auth.push(f);f(user)},async saveCloud(){return {ok:true}},async loadCloud(){return {ok:true,data:null,settingsVersion:0}}}
    })
    c.window=c
    for(const n of ['fsrs','store','outbox','cloud-sync','app-settings'])vm.runInContext(src(n),c,{filename:n+'.js'})
    return Object.assign(c,{
      switchTo(id){user=id?{uid:id}:null;for(const f of auth)f(user)},
      selectImport(n){c.__VFApp.bindSettings();doc['import-file'].onchange()
        return ()=>{reader.result=JSON.stringify({type:'vocaforge-backup',data:{logs:Array.from({length:n},(_,i)=>({card_id:'A-import-'+i,reviewed_at:1730000000000+i,correct:true,grade:3}))}});reader.onload()}},
      async wait(){for(let i=0;i<20;i++){await new Promise(setImmediate);if(!c.VFSync._initializing)return}throw Error('sync timeout')}
    })
  }
  return {map,open,published,localStorage}
}
console.log('candidate',base)
{
 const {open,map,published}=fixture(), t=open();await t.wait();assert.equal(t.VFSync.enabled,true)
 const finish=t.selectImport(1)
 t.switchTo('B');await t.wait()
 assert.equal(t.VFAuth.current().uid,'B')
 finish();await t.VFOutbox.flush();await t.wait()
 if(t.VFSync.requestRecovery){const b=open('B');await b.wait()}
 assert.equal(t.Store.getLogs().length,0)
 assert.equal(published.length,0)
 assert.equal(t.VFOutbox.queueReport().items.length,0)
 console.log('late FileReader B local', t.Store.getLogs().map(x=>x.card_id),'published',published.map(x=>[x.user_id,x.card_id]))
}
{
 const {open,map,published}=fixture(), t=open(), u=open();await Promise.all([t.wait(),u.wait()])
 u.selectImport(1001)()
 const n=u.Store.getLogs().length
 const response=await t.VFSync.flushBeforeLogout()
 const localResponse=await u.VFSync.flushBeforeLogout()
 assert.equal(response.ok,false)
 assert.equal(n,1001)
 console.log('two tabs A', {n,response,localResponse})
 if(response.ok)t.switchTo(null)
 const backup=JSON.parse(map.get('vocaforge:last_logout_backup')||'null')
 console.log('after switch', {owner:map.get(owner),store:t.Store.getLogs().length,backup:backup?.data?.logs?.length,cloud:published.length,firstAnywhere:[...map.values()].some(v=>v.includes('"A-import-0"'))})
}
{
 const {open,map,published}=fixture(), t=open();await t.wait()
 map.set(owner,'B')
 let error=null
 try {t.Store.addLog({card_id:'stale-A',reviewed_at:1730000000000,correct:true,grade:3})} catch(e){error=e.message}
 assert.equal(error,'store-account-changed')
 console.log('owner changed, storage event pending', {error,stored:map.get('vocaforge:logs')?.includes('stale-A')||false})
}
{
 const {open,map,published}=fixture()
 map.delete(owner)
 map.set('vocaforge:logs',JSON.stringify([{card_id:'unknown',reviewed_at:1730000000000,grade:2}]))
 const t=open('B'); await t.wait()
 assert.equal(t.VFSync.recoveryStatus().requiresConfirmation,true)
 assert.equal(published.length,0)
 console.log('unconfirmed', {owner:map.get(owner),confirm:t.VFSync.recoveryStatus?.().requiresConfirmation,writes:published.length})
}
{
 const {open,map,published}=fixture()
 const key='vocaforge:daily',raw='{"2026-12-01":{"new":3}'
 map.set(key,raw)
 const t=open();await t.wait()
 const before={error:t.VFSync.lastError,retained:map.get(key)===raw}
 t.switchTo('B');await t.wait()
 assert.equal(map.get(key),raw)
 assert.equal(t.VFSync.recoveryExport(),null)
 assert.equal(published.length,0)
 console.log('truncated daily only',{before,owner:map.get(owner),rawFound:[...map.values()].includes(raw),backup:JSON.parse(map.get('vocaforge:last_logout_backup')||'null')?.data.daily})
}
{
 const {open,map,published,localStorage}=fixture(), t=open(), u=open()
 await Promise.all([t.wait(),u.wait()])
 const log={card_id:'fresh-A',reviewed_at:1730000000001,grade:3,correct:true}
 u.Store.addLog(log)
 // 模擬容量不足。追記と退避を失敗させ、既存キーの削除は有効。
 localStorage.setItem=()=>{throw new Error('synthetic quota')}
 const queued=u.VFOutbox.enqueueAnswer({cardId:log.card_id,log,touchedAt:log.reviewed_at,state:{state:'review'}})
 const localResponse=await u.VFSync.flushBeforeLogout()
 const response=await t.VFSync.flushBeforeLogout()
 if(response.ok)t.switchTo(null)
 assert.equal(response.ok,false)
 t.switchTo(null)
 assert.ok(map.get('vocaforge:logs').includes('fresh-A'))
 console.log('two tabs + quota',{queued,localResponse,response,cloud:published.length,retained:[...map.values()].some(v=>v.includes('fresh-A'))})
}
for (const phase of ['same-uid','dialog','owner']) {
 const {open,map,published}=fixture(), t=open(); await t.wait()
 const finish=t.selectImport(1)
 if(phase==='same-uid')t.switchTo('A')
 if(phase==='dialog')t.confirm=()=>{t.switchTo('B');return true}
 if(phase==='owner')map.set(owner,'B')
 finish();await t.wait()
 assert.equal(t.Store.getLogs().length,0)
 assert.equal(published.length,0)
 console.log('PASS interrupted import',phase)
}
for(const n of [1000,1001,2017,19999,20000,20001]){
 const {open,map,published}=fixture(),t=open();await t.wait()
 t.navigator.onLine=false
 t.selectImport(n)()
 const kept=t.Store.getLogs()
 const ids=new Set(kept.map(x=>x.card_id))
 assert.equal(ids.size,n)
 assert.equal(ids.size,kept.length)
 if(n>20000)assert.ok([...map.values()].some(v=>v.includes('"A-import-0"')))
 assert.equal(t.VFSync.backupBeforeReset('A'),true)
 assert.equal(JSON.parse(map.get('vocaforge:last_logout_backup')).data.logs.length,ids.size)
 const restarted=open();restarted.navigator.onLine=false
 assert.equal(restarted.Store.getLogs().length,ids.size)
 console.log('PASS offline / restart / backup',n)
}
{
 const {open,map,localStorage}=fixture(),t=open();await t.wait()
 const finish=t.selectImport(1),write=localStorage.setItem, original=map.get('vocaforge:logs')
 let failed=false
 localStorage.setItem=(k,v)=>{if(!failed&&k==='vocaforge:daily'){failed=true;throw Error('quota')}write(k,v)}
 finish()
 assert.ok(failed)
 assert.equal(map.get('vocaforge:logs'),original)
 assert.equal(map.has(t.Store.importBackupKey),false)
 console.log('PASS partial write rollback')
}

{
 const {open,map,published,localStorage}=fixture(), t=open(); await t.wait()
 const orig=localStorage.setItem
 localStorage.setItem=(k,v)=>{if(k==='vocaforge:import-backup')throw Error('quota');orig(k,v)}
 const result=t.Store.importData({type:'vocaforge-backup',data:{logs:Array.from({length:20001},(_,i)=>({card_id:'imp'+i,reviewed_at:1730000000000+i,correct:true,grade:3}))}},'merge')
 await t.VFOutbox.flush()
 assert.equal(result.ok,false);assert.equal(published.length,0)
 console.log('overflow',result,t.Store.getLogs().length,published.map(x=>x.card_id))
}
{
 const {open,map,published}=fixture();map.delete(owner)
 map.set('vocaforge:settings-sync:guest',JSON.stringify({value:{name:'guest-confidential'},edit:{id:'abc'}}))
 const t=open('B');await t.wait()
 assert.equal(t.VFSync.recoveryStatus().requiresConfirmation,true)
 console.log('guestOnly',published,t.VFSync.recoveryStatus().requiresConfirmation,t.Store.getSettingsSyncState())
}
{
 const {open,map,published,localStorage}=fixture(), t=open(); await t.wait()
 t.VF={STATE:{session:{deck:'new',settings:{requestRetention:.9},current:{shownAt:Date.now()}}}}
 vm.runInContext(src("session-answer"),t)
 const orig=localStorage.setItem
 localStorage.setItem=(k,v)=>{if(k==='vocaforge:logs')throw Error('quota');orig(k,v)}
 try{t.__VFSession.applyGrade({id:'test'},{format:'typing'},3,true)}catch(e){console.log('answer',e.message)}
 localStorage.setItem=orig
 assert.equal((await t.VFSync.flushBeforeLogout()).ok,false)
 assert.equal(JSON.parse(map.get(t.Store.pendingAnswerKey)).answerLog.card_id,'test')
 assert.equal(published.length,0)
 console.log('result',t.Store.getCard('test')?.reps,t.Store.getLogs().length,await t.VFSync.flushBeforeLogout(),published.map(x=>x.card_id))
}


{
 const {open,map,published,localStorage}=fixture();map.delete(owner)
 const t=open(null);await t.wait();t.Store.setSettings({reviewPerDay:187})
 t.switchTo('A');await t.wait()
 const orig=localStorage.setItem
 localStorage.setItem=(k,v)=>{if(k==='vocaforge:settings-sync:user:A')throw Error('quota');orig(k,v)}
 const r=await t.VFSync.confirmRecovery('A',t.VFSync.recoveryStatus().token)
 await t.wait();localStorage.setItem=orig
 assert.equal(t.VFSync.lastError,'settings-guest-transfer-failed')
 t.switchTo(null);await t.wait()
 assert.equal(t.Store.getStoredSettings().reviewPerDay,undefined)
 console.log('after signout',map.get(owner),t.Store.getStoredSettings(), t.VFSync.lastError)
 t.switchTo('B');await t.wait()
 assert.equal(t.VFSync.recoveryExport()?.local?.data?.settings?.reviewPerDay,undefined)
 console.log('after B',map.get(owner), t.VFSync.recoveryStatus().requiresConfirmation, t.VFSync.recoveryExport()?.local?.data?.settings)
}

for (const reject of [0,2]){
 const {open,map,published,localStorage}=fixture(), t=open(); await t.wait()
 t.VF={STATE:{session:{deck:'new',settings:{requestRetention:.9},current:{shownAt:Date.now()},idx:0,answered:0,correct:0,againIds:{}}}}
 t.__VFSession={nextCard(){}}
 vm.runInContext(src("session-answer"),t)
 const orig=localStorage.setItem
 let n=0
 localStorage.setItem=(k,v)=>{if(k==='vocaforge:daily'&&++n===reject)throw Error('quota');orig(k,v)}
 t.__VFSession.applyGrade({id:'test'},{format:'typing'},3,true)
 localStorage.setItem=orig
 const response=await t.VFSync.flushBeforeLogout()
 assert.equal(map.has(t.Store.pendingAnswerKey),!!reject)
 if(reject){assert.equal(response.ok,false);assert.equal(t.VF.STATE.session.idx,0)}
 else assert.equal(t.Store.getDaily(Date.now()).newFirstPassed,1)
 console.log('daily',JSON.stringify({reject,n,passed:t.Store.getDaily(Date.now()).newFirstPassed,advanced:t.VF.STATE.session.idx,pending:map.has(t.Store.pendingAnswerKey),response}))
}

{
 const {open,map,localStorage}=fixture(),t=open();await t.wait()
 const orig=localStorage.setItem
 localStorage.setItem=(k,v)=>{if(k==='vocaforge:last_logout_backup')throw Error('quota');orig(k,v)}
 t.switchTo('B');await t.wait()
 assert.equal(map.get(owner),'A')
 assert.equal(t.VFSync.lastError,'local-data-belongs-to-another-account')
 console.log('PASS failed backup refuses reset')
}
