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
    p.on('dialog', lambda d:d.accept())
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
def boot(p):
    p.wait_for_selector('nav [data-nav=home],main[role=alert]',timeout=30000)
    if not p.locator('nav').count(): raise AssertionError(p.locator('body').inner_text()[:220])
    p.evaluate('VFVault.settled()')
    p.evaluate("document.querySelector('.vf-karo-close')?.click()")
def refresh(p):
    p.reload(wait_until='domcontentloaded')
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
    refresh(a)
    assert a.evaluate('VFAuth.offline') and count(a)==start
    info('PASS cold navigation offline, consent and same owner',start)
    left=answer(a)
    refresh(a)
    assert count(a)==start+1 and a.evaluate('Store.getLogs().at(-1).eventId')==left['eventId']
    p=a
    p.evaluate('VF.go("settings",{})')
    with p.expect_download() as download:
        p.locator('#export-btn').evaluate('e=>e.click()')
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
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=['--no-sandbox','--disable-webgl','--disable-background-networking'])
    try:test(br)
    finally:
        if errors:info(errors)
        br.close()
