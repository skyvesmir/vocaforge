// Controlled-time screenshots. These are NOT real-time benchmarks.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import fs from 'node:fs/promises'
const url = process.env.PREVIEW_URL ?? 'http://127.0.0.1:3000/'
const out = process.env.EVIDENCE ?? '../../evidence'
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
const delay = (t) => new Promise((r) => setTimeout(r, t))
for (const name of ['after', 'motion']) await fs.mkdir(out + '/' + name, { recursive: true })
try {
  for (const quality of ['lite', 'high']) {
    const shots = []
    const p = await browser.newPage({
      viewport: { width: 1280, height: 864 },
      colorScheme: 'light',
      locale: 'ja-JP',
    })
    p.on('pageerror', (e) => errors.push(e.message))
    const start = new Date('2026-12-25T18:00:00Z')
    await p.clock.install({ time: start })
    await p.goto(url + '?quality=' + quality)
    if (quality === 'high') await p.waitForSelector('#start[data-optical]', { timeout: 45000 })
    await p.evaluate(() => document.fonts.ready)
    await p.clock.pauseAt(new Date(+start + 90000))
    await p.clock.runFor(500)
    const snap = async (name, clip) => {
      if (quality === 'high') await delay(35)
      const record = await p.evaluate(() => {
        const el = (q) => document.querySelector(q)
        const rect = (q) => {
          const r = el(q).getBoundingClientRect()
          return [r.x, r.y, r.width, r.height].map((n) => +n.toFixed(2))
        }
        return {
          phase: el('#pour').style.getPropertyValue('--vf-phase'),
          menu: rect('#choices'),
          lens: rect('nav .vf-lens'),
          thumb: rect('.vf-slider .vf-thumb'),
          position: el('#start').style.getPropertyValue('--vf-shift'),
          optical: document.querySelectorAll('[data-optical]').length,
        }
      })
      shots.push({ name, ...record })
      await p.screenshot({
        path: out + '/motion/' + quality + '-' + name + '.png',
        clip,
        timeout: 15000,
      })
    }
    const rect = async (q) => p.locator(q).boundingBox()
    const hit = async (q) => p.locator(q).evaluate((e) => e.click())
    const clip = (b, dx, dy, w, h) => ({
      x: Math.floor(b.x + dx),
      y: Math.floor(b.y + dy),
      width: w,
      height: h,
    })
    const picker = await rect('#picker')
    const area = clip(picker, -42, -27, 266, 306)
    console.log(quality, 'menu', picker)
    await hit('#picker')
    let prev = 0
    for (const t of [32, 64, 96, 128, 176, 240, 352, 640]) {
      await p.clock.runFor(t - prev)
      prev = t
      await snap('open-' + t, area)
    }
    assert.ok(shots[0].menu[3] < shots[3].menu[3] && shots[3].menu[3] < shots[7].menu[3])
    await hit('#picker')
    await p.clock.runFor(80)
    await snap('close-80', area)
    await hit('#picker')
    await snap('reverse-0', area)
    assert.deepEqual(shots.at(-2).menu, shots.at(-1).menu)
    await p.clock.runFor(32)
    await snap('reverse-32', area)
    await p.clock.runFor(144)
    await snap('reverse-176', area)
    await p.keyboard.press('Escape')
    await p.clock.runFor(660)
    const m = p.mouse
    const dock = await rect('nav')
    const strip = clip(dock, -35, -16, 620, 108)
    const y = dock.y + dock.height / 2
    await m.move(dock.x + 58, y)
    await m.down()
    for (const [t, x] of [
      [65, 68],
      [114, 166],
      [165, 291],
      [224, 421],
      [282, 560],
      [350, 616],
      [463, 310],
    ]) {
      await m.move(dock.x + x, y)
      await p.clock.runFor(64)
      await snap('dock-x' + x, strip)
    }
    await m.move(dock.x + 104, y - 110)
    await m.up()
    await p.clock.runFor(620)
    await snap('dock-rest', strip)
    const limit = await rect('#limit')
    const bar = clip(limit, -16, -30, 450, 93)
    for (const t of [0.33, 0.45, 0.77, 0.92, 0.42]) {
      await m.move(limit.x + t * limit.width, limit.y + limit.height / 2)
      if (t === 0.33) await m.down()
      await p.clock.runFor(65)
      await snap('range-' + Math.round(t * 100), bar)
    }
    await m.up()
    await p.clock.runFor(730)
    await snap('range-rest', bar)
    const startButton = await rect('#start')
    const button = clip(startButton, -35, -27, 570, 112)
    await m.move(startButton.x + 55, startButton.y + 31)
    await m.down()
    await p.clock.runFor(144)
    await snap('press', button)
    await m.move(startButton.x - 26, startButton.y + 15)
    await p.clock.runFor(144)
    await snap('pull', button)
    await m.up()
    await p.clock.runFor(128)
    await snap('release', button)
    await p.clock.runFor(652)
    await snap('rest', button)
    assert.equal(await p.locator('dialog').isVisible(), false, 'release outside cancels')
    assert.ok(shots[13].lens[0] !== shots[15].lens[0])
    assert.ok(shots[22].thumb[2] > shots[25].thumb[2])
    await fs.writeFile(out + '/motion/' + quality + '.json', JSON.stringify(shots, null, 2))
    await p.close()
    console.log(quality, shots.length, 'frames')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
