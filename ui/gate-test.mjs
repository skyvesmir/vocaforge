import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const dir=process.env.EVIDENCE||'dist/evidence'
fs.mkdirSync(dir,{recursive:true})
const b=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--enable-unsafe-swiftshader']})
const p=await b.newPage({deviceScaleFactor:Number(process.env.SCALE||1),viewport:{width:490,height:800},locale:'ja-JP'})
const errors=[]
p.on('pageerror',e=>{errors.push(e.message); console.log('error',e.message)})
p.setDefaultTimeout(60000)
try{
await p.addInitScript(()=>{
 window.fused=0;window.draws=0
 const proto=WebGL2RenderingContext.prototype
 const locs=new WeakMap()
 for(const fn of ['getUniformLocation','uniform1i','uniform1f','drawArrays']){
 const real=proto[fn]
 proto[fn]=function(...a){
  const result=real.apply(this,a)
  if(fn==='getUniformLocation'&& result)locs.set(result,a[1])
  if(fn.startsWith('uniform')&&/near.*count/i.test(locs.get(a[0])) && a[1]>0)window.fused++
  if(fn==='drawArrays')window.draws++
  return result
 }
 }
})
const lite=!!process.env.LITE;await p.goto('http://127.0.0.1:4174/'+(lite?'?lite':''))
const wait=ms=>p.waitForTimeout(ms)
const snap=name=>p.screenshot({path:dir+'/'+name+'.png'})
await wait(1600)
console.log(await p.evaluate(()=>document.body.innerText.slice(0,240)))
await snap('gate')
console.log('high',await p.evaluate(()=>[window.fused,window.draws,document.querySelectorAll('[data-glass-ready]').length]))
if(!lite)await p.waitForSelector('#left[data-glass-ready]')
let box=await p.locator('#left').boundingBox()
if(!process.env.SKIP_PULL){await p.mouse.move(box.x+12,box.y+20);await p.mouse.down();await p.mouse.move(box.x-24,box.y+16);await wait(320);await snap('pull');await p.mouse.up();await wait(450)}
await p.locator('#left').evaluate(e=>e.click())
const sw=p.getByRole('switch')
console.log('switch',await sw.boundingBox())
const t=await sw.boundingBox(); await p.mouse.move(t.x+10,t.y+13);await p.mouse.down();await p.mouse.move(t.x+t.width-4,t.y+10,{steps:3});await wait(170);await snap('switch');await p.mouse.up();await wait(350)
const select=p.getByRole('combobox')
await select.evaluate(e=>e.click());await wait(90);await snap('neck');await wait(520);await snap('open')
await p.keyboard.press('Escape');await wait(65);await select.evaluate(e=>e.click());await wait(500)
console.log('reverse',await select.getAttribute('aria-expanded'))
if(await select.getAttribute('aria-expanded')!=='true')await select.evaluate(e=>e.click())
await p.getByRole('option',{name:'語源'}).evaluate(e=>e.click());await wait(500)
const slider=p.getByRole('slider')
await slider.press('ArrowRight')
await wait(400)
const output=()=>p.locator('output').textContent()
console.log('applied',await output())
const expected=await output()
for(const quality of (lite?[]:['lite','high'])){
 await p.locator('#quality').evaluate(e=>e.click());await wait(800);await snap(quality)
 console.log(quality,await output(),await p.evaluate(()=>[window.fused,window.draws,document.querySelectorAll('[data-glass-ready]').length]))
 assert.equal(await output(),expected)
}
assert.equal(expected,'true/roots/35/1')
if(!lite)assert.ok(await p.evaluate(()=>window.fused>0))
assert.deepEqual(errors,[])
console.log('PASS')
} finally {await b.close()}
