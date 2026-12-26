// Start the preview before testing. All records used by the page are in-memory fixtures.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createRequire } from 'node:module'
const url = process.env.PREVIEW_URL ?? 'http://127.0.0.1:3000/'
const executablePath = process.env.CHROME ?? '/usr/bin/chromium'
const browser = await chromium.launch({ executablePath, args: ['--enable-unsafe-swiftshader'] })
const errors = []
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const eq = assert.equal
async function page(width, height, options = {}) {
  const p = await browser.newPage({ locale: 'ja-JP', viewport: { width, height }, ...options })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (!r.url().startsWith(url) && !r.url().startsWith('data:')) errors.push(r.url())
  })
  await p.goto(url)
  await p.waitForSelector('html[data-quality]')
  await p.evaluate(() => document.fonts.ready)
  return p
}
async function audit(p) {
  await p.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
  const problems = await p.evaluate(async () =>
    (await window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map(
      (v) => [v.id, v.nodes.map((x) => x.target)],
    ),
  )
  console.log('axe', problems)
  assert.deepEqual(problems, [])
}
try {
  console.log('Chromium', browser.version())
  for (const [w, h] of [
    [320, 260],
    [320, 568],
    [360, 640],
    [390, 844],
    [768, 1024],
    [800, 600],
    [801, 844],
    [1024, 768],
    [1280, 800],
    [1440, 960],
  ]) {
    const p = await page(w, h, { hasTouch: true, colorScheme: w % 3 ? 'dark' : 'light' })
    eq(await p.evaluate(() => document.documentElement.scrollWidth), w)
    await p.locator('#picker').tap()
    await pause(490)
    const dims = await p.locator('#choices').boundingBox()
    console.log('layout', w, h, 'menu y / height', Math.round(dims.y), Math.round(dims.height))
    assert.ok(dims.y > -1 && dims.y + dims.height < h + 1)
    await p.keyboard.press('Escape')
    await p.locator('.vf-dock [data-page=list]').tap()
    await pause(480)
    assert.ok(await p.locator('dialog').isVisible())
    await p.keyboard.press('Escape')
    await p.waitForSelector('dialog', { state: 'hidden' })
    await p.close()
  }
  const p = await page(1440, 960)
  const key = (k) => p.keyboard.press(k)
  const focus = () => p.evaluate(() => document.activeElement.id)
  const attr = (q, a) => p.locator(q).getAttribute(a)
  const click = (q) => p.locator(q).click()
  const waitClosed = () => p.waitForSelector('dialog', { state: 'hidden' })
  const sleep = () => pause(530)
  await audit(p)
  await click('#theme')
  eq(await attr('html', 'data-theme'), 'dark')
  await click('#picker')
  await sleep()
  await audit(p)
  await key('End')
  await key('Enter')
  eq(await p.locator('#chosen').textContent(), '語源')
  eq(await focus(), 'picker')
  await key('Space')
  await key('Home')
  await key('Escape')
  eq(await p.locator('#chosen').textContent(), '語源')
  await key('Tab')
  eq(await focus(), 'mix')
  await key('Space')
  eq(await attr('#mix', 'aria-checked'), 'false')
  await key('Tab')
  eq(await focus(), 'limit')
  await key('End')
  eq(await p.locator('#limit').inputValue(), '80')
  await key('ArrowLeft')
  eq(await p.locator('#amount').textContent(), '75')
  await click('#start')
  await sleep()
  await audit(p)
  eq(await p.locator('#content strong').textContent(), 'port')
  await key('Shift+Tab')
  eq(await focus(), 'answer')
  await key('Enter')
  eq(await p.locator('[role=status]').textContent(), '運ぶ')
  await key('Tab')
  assert.ok(await p.locator('[data-close]:focus').count())
  await key('Escape')
  await waitClosed()
  eq(await focus(), 'start')
  await click('.vf-edit')
  await sleep()
  await audit(p)
  await key('Tab')
  await key('End')
  eq(await attr('html', 'data-quality'), 'lite')
  eq(await p.locator('[role=radio][aria-checked=true]').textContent(), '軽量')
  await key('Escape')
  await waitClosed()
  await p.locator('#ring').click({ button: 'right' })
  await sleep()
  eq(await p.locator('#heading').textContent(), 'クイック操作')
  await click('#breakdown')
  eq(await p.locator('#heading').textContent(), '今日の復習の内訳')
  await key('Escape')
  await waitClosed()
  eq(await focus(), 'ring')
  const count = async () => p.locator('canvas').count()
  const before = await count()
  for (let i = 0; i < 10; i++) {
    await p.locator('.vf-edit').evaluate((e) => e.click())
    await pause(100)
    await key('Escape')
    await waitClosed()
  }
  eq(await count(), before)
  console.log('keyboard / focus / 10 dialog cycles, canvas count', before)
  await p.close()
  const reduced = await page(390, 844, {
    reducedMotion: 'reduce',
    forcedColors: 'active',
    colorScheme: 'dark',
  })
  await reduced.locator('#picker').click()
  await pause(100)
  eq(
    await reduced
      .locator('#pour')
      .getAttribute('style')
      .then((v) => v.includes('--vf-phase: 1')),
    true,
  )
  await reduced.keyboard.press('Escape')
  await pause(80)
  assert.ok(await reduced.locator('#choices').isHidden())
  await reduced.close()
  const no = await browser.newPage()
  await no.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      return type.startsWith('webgl') ? null : get.call(this, type, ...rest)
    }
  })
  await no.goto(url + '?quality=high')
  eq(await no.locator('html').getAttribute('data-quality'), 'lite')
  await no.locator('#picker').click()
  await pause(430)
  await no.locator('#choice-1').click()
  eq(await no.locator('#chosen').textContent(), '英単語')
  await no.close()
  assert.deepEqual(errors, [])
  console.log('PASS')
} finally {
  await browser.close()
}
