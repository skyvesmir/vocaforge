"""Exercise VocaForge's mobile navigation and study controls without WebGL."""
import argparse
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from glass_test import PROXY, check_bundle, close_hint, deck, isolate, local_origin, nav, open_settings


def check_layout(page, name, *controls):
    viewport, document_width, body_width = page.evaluate(
        '() => [document.documentElement.clientWidth, document.documentElement.scrollWidth, document.body.scrollWidth]'
    )
    assert max(document_width, body_width) <= viewport + 1, (
        name, viewport, document_width, body_width
    )
    for control in controls:
        expect(control).to_be_visible()
        rect = control.bounding_box()
        assert rect and rect['x'] >= -1 and rect['x'] + rect['width'] <= viewport + 1, (
            name, control, rect, viewport
        )
    print(f'PASS {name} ({viewport}px)', flush=True)


def check_hit_targets(controls):
    for control in controls:
        control.click(trial=True)
    boxes = [control.bounding_box() for control in controls]
    for index, first in enumerate(boxes):
        for second in boxes[index + 1:]:
            overlap_x = min(first['x'] + first['width'], second['x'] + second['width']) - max(first['x'], second['x'])
            overlap_y = min(first['y'] + first['height'], second['y'] + second['height']) - max(first['y'], second['y'])
            assert min(overlap_x, overlap_y) <= 1, ('overlapping controls', first, second)


def session_path(page):
    nav(page, 'decks')
    expect(page.get_by_role('heading', name='デッキを選んで学習')).to_be_visible()
    words = deck(page, '英単語')
    expect(words).to_be_checked()
    start = page.get_by_role('button', name='全体からおまかせ出題')
    check_layout(page, 'decks', words, start)
    start.click()
    options = page.locator('[data-opt]')
    expect(options).to_have_count(4)
    check_layout(page, 'multiple-choice question', *options.all())
    check_hit_targets(options.all())
    quiz = page.evaluate('''() => {
        const { card, q } = VF.STATE.session.current;
        return { id: card.id, format: q.format, correct: q.options.findIndex(o => o.correct) };
    }''')
    assert quiz['format'] in {'mc-ej', 'mc-je'} and 0 <= quiz['correct'] < 4, quiz
    assert page.evaluate('Store.getLogs().length') == 0
    options.nth(quiz['correct']).tap()
    expect(page.get_by_text('正解！', exact=True)).to_be_visible()
    expect(options.nth(quiz['correct'])).to_contain_class('is-correct')
    assert all(option.is_disabled() for option in options.all())
    grades = page.locator('[data-grade]')
    expect(grades).to_have_count(4)
    check_layout(page, 'correct feedback and grade choices', *grades.all())
    check_hit_targets(grades.all())
    expect(grades.nth(2)).to_contain_text('できた')
    grades.nth(2).tap()
    expect(page.locator('#feedback')).to_be_empty()
    assert page.evaluate('''() => Store.getLogs().map(({card_id, grade, correct, format}) =>
        [card_id, grade, correct, format])''') == [[quiz['id'], 3, True, quiz['format']]]
    assert page.evaluate('id => Store.getCard(id).reps', quiz['id']) == 1

    # Reveal an incorrect response on the next card, then leave it ungraded.
    wrong = page.evaluate('VF.STATE.session.current.q.options.findIndex(o => !o.correct)')
    assert 0 <= wrong < 4
    options.nth(wrong).click()
    expect(page.get_by_text('不正解', exact=True)).to_be_visible()
    expect(options.nth(wrong)).to_contain_class('is-wrong')
    check_layout(page, 'incorrect feedback', *grades.all())
    open_detail = page.locator('#answer-more')
    open_detail.click()
    detail = page.locator('#vf-modal')
    expect(detail).to_be_focused()
    page.keyboard.press('1')
    expect(detail).to_be_visible()
    assert page.evaluate('Store.getLogs().length') == 1, 'A shortcut behind the dialog graded the answer'
    page.keyboard.press('Escape')
    expect(open_detail).to_be_focused()
    exit_button = page.get_by_role('button', name='出題をやめる')
    confirm = page.get_by_role('alertdialog', name='確認')
    exit_button.click()
    expect(confirm).to_contain_text('学習を終了しますか？')
    expect(confirm).to_have_attribute('aria-modal', 'true')
    expect(page.locator('#app')).to_have_js_property('inert', True)
    cancel = confirm.get_by_role('button', name='キャンセル')
    expect(cancel).to_be_focused()
    page.keyboard.press('Shift+Tab')
    expect(confirm.get_by_role('button', name='終了する')).to_be_focused()
    cancel.click()
    expect(confirm).to_have_count(0)
    expect(page.locator('#app')).to_have_js_property('inert', False)
    expect(options.nth(wrong)).to_contain_class('is-wrong')
    assert page.evaluate('Store.getLogs().length') == 1
    exit_button.click()
    confirm.get_by_role('button', name='終了する').click()
    expect(confirm).to_have_count(0)
    expect(page.get_by_role('heading', name='VocaForge')).to_be_visible()
    assert page.evaluate('Store.getLogs().length') == 1
    print('PASS exactly one grade saved, dialog shortcut blocked, ungraded exit', flush=True)


