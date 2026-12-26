// Local tester only. A new profile owns the synthetic exercises and is then discarded.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const url=new URL(process.env.TESTER_URL || 'http://127.0.0.1:4180/')
assert.equal(url.hostname,'127.0.0.1')
assert.equal(url.protocol,'http:')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||'/usr/bin/chromium',args:['--disable-webgl']})
try{
 const page=await browser.newPage({hasTouch:true,viewport:{width:390,height:844},locale:'ja-JP',reducedMotion:'reduce',serviceWorkers:'block'})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('dialog',d=>{errors.push(d.message());void d.dismiss()})
 await page.route('**/*',r=>new URL(r.request().url()).origin===url.origin?r.continue():r.abort())
 await page.goto(url.href)
 await page.waitForSelector('.vt-today')
 assert.equal(await page.evaluate(()=>VF_CONFIG.TESTER),true)
 const route=screen=>page.evaluate(screen=>VF.go(screen,{}),screen)
 const value=()=>page.locator('.kb-display').inputValue()
 const key=k=>page.locator('[data-k="'+k+'"]')
 const checkInput=async()=>{
   await key('a').press('Enter')
   await key('b').press('Space')
   await key('c').tap()
   await key('d').click()
   await key('e').evaluate(el=>el.click())
   assert.equal(await value(),'abcde')
   await key('Backspace').press('Space')
   assert.equal(await value(),'abcd')
 }
 await route('settings')
 assert.equal(await page.locator('.vf-quality [role=combobox]').getAttribute('aria-describedby'),'vf-glass-help')
 await page.locator('[data-sec=keyboard] [data-slot=accordion-trigger]').click()
 await checkInput()
 await page.locator('[data-kb-align]').last().click()
 assert.equal(await value(),'abcd')
 await page.locator('button[data-theme=dark]').click()
 assert.equal(await value(),'abcd')
 console.log('PASS help, virtual input, no doubled pointer entry, preferences preserve draft')
 await route('browse')
 const radio=page.getByRole('radio',{name:'英単語',exact:true})
 const original=await radio.elementHandle()
 await page.locator('#browse-q').fill('create')
 await page.waitForTimeout(410)
 await page.getByRole('radio',{name:'英熟語',exact:true}).click()
 assert(await original.evaluate(el=>el.isConnected))
 assert.equal(await page.locator('#browse-q').inputValue(),'')
 assert.equal(await page.locator('[data-detail]').first().getAttribute('data-deck'),'phrases')
 console.log('PASS deck lens retained, search and results reset together')
 async function typed(){
  await page.evaluate(()=>{
   const cards=VF.deckCards('words')
   VF.STATE.route='session'
   VF.STATE.session={queue:[cards[0]],idx:0,total:1,pool:cards.slice(0,6),answered:0,settings:{...Store.getSettings(),onScreenKeyboard:true},formatLock:'type-je'}
   __VFSession.nextCard()
  })
 }
 await typed()
 await checkInput()
 await page.locator('#sess-quit').press('Enter')
 await page.waitForSelector('.vt-today')
 assert.equal(await page.evaluate(()=>Store.getReviewCount()),0)
 await typed()
 await key('x').press('Space')
 await page.locator('#kb-dontknow').press('Enter')
 await page.waitForSelector('[data-grade]')
 assert.equal(await page.evaluate(()=>Store.getReviewCount()),0)
 assert.deepEqual(errors,[])
 console.log('PASS physical and touch keys, focused exit, skip, no unintended grade')
}finally{await browser.close()}
