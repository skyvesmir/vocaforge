"""Exercise the real local tester build with Chromium and no external network."""
import argparse
import re
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url', default='http://127.0.0.1:3191/')
parser.add_argument('--chromium', default='/usr/bin/chromium')
parser.add_argument('--screenshots', type=Path)
modes = ('light', 'dark', 'reduced', 'forced-colors', 'no-webgl')
parser.add_argument('--case', action='append', choices=modes, help='Run the selected case (repeatable)')
args = parser.parse_args()
origin = urlsplit(args.url)
if origin.scheme != 'http' or origin.hostname not in {'127.0.0.1', 'localhost', '::1'}:
    parser.error('--url must be a local HTTP origin')

runes = '魔女文字'
hints = '案内役のヒント'
edge = '左右の端のキーを大きくする'
hit = 'キーの間もタップ判定に含める'
native = '[data-runes-toggle], [data-karo-toggle], [data-kb-toggle]'


def screenshot(page, name):
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
        page.locator('details[data-sec=appearance]').screenshot(path=args.screenshots / f'{name}.png')


def appearance(page):
    panel = page.locator('details[data-sec=appearance]')
    expect(panel).to_have_js_property('open', True)
    panel.scroll_into_view_if_needed()
    return panel


def activate(page, name):
    label = page.get_by_text(name, exact=True)
    label.evaluate("el => el.closest('label').scrollIntoView({block: 'center', behavior: 'instant'})")
    button = page.get_by_role('switch', name=name, exact=True)
    expect(button).to_be_visible(timeout=15000)
    assert button.evaluate("""button => {
        const canvas = button.querySelector('canvas');
        return canvas.getContext('2d').getImageData(
            Math.floor(canvas.width / 2), Math.floor(canvas.height / 3), 1, 1
        ).data[3] > 0;
    }"""), name
    expect(button).to_have_attribute('aria-describedby', rdesc)
    return button


def assert_toggled(button, before):
    expect(button).to_have_attribute('aria-checked', 'false' if before == 'true' else 'true')


