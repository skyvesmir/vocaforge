"""Synthetic fixture only. Fresh browser profiles represent independent installations."""
import os, sys
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
port=int(sys.argv[1])
origin='http://127.0.0.1:'+str(port)
def info(*args): print(*args,flush=True)
errors=[]
outgoing=[]
def device(browser):
    c=browser.new_context(timezone_id='Asia/Tokyo',viewport={'width':390,'height':844})
    p=c.new_page()
    p.set_default_timeout(15000)
    p.on('dialog',lambda d:(errors.append('Unexpected native '+d.type),d.dismiss()))
    p.on('pageerror',lambda e:errors.append(str(e)[:100]))
    def report(req):
        if req.url.startswith(origin+'/astra/push'):
            payload=req.post_data_json
            outgoing.append((len(req.post_data),[op['kind'] for op in payload['ops']]))
            for op in payload['ops']:
                if op['kind']!='restore': assert not {'data','logs','cards'} & op.keys()
    p.on('request',report)
    p.on('response',lambda r:info('API',urlsplit(r.url).path,r.status) if '/astra/' in r.url and r.status>=400 else None)
    return p
def respond(p,expected,*,cancel=False,notice=False):
    # UI SDK keeps the exiting dialog mounted during its closing animation.
    pane=p.locator('[role="alertdialog"][data-open]')
    message=pane.locator('p').inner_text()
    assert expected in message,message
    buttons=pane.get_by_role('button')
    expect(buttons).to_have_count(1 if notice else 2)
    if cancel:
        pane.get_by_role('button',name='キャンセル').click()
    else:
        buttons.last.click()
    return message
def boot(p):
    p.wait_for_selector('nav [data-nav=home],main[role=alert]',timeout=30000)
    if not p.locator('nav').count(): raise AssertionError(p.locator('body').inner_text()[:220])
    p.evaluate('VFVault.settled()')
    p.evaluate("document.querySelector('.vf-karo-close')?.click()")
def refresh(p,*,offline=False):
    p.reload(wait_until='domcontentloaded')
    if offline:respond(p,'オフライン利用')
    boot(p)
def login(p,name):
    p.goto(origin+'/',wait_until='domcontentloaded')
    boot(p)
    assert p.evaluate('VFAuth.fixture && !VFAuth.current()')
    p.locator('[data-nav=settings]').click()
    with p.expect_navigation(wait_until='domcontentloaded'):
        p.locator('[data-fixture='+name+']').evaluate('(el)=>el.click()')
    boot(p)
    assert p.evaluate('VFAuth.current().email')==name+'@example.invalid'
    assert p.evaluate('VFVault.cloud')
def flush(p):
    result=p.evaluate('VFSync.flush()')
    if not result['ok']:
        info('flush failed',p.evaluate('[VFSync.status,VFSync.lastError]'),outgoing[-2:])
    assert result['ok']
def count(p):return p.evaluate('Store.getReviewCount()')
def answer(p,avoid=None):
    n=count(p)
    p.locator('[data-nav=decks]').click()
    p.locator('[data-group=all]').click()
    expect(p.locator('[data-opt]')).to_have_count(4)
    if avoid and p.evaluate('VF.STATE.session.current.card.id')==avoid:
        refresh(p)
        return answer(p,avoid)
    i=p.evaluate('VF.STATE.session.current.q.options.findIndex(o=>o.correct)')
    p.locator('[data-opt]').nth(i).click()
    p.locator('[data-grade="3"]').click()
    p.wait_for_function('n=>Store.getReviewCount()===n+1',arg=n)
    p.evaluate('VFVault.settled()')
    return p.evaluate('Store.getLogs().at(-1)')
