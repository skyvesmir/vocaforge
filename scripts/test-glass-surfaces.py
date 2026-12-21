"""Run the optical renderer on local builds. No real account, production data or third-party traffic."""
import argparse
import json
import time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', required=True)
parser.add_argument('--theme', choices=['dark', 'light'], default='dark')
parser.add_argument('--width', type=int, default=390)
parser.add_argument('--screenshots', type=Path)
parser.add_argument('--case', choices=['all', 'home', 'settings', 'study', 'browse', 'stats'], default='all')
parser.add_argument('--motion', choices=['reduce', 'no-preference'], default='reduce')
args = parser.parse_args()
origin = urlsplit(args.url)
if origin.scheme != 'http' or origin.hostname != '127.0.0.1' or not origin.port or origin.username or origin.password:
    parser.error('use only a loopback HTTP origin')
base = 'http://127.0.0.1:' + str(origin.port)
errors, blocked = [], []


def check(name, selectors):
    start = time.monotonic()
    page.wait_for_function("""selectors => selectors.every(s => {
        const host = document.querySelector(s);
        const c = host?.querySelector(':scope > .vf-optic [data-glass-ready] canvas');
        return c && c.width && c.height && getComputedStyle(c.parentElement).opacity === '1' &&
          c.getContext('2d').getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data[3] > 0;
    })""", arg=selectors, timeout=90000)
    metrics = page.evaluate("""selectors => {
        const all = [...document.querySelectorAll('.vf-optic')];
        const alpha = selectors.map(s => {
            const slot = document.querySelector(s).querySelector(':scope > .vf-optic');
            const c = slot.querySelector('[data-glass-ready] canvas');
            const ctx = c.getContext('2d');
            if (!slot.inert || slot.getAttribute('aria-hidden') !== 'true' ||
                getComputedStyle(slot).pointerEvents !== 'none' || !c.width || !c.height ||
                getComputedStyle(c.parentElement).opacity !== '1') return 0;
            return ctx.getImageData(Math.floor(c.width/2), Math.floor(c.height/2),1,1).data[3];
        });
        return {alpha, mounted:all.length, ready:all.filter(s=>s.querySelector('[data-glass-ready]')).length,
            width:innerWidth, scroll:document.documentElement.scrollWidth,
            unique:all.every(s=>s.parentNode.querySelectorAll(':scope > .vf-optic').length===1),
            skip:document.querySelector('#app').hasAttribute('data-glass-skip'),
            dark:document.documentElement.classList.contains('dark')};
    }""",selectors)
    assert metrics['unique'] and metrics['skip'] and all(metrics['alpha']), metrics
    assert metrics['mounted'] <= 8 and metrics['width'] >= metrics['scroll'], metrics
    assert metrics['dark'] == (args.theme == 'dark'), metrics
    assert not errors and not blocked, (errors, blocked)
    print('PASS', name, 'wait_s', round(time.monotonic()-start, 2), json.dumps(metrics), flush=True)
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=args.screenshots/(name+'.png'), timeout=90000)


def nav(name):
    page.locator('nav [data-nav="'+name+'"]').click()
    expect(page.locator('nav [aria-current=page]')).to_have_attribute('data-nav', name)
    page.evaluate("document.querySelector('.vf-karo-corner .vf-karo-close')?.click()")


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path='/usr/bin/chromium',
        args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width':args.width,'height':845}, service_workers='block',
                            color_scheme=args.theme,reduced_motion=args.motion)
    page.set_default_timeout(60000)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base+'/') else
               (blocked.append(urlsplit(r.request.url).hostname),r.abort()))
    page.on('pageerror',lambda e:errors.append(str(e)))
    # Set the same device-local display preference as the UI before cold start.
    # This elects full rendering even on a machine with only software WebGL.
    page.add_init_script("""for (const build of ['study','tester']) {
        localStorage.setItem('vf-astra:'+build+':vf-glass-quality','full');
    }""")
    page.goto(base+'/', wait_until='domcontentloaded')
    page.wait_for_selector('nav [data-nav=home]')
    page.evaluate("document.querySelector('.vf-karo-corner .vf-karo-close')?.click()")
    print(browser.version,args.theme,args.motion,args.width,'SwiftShader',flush=True)
    if args.case in ('all','home'):
        check('home',['nav.fixed','nav [aria-current]','.vt-today','.vt-today .vf-cta'])
    if args.case in ('all','stats'):
        nav('stats')
        check('stats',['nav.fixed','.vs-stat-summary','.vs-chart-panel'])
    if args.case in ('all','browse'):
        nav('browse')
        check('browse',['nav.fixed','#flash-entry','.vb-seg-btn.is-active'])
        page.locator('[data-detail]').first.click()
        check('dialog',['[role=dialog] > div:first-child'])
        page.keyboard.press('Escape')
        expect(page.locator('[role=dialog]')).to_have_count(0)
        page.locator('#flash-entry').click()
        page.locator('[data-fc-sec=all]').click()
        check('flashcard', ['#fc-card','#fc-next'])
        page.locator('#fc-exit').click()
        if not page.locator('nav').count():
            page.locator('#fc-back').click()
    if args.case in ('all','settings'):
        nav('settings')
        expect(page.locator('#vf-glass-quality')).to_have_js_property('value', 'full')
        check('settings',['nav.fixed','details[data-sec=appearance]','[data-theme][aria-pressed=true]'])
        expect(page.get_by_role('switch',name='魔女文字',exact=True)).to_be_visible(timeout=45000)
        page.locator('#vf-glass-quality').click()
        page.get_by_role('option', name='軽量').click()
        expect(page.locator('.vf-optic')).to_have_count(0,timeout=30000)
        expect(page.locator('.vf-glass-mount')).to_have_count(0)
        page.locator('#vf-glass-quality').click()
        page.get_by_role('option', name='立体').click()
        check('restored',['nav.fixed','details[data-sec=appearance]'])
    if args.case in ('all','study'):
        nav('decks')
        check('decks',['nav.fixed','.vf-tab[aria-pressed=true]','[data-group=all]'])
        page.locator('[data-group=all]').click()
        check('question',['.vf-sess-stage','.opt'])
        page.locator('.opt').first.click()
        check('feedback',['#feedback > .bg-slate-900'])
        expect(page.locator('.opt.is-correct')).to_have_count(1)
        expect(page.locator('.opt .vf-optic')).to_have_count(0)
        page.locator('[data-grade="3"]').click()
        expect(page.locator('#feedback [data-grade]')).to_have_count(0)
    assert not errors and not blocked, (errors,blocked)
    print('PASS no page errors or cross-origin requests',flush=True)
    browser.close()