def browse_path(page):
    nav(page, 'browse')
    expect(page.get_by_role('heading', name='語彙一覧')).to_be_visible()
    search = page.get_by_role('textbox', name='語彙を検索（英語・日本語）')
    entry = page.locator('#browse-results [data-detail]').first
    flash = page.locator('#flash-entry')
    check_layout(page, 'vocabulary list', flash, search, entry)
    term = entry.locator('div.font-bold').evaluate('el => el.firstChild.textContent')
    entry.focus()
    page.keyboard.press('Enter')
    detail = page.locator('#vf-modal')
    close = detail.get_by_role('button', name='閉じる')
    expect(detail).to_have_attribute('aria-modal', 'true')
    expect(detail).to_be_focused()
    expect(page.locator('#app')).to_have_js_property('inert', True)
    heading = detail.locator('.vf-word').first
    expect(heading).to_have_text(term)
    check_layout(page, 'vocabulary detail dialog', heading, close)
    page.keyboard.press('Tab')
    assert detail.evaluate('el => el.contains(document.activeElement) && el !== document.activeElement')
    page.keyboard.press('Shift+Tab')
    assert detail.evaluate('el => el.contains(document.activeElement) && el !== document.activeElement')
    page.keyboard.press('Escape')
    expect(detail).to_have_count(0)
    expect(entry).to_be_focused()
    expect(page.locator('#app')).to_have_js_property('inert', False)
    entry.click()
    close.click()
    expect(entry).to_be_focused()
    flash.click()
    expect(page.get_by_role('heading', name='フラッシュカード')).to_be_visible()
    all_cards = page.locator('[data-fc-sec="all"]')
    check_layout(page, 'flashcard sections', all_cards)
    all_cards.click()
    close_hint(page)
    card = page.locator('#fc-card')
    flip = page.locator('#fc-flip')
    next_card = page.locator('#fc-next')
    expect(card.get_by_text('英語', exact=True)).to_be_visible()
    word = card.locator('.vf-word').first
    front = word.inner_text()
    check_layout(page, 'flashcard front', card, flip, next_card)
    check_hit_targets([flip, next_card])
    flip.click()
    expect(card.get_by_text('意味', exact=True)).to_be_visible()
    check_layout(page, 'flashcard back', card, flip, next_card)
    flip.focus()
    page.keyboard.press('Enter')
    expect(flip).to_be_focused()
    expect(card.get_by_text('英語', exact=True)).to_be_visible()
    expect(word).to_have_text(front)
    next_card.click()
    expect(word).not_to_have_text(front)
    page.get_by_role('button', name='フラッシュカードをやめる').click()
    expect(page.get_by_role('heading', name='フラッシュカード')).to_be_visible()
    page.get_by_role('button', name='戻る', exact=True).click()
    expect(page.get_by_role('heading', name='語彙一覧')).to_be_visible()
    assert page.evaluate('Store.getLogs().length') == 1


def toggle_with_keyboard(page, control):
    expect(control).to_be_visible()
    before = control.is_checked()
    control.scroll_into_view_if_needed()
    control.focus()
    page.keyboard.press('Space')
    expect(control).to_be_focused()
    expect(control).to_be_checked(checked=not before)
    return not before


def settings_path(page):
    nav(page, 'settings')
    expect(page.get_by_role('heading', name='設定')).to_be_visible()
    open_settings(page, 'load')
    cap = page.get_by_role('switch', name='1日の復習上限を使う')
    slider = page.get_by_role('slider', name='1日の復習上限', exact=True)
    assert toggle_with_keyboard(page, cap) is False
    expect(slider).to_be_hidden()
    assert toggle_with_keyboard(page, cap) is True
    expect(slider).to_be_visible()
    previous = int(slider.input_value())
    slider.press('ArrowRight')
    expect(slider).to_be_focused()
    expect(slider).to_have_value(str(previous + 10))
    expect(page.locator('#rp-val')).to_have_text(str(previous + 10))
    track = page.locator('[data-field=reviewPerDay] [data-slot=slider-track]')
    check_layout(page, 'review limit settings', cap, slider, track)

    open_settings(page, 'formats')
    fmt = page.get_by_role('switch', name='選択：日 → 英')
    format_value = toggle_with_keyboard(page, fmt)
    check_layout(page, 'question format settings', fmt)
    open_settings(page, 'behavior')
    behavior = page.get_by_role('switch', name='インターリービング')
    behavior_value = toggle_with_keyboard(page, behavior)
    check_layout(page, 'learning behavior settings', behavior)
    open_settings(page, 'appearance')
    guide = page.get_by_role('switch', name='案内役のヒント')
    assert toggle_with_keyboard(page, guide) is False
    assert guide.evaluate("el => getComputedStyle(el).outlineStyle === 'solid'")
    expect(page.locator('[data-settings-guide] [data-karo]')).to_have_count(0)
    page.get_by_text('案内役のヒント', exact=True).tap()
    expect(guide).to_be_checked()
    expect(page.get_by_role('button', name='ヒント')).to_be_visible()
    check_layout(page, 'guide settings', guide)
    assert page.evaluate('''() => {
        const settings = Store.getSettings();
        return [settings.reviewCapEnabled, settings.reviewPerDay, settings.formats['mc-je'], settings.interleave,
            VFKaro.enabled()];
    }''') == [True, previous + 10, format_value, behavior_value, True]
    nav(page, 'home')
    nav(page, 'settings')
    expect(slider).to_have_value(str(previous + 10))
    assert fmt.is_checked() == format_value
    assert behavior.is_checked() == behavior_value
    expect(guide).to_be_checked()