def test(browser):
    a,b,c=map(device,[browser]*3)
    login(a,'alice')
    start=count(a)
    a.evaluate('VFAuth.trustDevice(true)')
    a.wait_for_function("document.documentElement.dataset.vfOffline==='ready'",timeout=90000)
    flush(a)
    refresh(a)
    login(b,'alice')
    assert count(b)==start
    a.context.set_offline(True)
    refresh(a,offline=True)
    assert a.evaluate('VFAuth.offline') and count(a)==start
    info('PASS cold navigation offline, consent and same owner',start)
    left=answer(a)
    refresh(a,offline=True)
    assert count(a)==start+1 and a.evaluate('Store.getLogs().at(-1).eventId')==left['eventId']
    p=a
    p.evaluate('VF.go("settings",{})')
    with p.expect_download() as download:
        p.locator('#export-btn').evaluate('e=>e.click()')
        respond(p,'端末に書き出しますか')
    import json
    packet=json.loads(download.value.path().read_text())
    assert packet['owner']==a.evaluate('VFAuth.current().uid') and packet['data']['logs'][-1]['eventId']==left['eventId']
    info('PASS offline grade survives reload and owner-checked export')
    right=answer(b,left["card_id"])
    flush(b)
    a.context.set_offline(False)
    a.wait_for_function('!VFAuth.offline')
    # Lose the response after the database has committed.
    def lose(r):
        status=r.fetch().status
        info('Lost first response HTTP',status)
        assert status==200
        r.abort('failed')
    a.route(origin+'/astra/push',lose,times=1)
    assert not a.evaluate('VFSync.flush()')['ok']
    refresh(a)
    refresh(b)
    for p in [a,b]:
        assert count(p)==start+2,(count(p),p.evaluate('VFSync.lastError'))
        assert set(p.evaluate('Store.getLogs().map(l=>l.eventId)')) >= {left['eventId'],right['eventId']}
    assert a.evaluate('Store.getAllCards()')==b.evaluate('Store.getAllCards()')
    info('PASS two-device offline convergence, lost ACK, single commit per answer')
    login(c,'bob')
    assert count(c)==0
    denied=c.evaluate("""async owner=>(await fetch('/astra/pull',{method:'POST',headers:{'x-vf':'1','content-type':'application/json'},
       body:JSON.stringify({owner,epoch:0,after:0})})).status""",a.evaluate('VFAuth.current().uid'))
    assert denied==403
    # migration() reuses Bob. Finish this device's delayed baseline writes
    # before the next device takes its restore snapshot.
    flush(c)
    c.context.close()
    info('PASS separate owners and rejected mismatched UUID')
    a.evaluate('Store.setSettings({newPerDay:17})')
    flush(a)
    refresh(b)
    assert b.evaluate('Store.getSettings().newPerDay')==17
    info('PASS settings and other device pull')
    with a.expect_navigation(wait_until='domcontentloaded'):
        a.evaluate('VFAuth.logout()')
    boot(a)
    assert a.evaluate('VFAuth.current()===null && VFCloud.remembered()===null')
    assert not errors,errors
    info('PASS logout revokes offline consent, no JS errors')
    info('Push request lengths in characters and commands',outgoing[:16])