def verify(browser, mode, *, fallback=False, **context_options):
    with browser.new_context(viewport={'width': 1080, 'height': 900}, **context_options) as ctx:
        resources, errors, blocked = set(), [], []
        def restrict(route):
            dest = urlsplit(route.request.url)
            if (dest.scheme, dest.netloc) == (origin.scheme, origin.netloc):
                route.continue_()
            else:
                blocked.append(dest.netloc)
                route.abort()

        ctx.route('**/*', restrict)
        page = ctx.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('response', lambda response: resources.add(urlsplit(response.url).path) if response.ok else None)
        page.goto(args.url, wait_until='domcontentloaded')
        nav = page.locator('[data-nav="settings"]')
        expect(nav).to_be_visible(timeout=15000)
        assert '/static/glass.js' in resources
        # The only eager dependency is the 544-byte esbuild helper imported by glass.js.
        assert {item for item in resources if '/glass-chunks/' in item} == {
            '/static/glass-chunks/chunk-KPIWJMDQ.js'
        }, resources
        page.evaluate("""() => {
            window.vfGlassWebGLContexts = 0;
            const original = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (type, ...options) {
                const result = original.call(this, type, ...options);
                if (type === 'webgl2' && result) window.vfGlassWebGLContexts++;
                return result;
            };
        }""")
        nav.click()
        panel = appearance(page)
        if mode in {'light', 'dark'}:
            panel.locator(f'button[data-theme={mode}]').click()
            panel = appearance(page)
            expect(page.locator('html')).to_have_class(re.compile(rf'\b{mode}\b'))
        if fallback:
            input_element = page.locator('[data-runes-toggle]')
            expect(input_element).to_be_visible()
            before = input_element.is_checked()
            input_element.focus()
            page.keyboard.press('Space')
            assert input_element.is_checked() != before
            page.get_by_text(runes, exact=True).click()
            assert input_element.is_checked() == before
            expect(page.get_by_role('switch', name=runes, exact=True)).to_have_count(0)
            assert page.evaluate('window.vfGlassWebGLContexts') == 0
            if mode == 'no-webgl':
                page.wait_for_function("""() => performance.getEntriesByType('resource')
                    .some(entry => entry.name.includes('/glass-chunks/runtime-'))""")
            if mode == 'forced-colors':
                assert input_element.evaluate('(input) => getComputedStyle(input).appearance') == 'none'
                assert all('/runtime-' not in item for item in resources), resources
        else:
            button = activate(page, runes)
            assert page.evaluate('window.vfGlassWebGLContexts') == 1
            before = button.get_attribute('aria-checked')
            button.focus()
            page.keyboard.press('Space')
            assert_toggled(button, before)
            expect(button).to_be_focused()
            assert button.evaluate("(el) => getComputedStyle(el).outlineStyle !== 'none'")
            expect(page.locator('[data-runes-options]')).to_have_js_property('hidden', before == 'true')
            if mode == 'reduced':
                original = button.element_handle()
                for _ in range(6):
                    prior = button.get_attribute('aria-checked')
                    page.keyboard.press('Space')
                    assert_toggled(button, prior)
                    expect(button).to_be_focused()
                    assert original.evaluate('el => el === document.activeElement && el.isConnected')
                    expect(page.locator('[data-runes-options]')).to_have_js_property('hidden', prior == 'true')
            screenshot(page, mode)
            page.get_by_text(runes, exact=True).click()
            expect(button).to_have_attribute('aria-checked', before)
            assert page.evaluate('window.__runesState().on') == (before == 'true')
            button = activate(page, hints)
            before = button.get_attribute('aria-checked')
            button.click()
            assert_toggled(button, before)
            assert page.evaluate('window.VFKaro.enabled()') == (before != 'true')
            expect(page.locator('[data-settings-guide] [data-karo]')).to_have_count(int(before != 'true'))
            if mode == 'light':
                keyboard = page.locator('details[data-sec=keyboard]')
                keyboard.locator('summary').click()
                for name, key in [(edge, 'edge'), (hit, 'hit')]:
                    button = activate(page, name)
                    before = button.get_attribute('aria-checked')
                    button.click()
                    assert_toggled(button, before)
                    assert page.evaluate('(key) => window.__kbPrefs()[key]', key) == (before != 'true')
                keyboard.locator('summary').click()
                expect(keyboard.locator('.vf-glass-mount')).to_have_count(0)
            if mode == 'reduced':
                assert page.evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")
                assert page.locator(native).first.evaluate(
                    '(input) => getComputedStyle(input).transitionDuration'
                ) == '0s'
            assert any('/runtime-' in item for item in resources), resources
        if fallback:
            screenshot(page, mode)
        assert not errors, errors
        assert not blocked, blocked
        print('PASS', mode, sorted(item for item in resources if '/glass' in item), flush=True)


rdesc = re.compile(r'^vf-glass-description-\d+$')
# Keep SwiftShader for the WebGL canvases, use the CPU compositor for the page.
software = ['--no-sandbox', '--disable-gpu-compositing', '--disable-gpu-rasterization', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
cases = {
    'light': {'color_scheme': 'light'},
    'dark': {'color_scheme': 'dark'},
    'reduced': {'reduced_motion': 'reduce'},
    'forced-colors': {'fallback': True, 'forced_colors': 'active'},
    'no-webgl': {'fallback': True},
}
with sync_playwright() as api:
    for mode in args.case or modes:
        flags = ['--no-sandbox', '--disable-webgl'] if mode == 'no-webgl' else software
        browser = api.chromium.launch(executable_path=args.chromium, args=flags)
        print('Chromium', browser.version, mode, flush=True)
        verify(browser, mode, **cases[mode])
        browser.close()
