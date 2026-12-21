// Build a separate private staging directory. Never add server files to Pages assets.
import {build} from 'esbuild';
import {readFile,cp,mkdir,writeFile} from 'node:fs/promises';
const base = 'cloud-build';
const pages = base+'/pages';
const functionsDir = base+'/supabase/functions/learning';
await mkdir(base); // refuse stale, mixed or non-empty releases
await mkdir(functionsDir,{recursive:true});
await cp('dist/static',pages+'/static',{recursive:true});
await cp('dist/astra-offline-shell.txt',pages+'/index.html');
for (const name of ['sw.js','astra-offline-shell.txt']) await cp('dist/'+name,pages+'/'+name);
await mkdir(pages+'/api',{recursive:true});
await writeFile(pages+'/api/health',JSON.stringify({ok:true,name:'VocaForge',tester:false,protocol:2}));
await writeFile(pages+'/_routes.json',JSON.stringify({version:1,include:['/astra/*'],exclude:[]}));
await writeFile(pages+'/_headers','/api/health\n  Content-Type: application/json\n/sw.js\n  Cache-Control: no-cache\n/*\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n');
await writeFile(base+'/supabase/config.toml','[functions.learning]\nverify_jwt = false\nentrypoint = "./functions/learning/index.js"\n');
for (const [entry,outfile] of [['worker',pages+'/_worker.js'],['edge',functionsDir+'/index.js']]) {
  await build({entryPoints:['server/cloud/'+entry+'.mjs'],outfile,format:'esm',platform:'neutral',
    target:'es2022',bundle:true,external:['npm:postgres@3.4.8'],legalComments:'inline'});
  console.log(entry,(await readFile(outfile)).length,'bytes');
}
