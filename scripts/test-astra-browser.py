"""End-to-end local tests. Creates an isolated fixture DB, never targets an existing server."""
import os, json, tempfile, subprocess, re, time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

def boot(page):
    page.wait_for_selector('[data-nav=settings]',timeout=16000)
    page.evaluate('VFVault.settled()')

def refresh(page):
    page.reload(wait_until='domcontentloaded')
    boot(page)

def edit(page, js):
    page.evaluate('async()=>{'+js+';await VFVault.settled()}')

def respond(page, text, count=2):
    pane = page.locator('[role="alertdialog"][data-open]')
    expect(pane.locator('p')).to_contain_text(text)
    buttons = pane.get_by_role('button')
    expect(buttons).to_have_count(count)
    buttons.last.click()

def action(page, selector):
    page.evaluate('VF.go("settings",{})')
    with page.expect_navigation(wait_until="domcontentloaded"):
        page.locator(selector).evaluate('el=>el.click()')
        for message in {
            '[data-recovery=legacy]': ['旧版の記録には所有者情報がありません'],
            '#reset-btn': ['すべてリセット', '現在の記録を置き換えます'],
            '[data-recovery=undo]': ['現在の記録を置き換えます'],
            '#logout-btn': ['同期してログアウト'],
            '#resolve-btn': ['同期先に切り替えます'],
        }.get(selector, []):
            respond(page, message)
    boot(page)