def verify(browser, args, origin):
    with browser.new_context(
        viewport={'width': args.width, 'height': 780}, color_scheme=args.theme,
        is_mobile=True, has_touch=True, locale='ja-JP', service_workers='block',
    ) as context:
        page = context.new_page()
        page.set_default_timeout(15000)
        errors, resources = isolate(page, origin)
        try:
            page.goto(args.url, wait_until='domcontentloaded')
            title = page.get_by_role('heading', name='VocaForge')
            expect(title).to_be_visible(timeout=15000)
            close_hint(page)
            assert page.evaluate("""() => ['webgl', 'webgl2'].every(kind =>
                !document.createElement('canvas').getContext(kind))"""), 'WebGL must be disabled'
            assert page.evaluate('document.documentElement.clientWidth') == args.width
            check_layout(page, 'home', title, page.get_by_role('navigation'))
            logo = title.locator('.vf-brand-logo')
            expect(logo).to_be_visible()
            logo_src = logo.get_attribute('src')
            flame = page.locator('header .fa-fire.vf-ember')
            expect(flame).to_be_visible()
            flame_class = flame.get_attribute('class')
            primary = page.locator('.vt-today .vf-cta')
            colors = '(el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]'
            primary_colors = primary.evaluate(colors)
            session_path(page)
            browse_path(page)
            nav(page, 'stats')
            expect(page.get_by_text('学習統計', exact=True)).to_be_visible()
            reviews = page.locator('.vs-stat-summary dt').filter(has_text='総復習回数').locator('..').locator('dd')
            expect(reviews).to_have_text('1回')
            check_layout(page, 'statistics', page.get_by_role('region', name='学習の概要'))
            home = page.get_by_role('button', name='VocaForgeのホームへ')
            expect(home.locator('.vf-brand-logo')).to_be_visible()
            expect(home.locator('.vf-brand-logo')).to_have_attribute('src', logo_src)
            expect(page.locator('.vs-streak-reading .fa-fire')).to_have_attribute('class', flame_class)
            home.click()
            expect(title).to_be_visible()
            settings_path(page)
            check_bundle(resources)
            # Auto should leave no optical views active on a CPU-only device.
            expect(page.locator('#vf-glass-quality')).to_have_value('auto')
            expect(page.get_by_role('combobox', name='ガラス効果')).to_contain_text('自動')
            expect(page.locator('html')).to_have_attribute('data-quality', 'lite')
            expect(page.locator('[data-glass-ready]')).to_have_count(0)
            guide_canvas = page.get_by_role('switch', name='案内役のヒント').locator('canvas')
            expect(guide_canvas).to_have_count(1)
            expect(guide_canvas).to_be_hidden()
            # A due-card CTA also has data-group, but must keep its primary fill.
            nav(page, 'home')
            page.evaluate('''() => {
                const card = VF.deckCards('words')[1];
                Store.setCard(card.id, {state:'review', due:Date.now()-60000,
                    last_review:Date.now()-86400000, stability:1, difficulty:5, reps:2, lapses:0});
                VF.go('home');
            }''')
            review = page.get_by_role('button', name='復習を始める')
            expect(review).to_be_enabled()
            assert review.evaluate(colors) == primary_colors
            review.click()
            page.wait_for_function("VF.STATE.route === 'session' && !!VF.STATE.session.current")
            assert page.evaluate('Store.getLogs().length') == 1
            assert not errors, errors
        except Exception:
            if args.failure_screenshot:
                page.screenshot(path=args.failure_screenshot, timeout=3000)
            raise
    print(f'PASS full mobile fallback path ({args.theme}, WebGL disabled)', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--url', default='http://127.0.0.1:3312/')
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    parser.add_argument('--width', type=int, choices=(320, 360), default=360)
    parser.add_argument('--theme', choices=('light', 'dark'), default='dark')
    parser.add_argument('--failure-screenshot', type=Path)
    args = parser.parse_args()
    origin = local_origin(parser, args.url)
    with sync_playwright() as playwright:
        # Requests outside the context route (for example a redirect) still cannot reach an external host.
        with playwright.chromium.launch(
            executable_path=args.chromium, args=['--disable-webgl', '--no-sandbox'],
            proxy=PROXY,
        ) as browser:
            verify(browser, args, origin)


if __name__ == '__main__':
    main()
