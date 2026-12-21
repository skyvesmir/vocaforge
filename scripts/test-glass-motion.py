"""Sample actual WAAPI geometry in an empty loopback profile, without external traffic."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


def verify(page, args):
    page.goto(args.url, wait_until='domcontentloaded')
    page.wait_for_selector('.vt-today .vf-cta')
    page.evaluate('''() => {
      window.findEl = s => document.querySelector(s);
      window.tapEl = s => findEl(s).click();
      window.box = s => {
        const node = findEl(s), r = node.getBoundingClientRect(), c = getComputedStyle(node);
        return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,
          opacity:+c.opacity,corner:parseFloat(c.borderTopLeftRadius)};
      };
      window.sample = (s, t) => {
        if (!findEl(s)) throw Error('Missing lens ' + s + ' reduce=' + matchMedia('(prefers-reduced-motion: reduce)').matches);
        const a = findEl(s).getAnimations().find(a => a.constructor.name === 'Animation');
        if (!a) throw Error('Missing animation on ' + s);
        a.pause();
        const ms = a.effect.getTiming().duration;
        a.currentTime = ms * t;
        return {...box(s), ms};
      };
      window.safeLens = s => {
        const node = findEl(s);
        return node.inert && node.ariaHidden === 'true' && !node.childNodes.length &&
          getComputedStyle(node).pointerEvents === 'none';
      };
      findEl('.vf-karo-close')?.click();
    }''')

    def snap(name):
        if args.screenshots:
            args.screenshots.mkdir(exist_ok=True, parents=True)
            page.screenshot(path=args.screenshots / f'{args.theme}-{name}.png')

    def passed(label, *values):
        print('PASS', label, *[round(v, 2) for v in values], flush=True)

    # Physical pointer at an unchanged hit target. A touch-only browser may
    # synthesize :active with a different delay, hence wait for the highlight.
    cta = page.locator('.vt-today .vf-cta')
    start = cta.bounding_box()
    page.mouse.move(start['x'] + start['width'] / 2, start['y'] + start['height'] / 2)
    page.mouse.down()
    page.wait_for_function("""() => +getComputedStyle(findEl('.vt-today .vf-cta'),'::after').opacity > .25""")
    assert cta.bounding_box() == start
    assert cta.evaluate("el=>getComputedStyle(el.querySelector('span')).transform!=='none'")
    snap('press')
    page.mouse.move(1, 1)
    page.mouse.up()
    passed('press deformation, specular response, stable hit target')

    # Seek into real animations and interrupt the moving selection twice.
    for selector in ['[data-nav=decks]', '.vf-tab[data-deck=phrases]',
                     '[data-nav=browse]', '[data-browse-tab=phrases]']:
        first, middle, rebound, last = page.evaluate('''s => {
          tapEl(s);
          if (!safeLens('.vf-glide')) throw Error('Interactive visual layer');
          return [0, .19, .5, .995].map(t => sample('.vf-glide',t));
        }''', selector)
        assert first['x'] < middle['x'] < last['x'] < rebound['x'], (selector, first, middle, rebound, last)
        assert middle['w'] > min(first['w'], last['w']) and middle['h'] < last['h']
        assert middle['opacity'] < first['opacity']
        passed(selector + ' center x', *[p['x'] for p in (first, middle, rebound, last)])
        page.evaluate("sample('.vf-glide',.19)")
        if selector.startswith('.vf-tab'):
            snap('stretch')
            x1, x2 = page.evaluate('''() => {
              const before = box('.vf-glide').x;
              tapEl('.vf-tab[data-deck=words]');
              return [before, sample('.vf-glide',0).x];
            }''')
            assert abs(x1 - x2) < .1
            passed('interrupted start x', x1, x2)

    page.evaluate("tapEl('#flash-entry'); tapEl('[data-fc-tab=words]')")
    assert page.evaluate("safeLens('.vf-glide') && findEl('[data-fc-tab=words]').ariaPressed==='true'")
    page.evaluate("tapEl('[data-fc-sec=all]')")
    ratio = page.evaluate("""() => {
      const style = getComputedStyle(findEl('#fc-next'));
      function luminance(color) {
        if (!color.startsWith('rgb(')) throw Error('Expected an opaque color: ' + color);
        const [r,g,b] = color.match(/[0-9]+/g).map(c => {
          const v = Number(c) / 255;
          return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
        });
        return .2126*r + .7152*g + .0722*b;
      }
      const ink = luminance(style.color), fill = luminance(style.backgroundColor);
      return (Math.max(ink,fill)+.05)/(Math.min(ink,fill)+.05);
    }""")
    assert ratio >= 4.5, ratio
    passed('flashcard Next CSS color contrast', ratio)
    snap('next')
    page.evaluate("tapEl('#fc-exit'); tapEl('[data-nav=settings]'); findEl('.vf-karo-close')?.click()")
    panel = 'details[data-sec=appearance]'
    page.locator(panel).scroll_into_view_if_needed()
    heights = page.evaluate('''async s => {
      const values = [box(s).h];
      for (const t of [.2, .1, .18, .22]) {
        tapEl(s + ' summary');
        await Promise.resolve(); // native open attribute observer
        const a = sample(s, 0);
        if (Math.abs(a.h-values.at(-1)) > 1) throw Error('Jump during reversal');
        const mid = sample(s, t);
        if (mid.corner <= 22) throw Error('No curvature change');
        if (!findEl(s).open && !findEl(s+' > div').inert) throw Error('Closing content interactive');
        values.push(mid.h);
      }
      return values;
    }''', panel)
    assert heights[0] > heights[1] < heights[2] > heights[3] < heights[4]
    passed('settings reversal height', *heights)
    snap('menu')
    page.evaluate("""() => {
        const fold = findEl('[data-vf-fold]').getAnimations().find(a => a.constructor.name === 'Animation');
        fold.play();
    }""")
    page.wait_for_selector('[data-vf-fold]', state='detached')
    assert page.evaluate("findEl('[data-sec=appearance]').open && !findEl('[data-sec=appearance] > div').inert")
    assert page.evaluate("tapEl('[data-theme=dark]'); safeLens('.vf-glide')")
    passed('flashcard and theme selections, no stuck inert state')
    page.evaluate("tapEl('[data-theme=auto]'); tapEl('[data-nav=browse]'); findEl('.vf-karo-close')?.click()")
    start, mid, end = page.evaluate('''() => {
      findEl('[data-detail]').focus();
      tapEl('[data-detail]');
      return [0,.22,.995].map(t=>sample('[role=dialog] > div',t));
    }''')
    assert mid['h'] > start['h'] and mid['h'] < end['h'] and abs(start['y'] - end['y']) > 1
    assert mid['corner'] < start['corner'] and mid['opacity'] > start['opacity']
    page.evaluate("sample('[role=dialog] > div',.26)")
    assert page.evaluate("findEl('#app').inert && document.activeElement===findEl('[role=dialog]')")
    snap('dialog')
    passed('modal height', start['h'], mid['h'], end['h'])
    assert page.evaluate("""() => {
      const before = box('[role=dialog] > div');
      tapEl('#vf-close');
      const after = sample('.vf-dismiss',0);
      return safeLens('.vf-dismiss') && Math.abs(before.y-after.y)<1 && Math.abs(before.h-after.h)<1 &&
        !findEl('[role=dialog]') && !findEl('#app').inert && document.activeElement===findEl('[data-detail]');
    }""")
    page.evaluate("tapEl('[data-detail]'); sample('[role=dialog] > div', .2)")
    page.keyboard.press('Escape')
    assert page.evaluate("!findEl('[role=dialog]') && !findEl('#app').inert")
    passed('interrupted dismissal, immediate focus return, reopen, Escape')

    page.evaluate("tapEl('[data-nav=settings]'); sample('.vf-glide', .2)")
    page.emulate_media(reduced_motion='reduce')
    page.wait_for_selector('.vf-glide,.vf-dismiss', state='detached')
    assert page.evaluate("""async () => {
      tapEl('[data-sec=appearance] summary');
      await Promise.resolve();
      if (findEl('[data-vf-fold]')) return false;
      tapEl('[data-nav=browse]'); tapEl('[data-detail]');
      return !findEl('.vf-glide') && !findEl('[role=dialog] > div').getAnimations().length;
    }""")
    page.keyboard.press('Escape')
    assert not page.locator('.vf-dismiss').count()
    passed('reduced motion live cancellation and suppression')
    page.emulate_media(reduced_motion='no-preference')
    # WebKit can deliver the media-query change after the emulation call returns.
    page.wait_for_function("matchMedia('(prefers-reduced-motion: no-preference)').matches")
    page.evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
    page.evaluate("tapEl('[data-nav=settings]'); findEl('[data-sec=appearance]').open=true")
    page.locator('#vf-glass-quality').click()
    page.get_by_role('option', name='軽量').click()
    assert page.evaluate("""async () => {
      tapEl('[data-sec=appearance] summary');
      await Promise.resolve();
      if (findEl('[data-vf-fold],.vf-optic')) return false;
      tapEl('[data-nav=browse]');
      if (sample('.vf-glide', .1).ms > 160) return false;
      tapEl('[data-detail]');
      const ms = sample('[role=dialog] > div', .2).ms;
      tapEl('#vf-close');
      return ms <= 140 && !findEl('.vf-dismiss');
    }""")
    page.evaluate("tapEl('[data-nav=home]'); tapEl('[data-nav=stats]'); tapEl('[data-nav=home]')")
    page.wait_for_selector('.vf-glide,.vf-dismiss,[data-vf-fold],[data-vf-glide]', state='detached')
    assert page.evaluate("findEl('[data-nav=home]').ariaCurrent==='page' && Store.getLogs().length===0")
    passed('light mode, rapid navigation cleanup, no learning writes')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--url', required=True)
    cli.add_argument('--theme', choices=['light', 'dark'], default='dark')
    cli.add_argument('--width', type=int, default=390)
    cli.add_argument('--screenshots', type=Path)
    cli.add_argument('--chromium', default='/usr/bin/chromium')
    cli.add_argument('--webkit', help='Path to a local WebKit MiniBrowser launcher')
    cli.add_argument('--browser', choices=['chromium', 'webkit'], default='chromium')
    args = cli.parse_args()
    origin = urlsplit(args.url)
    if origin.scheme != 'http' or origin.hostname != '127.0.0.1' or not origin.port or origin.username is not None:
        cli.error('Use an isolated loopback HTTP server with an explicit port')
    with sync_playwright() as pw:
        flags = dict(executable_path=args.chromium, args=['--no-sandbox', '--disable-webgl']) if args.browser == 'chromium' else dict(executable_path=args.webkit)
        with getattr(pw, args.browser).launch(**flags, proxy={'server':'http://127.0.0.1:9','bypass':'127.0.0.1'}) as browser:
            print(args.browser, browser.version, args.width, args.theme, flush=True)
            page = browser.new_page(viewport={'width':args.width,'height':844}, service_workers='block',
                                    color_scheme=args.theme, has_touch=True, is_mobile=True)
            # Set deterministic test capabilities independently of the CI host.
            page.add_init_script("""for(const [name,value] of [['hardwareConcurrency',4],['deviceMemory',4]])
              Object.defineProperty(navigator,name,{value});""")
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.route('**/*', lambda r: r.continue_() if urlsplit(r.request.url)[:2] == origin[:2] else
                       (errors.append('blocked external request'),r.abort()))
            page.route_web_socket('**/*', lambda s:s.close())
            verify(page, args)
            assert not errors, errors


if __name__ == '__main__':
    main()
