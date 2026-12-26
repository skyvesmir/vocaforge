// Real rAF intervals. No screenshots, clock overrides or network services in the sampling loop.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
const url = process.env.PREVIEW_URL ?? 'http://127.0.0.1:3000/'
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/chromium',
  args: ['--enable-unsafe-swiftshader'],
})
const errors = []
try {
  for (const q of ['lite', 'high']) {
    const p = await browser.newPage({
      viewport: { width: 1280, height: 864 },
      locale: 'ja-JP',
      colorScheme: 'light',
    })
    p.on('pageerror', (e) => errors.push(e.message))
    await p.goto(url + '?quality=' + q)
    await p.evaluate(() => document.fonts.ready)
    if (q === 'high') await p.waitForSelector('#start[data-optical]', { timeout: 30000 })
    assert.equal(await p.locator('html').getAttribute('data-quality'), q)
    await p.evaluate(() => document.querySelector('#picker').click())
    await p.waitForFunction(
      () => document.querySelector('#pour').style.getPropertyValue('--vf-phase') === '1',
    )
    await p.keyboard.press('Escape')
    await p.waitForSelector('#pour', { state: 'hidden' })
    const client = await p.context().newCDPSession(p)
    const counts = async () => {
      await client.send('HeapProfiler.collectGarbage')
      const { usedSize } = await client.send('Runtime.getHeapUsage')
      const { nodes, jsEventListeners } = await client.send('Memory.getDOMCounters')
      return { usedSize, nodes, jsEventListeners, canvases: await p.locator('canvas').count() }
    }
    const before = await counts()
    const measurements = await p.evaluate(async () => {
      const menu = document.querySelector('#picker'),
        list = document.querySelector('#choices'),
        panel = document.querySelector('#pour')
      const raf = () => new Promise((r) => requestAnimationFrame(r))
      const pause = (t) => new Promise((r) => setTimeout(r, t))
      const dt = [],
        openMS = [],
        closeMS = []
      for (let cycle = 0; cycle < 5; cycle++) {
        for (const open of [true, false]) {
          let t = await raf()
          const start = t
          menu.click()
          do {
            const next = await raf()
            dt.push(next - t)
            t = next
            if (t - start > 15000) throw Error('Animation timeout')
          } while (open ? +panel.style.getPropertyValue('--vf-phase') < 0.95 : !list.hidden)
          ;(open ? openMS : closeMS).push(t - start)
          await pause(140)
        }
      }
      await pause(700)
      const percentile = (array, k) =>
        +array
          .slice()
          .sort((a, b) => a - b)
          [Math.floor((array.length - 1) * k)].toFixed(1)
      return {
        p50: percentile(dt, 0.5),
        p95: percentile(dt, 0.95),
        open95MedianMS: percentile(openMS, 0.5),
        closeMedianMS: percentile(closeMS, 0.5),
        intervals: dt.length,
        longerThan50: dt.filter((t) => t > 50).length,
        openMS,
        closeMS,
      }
    })
    const after = await counts()
    console.log(JSON.stringify({ browser: browser.version(), q, before, after, measurements }))
    assert.equal(before.canvases, after.canvases)
    if (q === 'high') {
      await p.locator('.vf-edit').click()
      for (const mode of ['軽量', '高精細', '軽量', '高精細']) {
        await p.getByRole('radio', { name: mode }).click()
        const high = mode === '高精細'
        await p.waitForSelector('#start[data-optical]', { state: high ? 'attached' : 'detached' })
        assert.equal(await p.locator('html').getAttribute('data-quality'), high ? 'high' : 'lite')
      }
      await p.keyboard.press('Escape')
      await p.waitForSelector('dialog', { state: 'hidden' })
      const pixels = await p.locator('#start canvas').evaluate((c) => {
        const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
        let n = 0
        for (let i = 3; i < data.length; i += 4) if (data[i]) n++
        return n
      })
      assert.ok(pixels > 1000)
      console.log('quality round trips 2, visible pixels on start', pixels)
    }
    await p.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
