"""Check all dictionary glosses plus mobile quiz layouts on a local tester build."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


# No storage writes. Simulate dataset selection in a disposable tester tab.
DICTIONARIES = r"""async () => {
  if (!VF_CONFIG.TESTER || !await VF.loadLeapWords() || !await VF.loadFullPhrases())
    throw Error('local tester with all decks required');
  const d = VF.DATA, read = Store.getSettings, defaults = read.call(Store);
  const count = {};
  const target = document.createElement('template');
  const check = (actual, expected, pos, id) => {
    target.innerHTML = __VFSession.meaningHtml(actual, pos);
    const node = target.content.querySelector('[data-meaning]');
    if (node.textContent !== expected.replace(/<br>|\n/g, '') ||
        node.querySelectorAll('br').length < (expected.match(/<br>/g) || []).length ||
        node.querySelector(':not(span, br)')) throw Error('changed meaning: ' + id);
  };
  try {
    for (const [deck, name, rows] of [
        ['words', 'target1900', d.words], ['words', 'full', d.wordsFull],
        ['words', 'leap', d.wordsLeap], ['phrases', 'target1000', d.phrases],
        ['phrases', 'full', d.phrasesFull], ['etym', 'learnable', d.etym.filter(e => e.learnable)]]) {
      Store.getSettings = () => ({ ...defaults, wordDataset: name, phraseDataset: name });
      const cards = VF.deckCards(deck), key = deck + '/' + name;
      if (!cards.length || cards.length !== rows.length) throw Error('count ' + key);
      count[key] = cards.length;
      cards.forEach((card, i) => {
        const row = rows[i], pool = [card, ...cards.slice(0, 5)];
        const meaning = deck === 'etym' ? row.core.trim() +
          (row.derived?.trim() && row.derived.trim() !== row.core.trim() ?
            '（' + row.derived.trim() + '）' : '') : row.meaning;
        if (card.id !== row.id || !meaning || card.meaning !== meaning) throw Error(key + i);
        const mc = Quiz.makeQuestion(card, 'mc-je', pool);
        const typed = Quiz.makeQuestion(card, 'type-je', pool);
        const answer = Quiz.makeQuestion(card, 'mc-ej', pool).options.find(o => o.correct);
        check(mc.promptFull, meaning, card.pos, card.id);
        check(typed.prompt, meaning, card.pos, card.id);
        check(answer.full, meaning, null, card.id);
      });
    }
  } finally { Store.getSettings = read; }
  check('甲、乙<br />丙<em>丁</em>\n戊', '【名詞】甲、乙丙<em>丁</em>戊', '名詞', 'escaping');
  return count;
}"""

# Drive the production renderer and answer handlers, without persisting a grade.
SHOW = """([formatLock, id, onScreenKeyboard]) => {
  if (VF.STATE.session) __VFSession.cleanupKeys();
  const pool = id.startsWith('p-') ? VF.DATA.phrases : VF.DATA.words;
  const cards = VF.deckCards(id.startsWith('p-') ? 'phrases' : 'words');
  const card = cards.find(c => c.id === id);
  VF.STATE.route = 'session';
  VF.STATE.session = {queue:[card], idx:0, total:1, pool:cards.slice(0, 6),
    settings:{...Store.getSettings(), onScreenKeyboard}, formatLock};
  __VFSession.nextCard();
  const q = VF.STATE.session.current.q;
  if (q.format !== formatLock || !!document.querySelector('#vf-kb') !== onScreenKeyboard)
    throw Error('unexpected format or keyboard: ' + q.format);
  return {q, expected: pool.find(row => row.id === id).meaning};
}"""


def check_gloss(page, locator, expected):
    assert locator.text_content() == expected.replace('<br>', '')
    assert locator.inner_text().replace('\n', '') == expected.replace('<br>', '')
    # First and last lines must be reachable, even for scrollable flashcards
    # and a fixed keyboard. Test text extents independently of body overflow-x.
    result = locator.evaluate("""async el => {
      await document.fonts.ready;
      const fc = el.closest('#fc-card');
      const rect = node => node.getBoundingClientRect();
      const kb = document.querySelector('#vf-kb'), head = document.querySelector('header');
      const top = () => Math.max(rect(head).bottom, fc ? rect(fc).top : 0);
      const bottom = () => Math.min(innerHeight, kb ? rect(kb).top : innerHeight, fc ? rect(fc).bottom : innerHeight);
      el.scrollIntoView({block:'start',behavior:'instant'});
      scrollBy({top:rect(el).top - top(),behavior:'instant'});
      const first = rect(el).top - top();
      el.scrollIntoView({block:'end',behavior:'instant'});
      scrollBy({top:rect(el).bottom - bottom(),behavior:'instant'});
      const last = bottom() - rect(el).bottom;
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = rect(range);
      return {first,last,left:box.left,right:innerWidth-box.right,width:box.width,height:box.height,
        space:bottom()-top(),overflow:el.clientWidth-el.scrollWidth};
    }""")
    assert min(result.values()) >= -1 and min(result[k] for k in ('width', 'height', 'space')) > 0, result
    assert page.evaluate('Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) <= 321')


def screenshot(page, args, name):
    if args.screenshots:
        page.screenshot(path=args.screenshots / (name + '.png'), animations='disabled')


def verify(page, args, theme):
    for fmt, card_id, keyboard in [('mc-je', 'w-1609', False), ('mc-ej', 'p-462', False),
                                   ('type-je', 'w-1609', True), ('type-je', 'w-1', False),
                                   ('cloze', 'w-1', False)]:
        case = page.evaluate(SHOW, [fmt, card_id, keyboard])
        q, expected = case['q'], case['expected']
        page.evaluate('document.fonts.ready')
        screenshot(page, args, f'{theme}-{fmt}-{card_id}')
        if keyboard:
            assert page.evaluate("""() => document.querySelector('.vf-sess-stage [data-meaning]').getBoundingClientRect().bottom
                <= document.querySelector('#vf-kb').getBoundingClientRect().top"""), 'end hidden behind keyboard'
        if fmt in ('mc-je', 'type-je'):
            check_gloss(page, page.locator('.vf-sess-stage [data-meaning]'), expected)
        elif fmt == 'mc-ej':
            for i, opt in enumerate(q['options']):
                check_gloss(page, page.locator(f'[data-opt="{i}"] [data-meaning]'), opt['meaning'])
        else:
            assert q['promptJa'].replace('<br>', '') in page.locator('.vf-sess-stage').text_content()
        if fmt.startswith('mc'):
            i = next(index for index, opt in enumerate(q['options']) if not opt['correct'])
            page.locator('[data-opt]').nth(i).tap()
            wrong = q['options'][i]['meaning']
        elif keyboard:
            page.locator('#kb-dontknow').tap()
            wrong = None
        else:
            word = page.evaluate("VF.DATA.wordsFull.find(c => c.id === 'w-1609')")
            page.locator('#type-input').fill(q['answer'] if fmt == 'cloze' else word['term'])
            page.locator('#type-submit').tap()
            wrong = None if fmt == 'cloze' else word['meaning']
        feedback = page.locator('#feedback [data-meaning]')
        assert feedback.count() == (2 if wrong else 1)
        check_gloss(page, feedback.first, expected)
        if wrong:
            check_gloss(page, feedback.last, wrong)
        assert page.locator('[data-grade]').count() == 4
        print('PASS', theme, fmt, card_id, 'keyboard', keyboard, 'prompt and feedback')

    expected = page.evaluate("""() => {
      __VFSession.cleanupKeys();
      const c = VF.deckCards('words').find(c => c.id === 'w-1609');
      VF.deckCards = () => [c];
      __openFlash('words');
      return c.meaning;
    }""")
    page.locator('[data-fc-sec=all]').tap()
    for button in ('#fc-flip', '#fc-dir', '#fc-flip'):
        page.locator(button).tap()
        if button == '#fc-dir':
            screenshot(page, args, f'{theme}-flash-front')
            assert page.locator('#fc-card').evaluate("""el =>
                el.querySelector('[data-meaning]').getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom""")
        check_gloss(page, page.locator('#fc-card [data-meaning]'), expected)
    assert page.evaluate('Store.getLogs().length === 0')
    print('PASS', theme, 'flashcard in both directions, no grades saved')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=19828)
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    parser.add_argument('--screenshots', type=Path)
    args = parser.parse_args()
    url = f'http://127.0.0.1:{args.port}/'
    with sync_playwright() as pw, pw.chromium.launch(executable_path=args.chromium, args=['--disable-webgl'],
            proxy={'server': 'http://127.0.0.1:9', 'bypass': '127.0.0.1'}) as browser:
        print('Chromium', browser.version, '320x568, touch, local tester')
        for theme in ('light', 'dark'):
            with browser.new_context(viewport={'width': 320, 'height': 568}, is_mobile=True, has_touch=True,
                                     color_scheme=theme, locale='ja-JP', service_workers='block') as context:
                errors = []
                context.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
                context.route_web_socket('**/*', lambda ws: ws.close())
                page = context.new_page()
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto(url)
                page.wait_for_function('VF.DATA.words.length > 0 && matchMedia("(pointer:coarse)").matches', timeout=20000)
                assert page.evaluate('document.documentElement.classList.contains("' + theme + '") && innerWidth === 320')
                print('PASS dictionary source vs. formatted DOM', page.evaluate(DICTIONARIES))
                verify(page, args, theme)
                assert not errors, errors


if __name__ == '__main__':
    main()
