"""Measure the kit's springs, lenses and dialog transitions in a fresh loopback profile."""
import argparse
import base64
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from glass_test import PROXY, SOFTWARE, check_bundle, choose_quality, close_hint, deck, isolate, local_origin, nav


def snap(page, args, name):
    if args.screenshots:
        args.screenshots.mkdir(exist_ok=True, parents=True)
        page.screenshot(path=args.screenshots / f'{args.theme}-{name}.png')


def passed(label, *values):
    print('PASS', label, *[round(v, 2) for v in values], flush=True)


def verify_optics(page, args):
    # The upstream button and travelling lens use the WebGL engine's frame driver.
    # The no-WebGL branch intentionally places the flat highlight immediately.
    page.add_init_script("localStorage.setItem('vf-astra:tester:vf-glass-quality', 'full')")
    page.goto(args.url, wait_until='domcontentloaded')
    button = page.locator('.vt-today .vf-cta')
    expect(button).to_be_visible(timeout=60000)
    close_hint(page)
    button.scroll_into_view_if_needed()
    print('Optical viewport', page.evaluate('''() => [
      document.documentElement.dataset.quality, innerWidth, innerHeight, devicePixelRatio,
      document.querySelector('.vt-today .vf-cta').getBoundingClientRect().top,
      document.querySelectorAll('[data-glass-ready]').length]'''), flush=True)
    page.wait_for_selector('.vt-today[data-glass-ready] .vf-cta[data-glass-ready]')
    assert page.evaluate("innerWidth === document.documentElement.clientWidth && document.documentElement.scrollWidth <= innerWidth")
    page.evaluate("""() => {
      window.cta = document.querySelector('.vt-today .vf-cta');
      window.card = cta.closest('.vt-today');
      window.pixels = el => {
        const c = el.querySelector(':scope > canvas');
        if (!c || !c.width || !c.height || c.ariaHidden !== 'true' ||
            getComputedStyle(c).pointerEvents !== 'none') throw Error('Unsafe or missing lens');
        return c.getContext('2d').getImageData(0,0,c.width,c.height).data
          .reduce((sum, n, i) => (sum + n * (i+1)) >>> 0, 0);
      };
      window.resting = pixels(cta);
    }""")
    box = button.bounding_box()
    layout = button.evaluate('el => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]')
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.wait_for_function("cta.style.scale && card.style.scale && resting && pixels(cta) !== resting")
    assert button.evaluate('el => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]') == layout
    snap(page, args, 'press')
    page.mouse.move(x, y - box['height'] - 35)
    page.wait_for_function('y => cta.style.translate && cta.getBoundingClientRect().top < y - 1', arg=box['y'])
    snap(page, args, 'pull')
    page.mouse.up()
    page.wait_for_function("!cta.style.translate && !cta.style.scale && !card.style.scale")
    assert page.evaluate("cta.isConnected && VF.STATE.route === 'home'")
    passed('press, optical pixel change, panel response, pull and release at unchanged layout')

    bar = page.get_by_role('tablist', name='画面')
    pill = bar.locator('[data-glass-highlight]')
    expect(bar).to_have_attribute('data-glass-ready', '', timeout=30000)
    original = bar.element_handle()
    start = pill.bounding_box()
    x, y = start['x'] + start['width'] / 2, start['y'] + start['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + start['width'] * 1.6, y)
    page.wait_for_function("""([el,x]) => el.closest('[data-glass-moving]') &&
      el.getBoundingClientRect().left > x + 10 && +getComputedStyle(el).opacity < 1""",
                           arg=[pill.element_handle(), start['x']])
    middle = pill.bounding_box()
    assert middle['width'] != start['width'] or middle['height'] != start['height']
    lens = bar.locator(':scope > canvas').last
    assert lens.evaluate("""el => el.ariaHidden === 'true' && getComputedStyle(el).pointerEvents === 'none'
        && el.width > 0 && el.height > 0 && +getComputedStyle(el).opacity > 0""")
    snap(page, args, 'stretch')
    page.mouse.move(x, y)
    page.wait_for_function('([el,mid]) => el.getBoundingClientRect().left < mid - 5',
                           arg=[pill.element_handle(), middle['x']])
    page.mouse.up()
    page.wait_for_function("el => !el.hasAttribute('data-glass-moving') && !el.style.scale", arg=original)
    expect(page.get_by_role('tab', name='ホーム')).to_have_attribute('aria-selected', 'true')
    nav(page, 'decks')
    assert original.evaluate('el => el.isConnected'), 'Navigation unmounted during selection'
    expect(deck(page, '英単語')).to_be_checked()
    passed('tab drag, reversal, spring cleanup, retained tab bar', start['x'], middle['x'])


def verify_contrast(page):
    # A translucent surface has no single opaque CSS background color. Sample its
    # composite directly beside the label at three heights in a real screenshot.
    button = page.locator('#fc-next')
    data = base64.b64encode(button.screenshot()).decode('ascii')
    ratio = button.evaluate("""async (el,png) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = document.createElement('canvas');
      const w = canvas.width = image.width, h = canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image,0,0);
      const lum = (x,y) => {
        const [r,g,b] = ctx.getImageData(x,y,1,1).data.slice(0,3);
        const linear = v => v <= 0.04045 ? v/12.92 : ((v+.055)/1.055)**2.4;
        return .2126*linear(r/255)+.7152*linear(g/255)+.0722*linear(b/255);
      };
      const fills = [.4,.5,.6].map(f=>lum(w*.15,h*f));
      ctx.fillStyle = getComputedStyle(el).color;
      ctx.fillRect(0,0,1,1);
      const ink = lum(0,0);
      return Math.min(...fills.map(fill=>(Math.max(ink,fill)+.05)/(Math.min(ink,fill)+.05)));
    }""", data)
    assert ratio >= 4.5, ratio
    passed('flashcard Next contrast', ratio)


def verify_accordion(page):
    heights = page.evaluate("""async () => {
      const tile = document.querySelector('[data-sec=appearance]');
      const panel = tile.querySelector('[data-glass-accordion-panel]');
      const trigger = tile.querySelector('[data-slot=accordion-trigger]');
      const heights = [panel.offsetHeight];
      const frame = () => new Promise(resolve=>requestAnimationFrame(resolve));
      for (const opening of [false,true,false,true]) {
        const before = panel.offsetHeight;
        trigger.click();
        await frame();
        if ((panel.inert || panel.hidden) === opening || (trigger.ariaExpanded === 'true') !== opening)
          throw Error('Accordion state is out of sync');
        // The physical spring retains velocity. Reverse it before it reaches rest.
        for (let i=0; i<90; i++) {
          if (opening ? panel.offsetHeight > heights[0]*.72 : panel.offsetHeight < heights[0]*.42) break;
          await frame();
        }
        if (panel.offsetHeight === before) throw Error('Stationary panel');
        heights.push(panel.offsetHeight);
      }
      return heights;
    }""")
    assert heights[0] > heights[1] < heights[2] > heights[3] < heights[4], heights
    assert any(0 < value < heights[0] for value in heights[1:]), heights
    page.wait_for_function("""() => {
      const panel=document.querySelector('[data-sec=appearance] [data-glass-accordion-panel]');
      return !panel.inert && !panel.style.height;
    }""")
    passed('settings spring reversals and inert state', *heights)


def verify_dialog(page, args):
    entry = page.locator('[data-detail]').first
    entry.focus()
    frames = entry.evaluate("""async el => {
      el.click();
      const pane = document.querySelector('[role=dialog]');
      for (let i=0; i<20 && !pane.getAnimations().length; i++)
        await new Promise(resolve => requestAnimationFrame(resolve));
      const animations = pane.getAnimations();
      if (!['opacity','scale'].every(prop => animations.some(a=>a.transitionProperty===prop)))
        throw Error('Missing dialog fade or scale transition');
      for (const a of animations) a.pause();
      const sample = ms => {
        for (const a of animations) a.currentTime = ms;
        return [pane.getBoundingClientRect().height, +getComputedStyle(pane).opacity];
      };
      return [0,80,240,595,110].map(sample);
    }""")
    start, mid, overshoot, end, interrupted = frames
    assert start[0] < mid[0] < end[0] < overshoot[0], frames
    assert start[1] < mid[1] < end[1] and interrupted[1] < end[1], frames
    pane = page.get_by_role('dialog')
    expect(pane).to_be_focused()
    expect(page.locator('#app')).to_have_js_property('inert', True)
    snap(page, args, 'dialog')
    page.locator('#vf-close').evaluate('el => el.click()')
    expect(pane).to_have_count(0)
    expect(entry).to_be_focused()
    entry.press('Enter')
    expect(pane).to_be_focused()
    page.keyboard.press('Escape')
    expect(pane).to_have_count(0)
    expect(page.locator('#app')).to_have_js_property('inert', False)
    expect(entry).to_be_focused()
    passed('modal spring, interrupted dismissal, reopen and Escape', *[x[0] for x in frames])


def verify_lite(page, args):
    page.goto(args.url, wait_until='domcontentloaded')
    expect(page.get_by_role('navigation')).to_be_visible(timeout=15000)
    expect(page.locator('html')).to_have_attribute('data-quality', 'lite')
    close_hint(page)
    for route in ('decks', 'browse'):
        nav(page, route)
        words, phrases = deck(page, '英単語'), deck(page, '英熟語')
        expect(words).to_be_checked()
        phrases.click()
        expect(phrases).to_be_checked()
        expect(phrases.locator('[data-glass-highlight]')).to_have_attribute('aria-hidden', 'true')
        if route == 'decks':
            phrases.press('ArrowLeft')
            expect(words).to_be_checked()
            expect(words).to_be_focused()
    page.locator('#flash-entry').click()
    deck(page, '英単語').click()
    expect(deck(page, '英単語')).to_be_checked()
    page.locator('[data-fc-sec=all]').click()
    close_hint(page)
    verify_contrast(page)
    snap(page, args, 'next')
    page.locator('#fc-exit').click()
    page.locator('#fc-back').click()
    nav(page, 'settings')
    verify_accordion(page)
    snap(page, args, 'menu')
    page.locator('button[data-theme=dark]').click()
    expect(page.locator('button[data-theme=dark]')).to_have_attribute('aria-pressed', 'true')
    page.locator('button[data-theme=auto]').click()
    nav(page, 'browse')
    verify_dialog(page, args)

    nav(page, 'settings')
    page.emulate_media(reduced_motion='reduce')
    page.wait_for_function("matchMedia('(prefers-reduced-motion: reduce)').matches")
    assert page.evaluate("""async () => {
      const tile = document.querySelector('[data-sec=appearance]');
      const panel = tile.querySelector('[data-glass-accordion-panel]');
      const trigger = tile.querySelector('[data-slot=accordion-trigger]');
      for (const open of [false,true]) {
        trigger.click();
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if ((panel.inert || panel.hidden) === open || (panel.offsetHeight > 0) !== open) return false;
      }
      return true;
    }""")
    nav(page, 'browse')
    assert page.locator('[data-detail]').first.evaluate("""async entry => {
      entry.click();
      const pane = document.querySelector('[role=dialog]');
      for (let i=0; i<4; i++) {
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if (pane.getAnimations().some(a=>a.transitionProperty==='scale') ||
          pane.getBoundingClientRect().height < pane.offsetHeight - 1) return false;
      }
      return !document.querySelector('[data-glass-moving]');
    }""")
    page.keyboard.press('Escape')
    expect(page.get_by_role('dialog')).to_have_count(0)
    passed('reduced motion suppresses accordion, lens and dialog movement')
    page.emulate_media(reduced_motion='no-preference')
    nav(page, 'settings')
    choose_quality(page, 'light')
    page.evaluate("""() => {
      for (const route of ['home','stats','home'])
        document.querySelector('nav [data-nav='+route+']').closest('[role=tab]').click();
    }""")
    expect(page.get_by_role('tab', name='ホーム')).to_have_attribute('aria-selected', 'true')
    expect(page.locator('[data-glass-moving],[data-glass-ready],[role=dialog]')).to_have_count(0)
    assert page.evaluate("VF.STATE.route==='home' && Store.getLogs().length===0")
    passed('lite mode, rapid navigation cleanup, no learning writes')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--url', required=True)
    cli.add_argument('--theme', choices=['light', 'dark'], default='dark')
    cli.add_argument('--width', type=int, default=390)
    cli.add_argument('--screenshots', type=Path)
    cli.add_argument('--chromium', default='/usr/bin/chromium')
    cli.add_argument('--webkit', help='Path to a local WebKit MiniBrowser launcher')
    cli.add_argument('--browser', choices=['chromium', 'webkit'], default='chromium')
    cli.add_argument('--case', choices=['all', 'lite', 'high'], default='all')
    cli.add_argument('--dpr', type=float, default=.25, help='SwiftShader device pixel ratio')
    args = cli.parse_args()
    origin = local_origin(cli, args.url)
    if args.browser == 'webkit' and args.case == 'high':
        cli.error('The SwiftShader motion test requires Chromium')
    with sync_playwright() as pw:
        checks = []
        if args.case != 'high':
            checks.append(verify_lite)
        if args.browser == 'chromium' and args.case != 'lite':
            checks.append(verify_optics)
        for check in checks:
            high = check == verify_optics
            flags = dict(executable_path=args.webkit)
            if args.browser == 'chromium':
                flags = dict(executable_path=args.chromium, args=SOFTWARE if high else ['--no-sandbox', '--disable-webgl'])
            with getattr(pw, args.browser).launch(**flags, proxy=PROXY) as browser:
                print(args.browser, browser.version, args.width, args.theme, check.__name__, flush=True)
                page = browser.new_page(viewport={'width': args.width, 'height': 844}, service_workers='block',
                                        color_scheme=args.theme, has_touch=True, is_mobile=True,
                                        device_scale_factor=args.dpr if high else 1)
                page.set_default_timeout(90000 if high else 15000)
                errors, resources = isolate(page, origin)
                if args.browser == 'webkit':
                    page.add_init_script("localStorage.setItem('vf-astra:tester:vf-glass-quality', 'light')")
                check(page, args)
                check_bundle(resources)
                assert not errors, errors


if __name__ == '__main__':
    main()
