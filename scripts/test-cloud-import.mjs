// Simulate a Google account unlink while file import is awaiting user input.
// Every step uses the same Supabase UUID. No file or network is accessed.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

for (const bindingThrough of [0,1,2,3]) {
  test('old owner is bound through session response '+bindingThrough, async () => {
    const owner=crypto.randomUUID(),legacyOwner='google:123456789';
    const data={settings:{newPerDay:41},cards:{},daily:{},seen:{},reviewCount:0,logs:[]};
    const packet={app:'vocaforge',type:'vocaforge-backup',version:2,owner:legacyOwner,exportedAt:new Date().toISOString(),data};
    let writes=0,checks=0;
    const done=Promise.withResolvers();
    const app={},file={files:[{size:500,text:async()=>JSON.stringify(packet)}]};
    const context={
      Blob,AbortSignal,crypto,structuredClone,clearTimeout,setTimeout, VF_CONFIG:{TESTER:false},
      addEventListener(){},document:{addEventListener(){},getElementById:id=>id==='app'?app:id==='import-file'?file:{},querySelectorAll:()=>[]},
      location:{reload(){done.resolve('reload');}},
      __VFApp:{dialog:async (message,options)=>options?.action ? true : done.resolve(message)},
      Store:{setLastSeenServerTime(){},mergeDailyRecord(){}},
      VFVault:{open(){},settled(){},cloudState:async()=>({ops:[]}),snapshot:()=>vm.runInContext('('+JSON.stringify({owner,op:"test",revision:0,data:{...data,settings:{}}})+')',context),reconcile(){writes++},stop(){}},
      VFCloud:{ownerId:()=>true,remembered:()=>owner,connect:()=>({send:async()=>{},pull:async()=>Date.now()})},
      fetch:async path=>{
        assert.equal(path,'/astra/session');
        const user={uid:owner,email:'test@example.invalid'};
        if (++checks<=bindingThrough) user.legacyOwner=legacyOwner;
        return Response.json({enabled:true,fixture:true,protocol:2,user});
      }
    };
    context.window=context;
    vm.createContext(context);
    for(const name of ['astra-schema','astra-sync','astra-recovery']) {
      const src=await readFile(new URL('../public/static/'+name+'.js',import.meta.url),'utf8');
      vm.runInContext(src,context);
    }
    await context.VFSync.init();
    context.VFRecovery.bind();
    file.onchange();
    const outcome=await done.promise;
    assert.equal(writes,bindingThrough===3?1:0,outcome);
    assert.equal(outcome==='reload',bindingThrough===3);
  });
}