def migration(browser):
    from pathlib import Path
    import json, copy
    original=json.loads(Path(__file__).with_name('fixtures').joinpath('store-v1.json').read_text())
    expected=copy.deepcopy(original['data'])
    assert expected['settings'].pop('strictInput') is False
    prompts=[]
    p=device(browser)
    login(p,'bob')
    def snapshot(page):
        page.evaluate("VFVault.settled()")
        return page.evaluate("VFVault.backup()")
    def contains(page):
        got=snapshot(page)['data']
        for field in ['cards','seen','logs','settings','reviewCount']:
            assert got[field]==expected[field],field
        for day,row in expected['daily'].items():
            assert got['daily'][day]==row,day
        assert page.evaluate("VFSync.status==='saved'")
    def put(packet,*,invalid=False,cancel=False,interrupted=False):
        p.evaluate("VF.go('settings',{})")
        prompts.clear()
        content=packet if isinstance(packet,bytes) else json.dumps(packet).encode()
        def upload():
            p.locator('#import-file').set_input_files(dict(name='old.json',mimeType='application/json',buffer=content))
            if not invalid:
                if packet['version']==1:
                    prompts.append(respond(p,'旧形式',cancel=cancel))
                    if cancel:return
                prompts.append(respond(p,'現在のデータと統合'))
                prompts.append(respond(p,'統合結果'))
            if invalid or interrupted:
                prompts.append(respond(p,'復元を中止',notice=True))
        if not (invalid or interrupted or cancel):
            with p.expect_navigation(wait_until='domcontentloaded',timeout=30000):
                upload()
            boot(p)
        else:
            upload()
            p.wait_for_function("!document.getElementById('app')?.inert")
            assert prompts
    put(original)
    assert '旧形式' in prompts[0] and 'strictInput' in prompts[0] and 'bob@example.invalid' in prompts[0]
    contains(p)
    info('PASS original v1 file → IndexedDB → PG → reload: all card fields, FSRS weights, due, logs, seen, totals, daily and settings')
    # Re-import the same legacy logs under their historical shared IDs.
    aliases=json.loads(Path('public/static/data/words_full.json').read_text())
    alias={w['id']:'wf-'+str(w['no']) for w in aliases if w['id'].startswith('w-')}
    old=copy.deepcopy(original)
    for field in ['cards','seen']:
        old['data'][field]={alias.get(k,k):v for k,v in old['data'][field].items()}
    for log in old['data']['logs']:
        log['card_id']=alias.get(log['card_id'],log['card_id'])
    assert old!=original
    put(old)
    contains(p)
    second=device(browser)
    login(second,'bob')
    contains(second)
    info('PASS historical ID replay, no duplicated logs, second installation converges')
    packet=snapshot(p)
    put(packet)
    contains(p)
    assert not any('旧形式' in x for x in prompts)
    info('PASS same owner v2 round trip')
    before=snapshot(p)
    restore_count=lambda:sum('restore' in kinds for size,kinds in outgoing)
    start=restore_count()
    foreign={**before,'owner':'11111111-1111-4111-8111-111111111111'}
    invalid=copy.deepcopy(original)
    invalid['data']['cards']['w-1']['due']='invalid'
    for bad,reason in [(b'{','JSON'),(foreign,'所有者'),(invalid,'カード')]:
        put(bad,invalid=True)
        assert reason in prompts[-1],prompts
    put(original,cancel=True)
    assert restore_count()==start
    contains(p)
    info('PASS cancelled v1, foreign UUID, corrupt JSON and invalid due rejected without restore')
    # Fail specifically after the undo row and live deletions have been staged.
    p.evaluate("""() => {
        const originalPut=IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put=function(v,k){
            if(k?.[1]==='outbox' && v?.op?.kind==='restore')
                throw new DOMException('Synthetic quota','QuotaExceededError');
            return originalPut.call(this,v,k)
        }
    }""")
    change=copy.deepcopy(original)
    change['data']['settings']['newPerDay']=49
    put(change,interrupted=True)
    assert '復元を中止' in prompts[-1],prompts
    expect(p.locator("main[role=alert]")).to_contain_text("端末に保存できません")
    expect(p.get_by_role("button", name="再読み込み")).to_be_visible()
    refresh(p)
    contains(p)
    assert restore_count()==start
    info('PASS interrupted IndexedDB restore transaction rolls back, no restore sent')
    put(change)
    assert snapshot(p)['data']['settings']['newPerDay']==49
    p.evaluate("VF.go('settings',{})")
    with p.expect_navigation(wait_until='domcontentloaded'):
        p.locator('[data-recovery=undo]').evaluate('el=>el.click()')
        respond(p,'現在の記録を置き換えます')
    boot(p)
    contains(p)
    refresh(second)
    contains(second)
    assert not errors,errors
    info('PASS undo restores prior confirmed state on both devices')

with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=['--no-sandbox','--disable-webgl','--disable-background-networking'])
    try:
        test(br)
        migration(br)
    finally:
        if errors:info(errors)
        br.close()
