import {build} from 'esbuild'
import {readFile,writeFile,mkdir} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const check=process.argv.includes('--gate')
const out=resolve(check?'dist':'../public/static')
await mkdir(out,{recursive:true})
if(check)await writeFile(out+"/index.html",await readFile("gate.html"))
// Keep the originals hash-verifiable. Choose the kit's own no-WebGL branches for the light preference.
const quality={name:'vf-quality',setup(b){
 b.onLoad({filter:/kit\/(engine|controls\/glass\/useGlassCanvas)\.ts$/}, async ({path})=>{
  const original=await readFile(path,'utf8')
  const contents=path.endsWith('engine.ts')
    ?original.replace('export function getGlassEngine(): GlassEngine | null {',"$&\n  if (typeof document !== 'undefined' && document.documentElement.dataset.quality === 'lite') return null")
    :original.replace('const canvas = canvasRef.current', "if (document.documentElement.dataset.quality === 'lite') { setFailed(true); return }\n    $&")
  if(original===contents) throw Error('Review upstream quality hooks')
  return {contents,loader:'ts'}
 })
}}
const result=await build({entryPoints:[check?'gate.tsx':'main.tsx'],bundle:true,jsx:'automatic',format:'iife',target:'es2022',minify:true,legalComments:'inline',metafile:true,outfile:out+'/glass.js',plugins:[quality]})
await mkdir('dist',{recursive:true})
await writeFile('dist/inputs.json',JSON.stringify(Object.entries(result.metafile.outputs).flatMap(([,o])=>Object.entries(o.inputs).filter(([s])=>s.startsWith('kit/'))),null,2))
execFileSync('./node_modules/.bin/tailwindcss',['-i','app.css','-o',out+'/glass.css','--minify'],{stdio:'inherit'})
const licenses=await Promise.all(['kit','@ui-sdk/core','@ui-sdk/react','react','react-dom','scheduler','lucide-react','tailwindcss'].map(async n=>{
 const f=n==='kit'?'kit/LICENSE':'node_modules/'+n+'/LICENSE'
 return n+'\n'+await readFile(f,'utf8')
}))
await writeFile(out+'/glass-LICENSE.txt',licenses.join('\n\n'))
