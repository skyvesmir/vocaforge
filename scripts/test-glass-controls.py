"""Isolated tester regression for custom fields, selection and transient surfaces."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', required=True)
parser.add_argument('--chromium', default='/usr/bin/chromium')
parser.add_argument('--screenshots', type=Path)
args = parser.parse_args()
base = urlsplit(args.url)
if base.scheme != 'http' or base.hostname != '127.0.0.1' or not base.port or base.username:
    parser.error('Use a local tester build with an explicit port')


def check(browser, theme, width):
    errors = []
    phone = width < 600
    page = browser.new_page(viewport={'width': width, 'height': 820}, has_touch=phone,
                            is_mobile=phone, color_scheme=theme, service_workers='block')
    page.set_default_timeout(10000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: (errors.append(d.type), d.dismiss()))
    page.route('**/*', lambda r: r.continue_() if urlsplit(r.request.url)[:2] == base[:2] else r.abort())
    page.add_init_script("""for (const k of ['hardwareConcurrency','deviceMemory'])
        Object.defineProperty(navigator,k,{value:4});""")
    page.goto(args.url, wait_until='domcontentloaded')
    page.wait_for_selector('nav.fixed')
    assert page.evaluate('VF_CONFIG.TESTER')

    def shot(name):
        if args.screenshots:
            args.screenshots.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=args.screenshots / f'{theme}-{name}.png')

    def nav(route):
        page.locator(f'nav [data-nav={route}]').click()
        for hint in page.locator('.vf-karo-close:visible').all():
            hint.click()

    nav('settings')
    expect(page.locator('select,[title]')).to_have_count(0)
    quality = page.get_by_role('combobox', name='ガラス効果')
    box = page.get_by_role('listbox')
    expect(quality).to_have_js_property('value', 'auto')
    quality.evaluate("""el => {
        window.commits = [];
        el.addEventListener('change', () => commits.push(el.value));
        el.scrollIntoView({block:'center', behavior:'instant'});
    }""")
    # Seek the opening, closing, and reopened lens within a single task.
    heights = quality.evaluate("""el => {
      el.click();
      const list = el.nextElementSibling, a = list.getAnimations()[0];
      const height = () => list.getBoundingClientRect().height;
      a.pause(); a.currentTime = 0;
      const start = height();
      a.currentTime = 46;
      const mid = height();
      el.click();
      const close = height();
      el.click();
      const reopened = height();
      a.finish();
      return [start,mid,close,reopened,height()];
    }""")
    assert heights[0] < heights[1] < heights[4] and max(heights[1:4])-min(heights[1:4]) < 1, heights
    expect(quality).to_be_focused()
    expect(box).to_be_visible()
    expect(box.get_by_role('option', selected=True)).to_have_text('自動')
    quality.press('End')
    expect(quality).to_have_attribute('aria-activedescendant', 'vf-glass-quality-light')
    quality.press('Escape')
    expect(box).to_have_count(0)
    assert page.evaluate('commits.length') == 0
    quality.press('ArrowDown')
    quality.press('End')
    quality.press('Enter')
    expect(quality).to_be_focused()
    expect(quality).to_have_text('軽量')
    assert page.evaluate("commits.join() === 'light' && __vfPrefs.getItem('vf-glass-quality') === 'light'")
    page.emulate_media(reduced_motion='reduce')
    page.get_by_text('魔女文字', exact=True).click()
    rune = page.get_by_role('combobox', name='魔女文字の種類')
    rune.tap() if phone else rune.click()
    expect(box).to_be_visible()
    rect = box.bounding_box()
    assert rect['x'] >= 0 and rect['x'] + rect['width'] <= width and rect['y'] + rect['height'] <= 820
    assert box.evaluate('el=>!el.getAnimations().length')
    shot('runes')
    option = box.get_by_role('option', name='ラテン文字', exact=True)
    option.tap() if phone else option.click()
    assert page.evaluate("__runesState().variant === 'latin'")
    rune.press('Space')
    rune.press('Tab')
    expect(box).to_have_count(0)
    expect(rune).not_to_be_focused()
    quality.click()
    page.locator('h1').first.click()
    expect(quality).to_have_attribute('aria-expanded','false')
    quality.click()
    nav('browse')
    expect(box).to_have_count(0)
    row = page.locator('[data-detail]').first
    row.focus()
    row.click(button='right')
    menu = page.get_by_role('dialog', name='操作')
    expect(menu.get_by_text('語彙の詳細')).to_be_focused()
    shot('context')
    page.keyboard.press('Escape')
    expect(row).to_be_focused()
    nav('settings')
    expect(quality).to_have_text('軽量')
    reset = page.locator('#reset-btn')
    reset.click()
    expect(page.locator('[data-dialog=cancel]')).to_be_focused()
    shot('decision')
    page.keyboard.press('Escape')
    expect(reset).to_be_focused()
    assert page.evaluate('Store.getLogs().length === 0')
    if phone:
        page.evaluate("""() => { __VFApp.dialog('確認する内容。'.repeat(22), {action:'決定'}); }""")
        page.set_viewport_size({'width':320, 'height':260})
        cancel = page.locator('[data-dialog=cancel]')
        expect(cancel).to_be_focused()
        expect(cancel).to_be_in_viewport(ratio=1)
        shot('landscape')
        page.keyboard.press('Shift+Tab')
        expect(page.locator('.vf-dialog-panel p')).to_be_focused()
        page.keyboard.press('Escape')
        page.set_viewport_size({'width':width, 'height':820})
    nav('stats')
    page.evaluate("""() => {
        const read = Store.getDailyHistory;
        Store.getDailyHistory = () => ({[new Date().toLocaleDateString('sv-SE')]:{new:3,review:4,studyMs:60000}});
        VF.go('stats', {});
        Store.getDailyHistory = read;
    }""")
    plot = page.locator('.vs-plot').first
    plot.focus()
    tip = page.locator('.vf-tip')
    expect(tip).to_contain_text('7件')
    plot.press('ArrowLeft')
    expect(tip).to_contain_text('0件')
    plot.press('End')
    shot('chart')
    plot.press('Escape')
    expect(tip).to_have_count(0)
    settled = page.evaluate("""async () => {
      const a = __VFApp.dialog('one',{action:'決定'});
      const b = __VFApp.dialog('two',{action:'決定'});
      VFVault.stop('テスト停止');
      return Promise.all([a,b]);
    }""")
    assert settled == [False, False]
    page.keyboard.press('Tab')
    expect(page.get_by_role('button',name='再読み込み')).to_be_focused()
    assert not errors, errors
    print('PASS', theme, width, 'combobox reversal heights', [round(v) for v in heights],
          'single commit, touch, reduced motion, focus, context, reset cancel, chart', flush=True)
    page.close()


with sync_playwright() as api:
    with api.chromium.launch(executable_path=args.chromium, args=['--no-sandbox','--disable-webgl']) as browser:
        check(browser, 'dark', 320)
        check(browser, 'light', 1140)
