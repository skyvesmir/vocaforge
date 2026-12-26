"""Run the optical renderer on local builds. No real account, production data or third-party traffic."""
import argparse
import json
import time
from pathlib import Path
from glass_test import PROXY, SOFTWARE, check_bundle, choose_quality, isolate, local_origin, nav
from playwright.sync_api import sync_playwright, expect

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', required=True)
parser.add_argument('--theme', choices=['dark', 'light'], default='dark')
parser.add_argument('--width', type=int, default=390)
parser.add_argument('--screenshots', type=Path)
parser.add_argument('--case', choices=['all', 'home', 'settings', 'study', 'browse', 'stats'], default='all')
parser.add_argument('--motion', choices=['reduce', 'no-preference'], default='reduce')
parser.add_argument('--chromium', default='/usr/bin/chromium')
parser.add_argument('--dpr', type=float, default=1)
args = parser.parse_args()
origin = local_origin(parser, args.url)


def check(name, selectors):
    start = time.monotonic()
    # In 4.0.5 a layer paints its own host. A moving tab may also have a
    # lens, so check the first, underlying canvas of each named surface.
    state = page.wait_for_function("""selectors => {
        const hosts = selectors.map(selector=>document.querySelector(selector))
        if (hosts.some(el=>!el?.hasAttribute('data-glass-ready'))) return false
        const alpha = hosts.map(el=>{
            const c=el.querySelector(':scope > canvas')
            if(!c?.width || !c.height || c.ariaHidden!=='true' ||
               getComputedStyle(c).pointerEvents!=='none' ||
               +getComputedStyle(c).opacity===0) return 0
            return c.getContext('2d').getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data[3]
        })
        if (alpha.some(a=>!a)) return false
        return {alpha, mounted:document.querySelectorAll('[data-glass-host]').length,
            ready:document.querySelectorAll('[data-glass-ready]').length,
            width:innerWidth, scroll:document.documentElement.scrollWidth,
            dark:document.documentElement.classList.contains('dark')}
    }""", arg=selectors,timeout=120000)
    metrics = state.json_value()
    assert metrics['ready'] <= metrics['mounted'] and metrics['width'] >= metrics['scroll'], metrics
    assert metrics['dark'] == (args.theme == 'dark'), metrics
    assert not errors, errors
    print('PASS', name, 'wait_s', round(time.monotonic()-start, 2), json.dumps(metrics), flush=True)
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=args.screenshots/(name+'.png'), timeout=90000)


bar = 'nav [role=tablist]'
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=args.chromium, args=SOFTWARE, proxy=PROXY)
    page = browser.new_page(viewport={'width':args.width,'height':844}, service_workers='block',
                            color_scheme=args.theme, reduced_motion=args.motion,
                            device_scale_factor=args.dpr)
    page.set_default_timeout(120000)
    errors, resources = isolate(page, origin)
    page.goto(args.url,wait_until='domcontentloaded')
    page.wait_for_selector('nav [data-nav=home]')
    assert page.evaluate('VF_CONFIG.TESTER')
    page.evaluate("document.querySelector('.vf-karo-close')?.click()")
    if page.locator('html').get_attribute('data-quality') != 'high':
        page.goto(args.url.rstrip('/')+'/?quality=high',wait_until='domcontentloaded')
        page.wait_for_selector('.vt-today')
    print(browser.version,args.theme,args.motion,args.width,'SwiftShader DPR',args.dpr,flush=True)
    if args.case in ('all','home'):
        check('home',[bar,'.vt-today','.vt-today .vf-cta','.vf-theme'])
    if args.case in ('all','stats'):
        nav(page,'stats')
        check('stats',[bar,'.vs-stat-summary','.vs-chart-panel'])
    if args.case in ('all','browse'):
        nav(page,'browse')
        check('browse',[bar,'#flash-entry','.vf-segments','[data-detail]'])
        page.locator('[data-detail]').first.click()
        check('dialog',['[role=dialog]','[role=dialog] [aria-label=閉じる]'])
        page.keyboard.press('Escape')
        expect(page.locator('[role=dialog]')).to_have_count(0)
        page.locator('#flash-entry').click()
        page.locator('[data-fc-sec=all]').click()
        check('flashcard', ['#fc-card','#fc-next'])
        page.locator('#fc-exit').click()
        page.locator('#fc-back').click()
    if args.case in ('all','settings'):
        nav(page,'settings')
        expect(page.locator('#vf-glass-quality')).to_have_value('full')
        page.locator('[data-sec=appearance]').scroll_into_view_if_needed()
        check('settings',[bar,'[data-sec=appearance]','button[data-theme][aria-pressed=true]'])
        expect(page.get_by_role('switch',name='魔女文字')).to_be_visible(timeout=45000)
        choose_quality(page,'light')
        expect(page.locator('[data-glass-ready]')).to_have_count(0)
        choose_quality(page,'full')
        check('restored',[bar,'[data-sec=appearance]'])
    if args.case in ('all','study'):
        nav(page,'decks')
        check('decks',[bar,'.vf-segments','[data-group=all]'])
        page.locator('[data-group=all]').click()
        check('question',['.vf-sess-stage','.opt'])
        page.locator('.opt').first.click()
        page.locator('#feedback').scroll_into_view_if_needed()
        check('feedback',['#feedback > .vf-panel','[data-grade="3"]'])
        expect(page.locator('.opt.is-correct')).to_have_count(1)
        page.locator('[data-grade="3"]').click()
        expect(page.locator('#feedback [data-grade]')).to_have_count(0)
    check_bundle(resources)
    assert not errors,errors
    print('PASS no page errors or cross-origin requests',flush=True)
    browser.close()
