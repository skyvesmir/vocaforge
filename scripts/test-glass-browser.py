"""Exercise the upstream switches in the local tester with no external network."""
import argparse
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from glass_test import PROXY, SOFTWARE, check_bundle, choose_quality, isolate, local_origin, nav, open_settings

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', default='http://127.0.0.1:3191/')
parser.add_argument('--chromium', default='/usr/bin/chromium')
parser.add_argument('--screenshots', type=Path)
parser.add_argument('--dpr', type=float, default=0.25, help='SwiftShader device pixel ratio')
modes = ('light', 'dark', 'reduced', 'forced-colors', 'no-webgl')
parser.add_argument('--case', action='append', choices=modes, help='Run the selected case (repeatable)')
args = parser.parse_args()
origin = local_origin(parser, args.url)

runes = '魔女文字'
hints = '案内役のヒント'
edge = '左右の端のキーを大きくする'
hit = 'キーの間もタップ判定に含める'


def activate(page, name, fallback):
    label = page.get_by_text(name, exact=True)
    label.evaluate("el => el.closest('label').scrollIntoView({block: 'center', behavior: 'instant'})")
    button = page.get_by_role('switch', name=name)
    expect(button).to_be_visible()
    # The kit links both the title and description through its HTML label.
    assert button.evaluate("""el => {
        const [label] = el.labels;
        return label.control === el && label.children.length === 2 &&
          [...label.children].every(child => child.textContent.trim().length > 0);
    }"""), name
    expect(button).to_have_accessible_name(re.compile('^' + re.escape(name) + r'\s+\S+'))
    box = button.bounding_box()
    assert abs(box['width'] / box['height'] - 137 / 60) < .01, box
    canvas = button.locator('canvas')
    expect(canvas).to_have_attribute('aria-hidden', 'true')
    expect(canvas).to_have_css('pointer-events', 'none')
    if fallback:
        expect(canvas).to_be_hidden()
        knob = button.locator('span[aria-hidden] > span').last
        expect(knob).to_be_visible()
        size = knob.bounding_box()
        assert abs(size['width'] / size['height'] - 81 / 51) < .01, size
    else:
        expect(canvas).to_be_visible()
        page.wait_for_function("""c => c.width && c.height && c.getContext('2d')
          .getImageData(Math.floor(c.width/2), Math.floor(c.height/3), 1, 1).data[3] > 0""",
                               arg=canvas.element_handle())
    return button


def toggle(button, method):
    before = button.is_checked()
    if method == 'keyboard':
        button.press('Space')
        expect(button).to_be_focused()
        assert button.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
    else:
        button.click()
    expect(button).to_be_checked(checked=not before)
    return not before


def verify(browser, mode, *, fallback=False, **context_options):
    with browser.new_context(viewport={'width': 1080, 'height': 900}, service_workers='block',
                             device_scale_factor=1 if fallback else args.dpr, **context_options) as ctx:
        page = ctx.new_page()
        page.set_default_timeout(60000)
        errors, resources = isolate(page, origin)
        # Install before startup. Count distinct contexts, excluding Auto's disposable capability probe.
        page.add_init_script("""(() => {
            window.vfContexts = new Set();
            const original = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (type, ...options) {
                const result = original.call(this, type, ...options);
                if (type === 'webgl2' && result && !options[0]?.failIfMajorPerformanceCaveat)
                    window.vfContexts.add(result);
                return result;
            };
        })()""")
        if mode == 'forced-colors':
            page.add_init_script("localStorage.setItem('vf-astra:tester:vf-glass-quality', 'full')")
        page.goto(args.url, wait_until='domcontentloaded')
        expect(page.get_by_role('navigation')).to_be_visible(timeout=30000)
        expect(page.locator('html')).to_have_attribute('data-quality', 'lite')
        nav(page, 'settings')
        panel = open_settings(page, 'appearance')
        if mode in {'light', 'dark'}:
            panel.locator(f'button[data-theme={mode}]').click()
            expect(page.locator('html')).to_have_class(re.compile(rf'\b{mode}\b'))
            expect(panel.locator(f'button[data-theme={mode}]')).to_have_attribute('aria-pressed', 'true')
        if not fallback:
            # Auto correctly avoids starting the shader on a software GPU.
            assert page.evaluate('window.vfContexts.size') == 0
            choose_quality(page, 'full')
            expect(page.locator('html')).to_have_attribute('data-quality', 'high')
        button = activate(page, runes, fallback)
        if mode == 'forced-colors':
            expect(button).to_have_css('outline-style', 'solid')
            assert button.evaluate("el => parseFloat(getComputedStyle(el).outlineWidth) >= 2")
        initial = button.is_checked()
        original = button.element_handle()
        for _ in range(7 if mode == 'reduced' else 1):
            checked = toggle(button, 'keyboard')
            assert original.evaluate('el => el === document.activeElement && el.isConnected')
            expect(page.locator('[data-runes-options]')).to_have_js_property('hidden', not checked)
        if mode == 'forced-colors':
            expect(button).to_have_css('outline-style', 'double')
        if args.screenshots:
            args.screenshots.mkdir(parents=True, exist_ok=True)
            panel.screenshot(path=args.screenshots / f'{mode}.png')
        page.get_by_text(runes, exact=True).click()
        expect(button).to_be_checked(checked=initial)
        assert page.evaluate('window.__runesState().on') == initial
        guide = toggle(activate(page, hints, fallback), 'pointer')
        assert page.evaluate('window.VFKaro.enabled()') == guide
        expect(page.locator('[data-settings-guide] [data-karo]')).to_have_count(int(guide))
        if mode == 'light':
            keyboard = open_settings(page, 'keyboard')
            for name, key in [(edge, 'edge'), (hit, 'hit')]:
                checked = toggle(activate(page, name, fallback), 'pointer')
                assert page.evaluate('(key) => window.__kbPrefs()[key]', key) == checked
            keyboard.locator('[data-slot=accordion-trigger]').click()
            expect(keyboard.get_by_role('switch')).to_have_count(0)
            expect(keyboard.locator('[role=switch] canvas:visible')).to_have_count(0)
        if mode == 'reduced':
            assert page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
            expect(button).to_have_css('transition-duration', '0s')
        if fallback:
            expect(page.locator('[data-glass-ready]')).to_have_count(0)
            if mode == 'forced-colors':
                assert page.evaluate("matchMedia('(forced-colors: active)').matches")
        else:
            expect(panel).to_have_attribute('data-glass-ready', '', timeout=30000)
        # One shared layer engine and one shared controls runtime, independent of switch count.
        contexts = page.evaluate('window.vfContexts.size')
        assert contexts == (0 if fallback else 2), contexts
        check_bundle(resources)
        assert not errors, errors
        print('PASS', mode, 'WebGL contexts', contexts, 'DPR', page.evaluate('devicePixelRatio'), flush=True)


cases = {
    'light': {'color_scheme': 'light'},
    'dark': {'color_scheme': 'dark'},
    'reduced': {'reduced_motion': 'reduce'},
    'forced-colors': {'fallback': True, 'forced_colors': 'active'},
    'no-webgl': {'fallback': True},
}
with sync_playwright() as api:
    for mode in args.case or modes:
        flags = ['--no-sandbox', '--disable-webgl'] if mode == 'no-webgl' else SOFTWARE
        with api.chromium.launch(executable_path=args.chromium, args=flags, proxy=PROXY) as browser:
            print('Chromium', browser.version, mode, flush=True)
            verify(browser, mode, **cases[mode])