def run(browser, url):
    errors, outside, dialogs = [], [], []
    def visit(ctx):
        p=ctx.new_page()
        p.set_default_timeout(12000)
        p.on('pageerror', lambda e: errors.append(e.message[:140]))
        def guard(r):
            if r.request.url.startswith(url+'/'): r.continue_()
            else:
                outside.append(r.request.url.split('/')[2])
                r.abort()
        p.route('**/*',guard)
        def dialog(d):
            dialogs.append(d.message[:60])
            d.dismiss()
        p.on('dialog',dialog)
        p.goto(url,wait_until='domcontentloaded')
        boot(p)
        return p

    with browser.new_context(timezone_id='Asia/Tokyo',reduced_motion='reduce') as ctx:
        p=visit(ctx)
        raw = {'vocaforge:cards':'{"w-2":{"state":"review","reps":1,"last_review":20}}',
            'vocaforge:logs':'[{"card_id":"w-2","grade":4,"reviewed_at":20}]',
            'vocaforge:outbox':json.dumps([dict(id='log:w-2@30',kind='log',createdAt=40,tries=0,
                payload=dict(card_id='w-2',grade=2,reviewed_at=30))]),
            'vocaforge:settings':'{"newPerDay":27}', 'vf-theme':'dark', 'vf-runes':'0'}
        p.evaluate('raw=>Object.entries(raw).forEach(([k,v])=>localStorage.setItem(k,v))',raw)
        refresh(p)
        assert p.evaluate('Store.getLogs().length')==0
        p.evaluate('__applyTheme("light");__applyRunes(true,"modern");__applyRunes(false,"modern")')
        action(p,'[data-recovery=legacy]')
        assert p.evaluate('Store.getLogs().map(x=>x.reviewed_at)') == [20,30]
        assert p.evaluate('Store.getSettings().newPerDay')==27
        action(p,'[data-recovery=legacy]')
        assert p.evaluate('Store.getLogs().length')==2
        assert p.evaluate('keys=>Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)]))',list(raw))==raw
        print('PASS manual legacy + pending, repeated import, untouched originals', flush=True)

        p.evaluate('VF.go("settings",{})')
        with p.expect_download() as event:
            p.locator('#export-btn').evaluate('el=>el.click()')
        backup=json.loads(event.value.path().read_text())
        assert backup['owner']=='guest' and len(backup['data']['logs'])==2
        action(p,'#reset-btn')
        assert p.evaluate('Store.getLogs().length')==0
        action(p,'[data-recovery=undo]')
        assert p.evaluate('Store.getLogs().length')==2
        p.evaluate('VF.go("settings",{})')
        with p.expect_navigation(wait_until='domcontentloaded'):
            p.set_input_files('#import-file',event.value.path())
            respond(p, '現在のデータと統合')
        boot(p)
        assert p.evaluate('Store.getLogs().length')==2
        print('PASS user export/import + atomic reset and undo', flush=True)
        action(p,'[data-fixture=alice]')
        assert p.evaluate("VFVault.snapshot().owner==='alice' && !Store.getLogs().length")
        p.evaluate("""()=>{Store.setSettings({formats:{'mc-ej':true,'mc-je':false,'type-je':false,cloze:false}});
          __startSession('words',1);document.querySelector('.opt').click();
          const b=document.querySelector('[data-grade="3"]'); b.click(); b.click()}""")
        p.wait_for_function("VF.STATE.session.answered===1")
        assert p.evaluate('Store.getLogs().length')==1
        assert p.evaluate('VFSync.flush()')['ok']
        before=p.evaluate('VFVault.snapshot().revision')
        refresh(p)
        assert p.evaluate('VFVault.snapshot().revision')==before
        assert not p.evaluate('VFVault.snapshot().dirty')
        print('PASS duplicate click submits one grade, idle reopen does not write cloud', flush=True)
        action(p,'#logout-btn')
        assert p.evaluate('Store.getLogs().length')==2
        action(p,'[data-fixture=bob]')
        assert p.evaluate('Store.getLogs().length')==0
        p.evaluate('VF.go("settings",{})')
        p.set_input_files('#import-file',event.value.path())
        respond(p, '復元を中止', count=1)
        p.wait_for_function("!document.getElementById('app').inert")
        assert not dialogs
        assert p.evaluate('Store.getLogs().length')==0
        action(p,'#logout-btn')
        action(p,'[data-fixture=alice]')
        assert p.evaluate('Store.getLogs().length')==1
        print('PASS logout keeps isolated guest / Alice / Bob, foreign import rejected', flush=True)
        def no_net(route):
            if route.request.method=='PUT': route.abort()
            else: route.fallback()
        p.route('**/astra/snapshot',no_net)
        edit(p,"Store.setSettings({newPerDay:31})")
        assert not p.evaluate('VFSync.flush()')['ok']
        p.close()
        p=visit(ctx)
        assert p.evaluate('Store.getSettings().newPerDay')==31 and not p.evaluate('VFVault.snapshot().dirty')
        print('PASS closed after offline edit, recovered on next boot', flush=True)

        with browser.new_context(timezone_id='Asia/Tokyo',reduced_motion='reduce') as second:
            q=visit(second)
            action(q,'[data-fixture=alice]')
            edit(p, 'Store.setSettings({newPerDay:37})')
            edit(q, 'Store.setSettings({reviewPerDay:81})')
            assert p.evaluate('VFSync.flush()')['ok']
            assert not q.evaluate('VFSync.flush()')['ok']
            refresh(q)
            assert q.evaluate('[Store.getSettings().newPerDay,Store.getSettings().reviewPerDay]')==[37,81]
            print('PASS simultaneous settings edits survive CAS retry', flush=True)
            refresh(p)
            action(p,'#reset-btn')
            edit(q, 'Store.setSettings({newPerDay:52})')
            refresh(q)
            assert q.evaluate('VFSync.conflict && VFVault.snapshot().dirty')
            action(q,'#resolve-btn')
            assert q.evaluate('Store.getLogs().length')==0
            assert q.evaluate('VFVault.checkpoint().then(x=>x.data.settings.newPerDay)')==52
            print('PASS reset fence, explicit resolution retains pending checkpoint', flush=True)
        assert not errors and not outside and not dialogs, (errors, outside, dialogs)
        print('PASS no page errors or off-origin requests', flush=True)

with tempfile.TemporaryDirectory(prefix='vf-browser-') as tmp:
    command=['node','server/astra-gateway.mjs','--fixture','--db',str(Path(tmp)/'test.sqlite'),'--port','0']
    server=subprocess.Popen(command,stdout=subprocess.PIPE,text=True)
    try:
        line=server.stdout.readline()
        url=re.search(r'http://127\.0\.0\.1:[0-9]+',line)[0]
        with sync_playwright() as api:
            b=api.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--disable-webgl'])
            print('Chromium', b.version,flush=True)
            run(b,url)
            b.close()
    finally:
        server.terminate()
        server.wait(timeout=10)
