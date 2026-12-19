"""Exercise the cloud Vault on loopback with real Chromium IndexedDB."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright

STATIC = Path(__file__).resolve().parents[1] / "public" / "static"
SCRIPTS = ("astra-schema.js", "astra-vault.js", "store.js")
OWNER = "89d1ac26-22f7-4fd0-8784-49e324b9a111"
OTHER = "fcabb21e-5629-4819-8849-1a2fdd50b222"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        name = self.path.removeprefix("/")
        if name in SCRIPTS:
            body = (STATIC / name).read_bytes()
            mime = "text/javascript; charset=utf-8"
        elif self.path in ("/", "/tester"):
            tester = json.dumps(self.path == "/tester")
            body = (
                f'<div id="app"></div><script>window.VF_CONFIG = {{ TESTER:{tester} }};</script>'
                + "".join(f'<script src="/{script}"></script>' for script in SCRIPTS)
            ).encode()
            mime = "text/html; charset=utf-8"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        pass


def open_vault(page, url, owner=OWNER, cloud=True, tester=False):
    page.goto(url + ("/tester" if tester else "/"))
    page.evaluate("([uid, cloud]) => VFVault.open(uid ? {uid} : null, cloud)", [owner, cloud])


def reload_vault(page, url, owner=OWNER):
    page.goto("about:blank")
    open_vault(page, url, owner)


def run(browser, url):
    with browser.new_context(timezone_id="Asia/Tokyo") as ctx:
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        open_vault(page, url)
        assert page.evaluate("""async () => {
          const day = '2026-01-01';
          const now = Date.parse(day + 'T03:00:00Z');
          Store.addStudyMs(430, now);
          Store.setDailyDueTotal(0, now);
          Store.setDailyWeakTotal(3, now);
          Store.markSeen('w-2');
          Store.setSettings({newPerDay: 27});
          const state = await VFVault.cloudState();
          return state.ops.map(op => op.kind).join(',') === 'study,baseline,baseline,seen,settings' &&
            state.ops[0].ms === 430 && state.ops[1].dueTotal === 0 && state.ops[1].day === day &&
            state.ops[4].prior.newPerDay === null && state.pending === 5 &&
            Store.getStudyMs(now) === 430 && Store.getSettings().newPerDay === 27;
        }""")
        reload_vault(page, url)
        assert page.evaluate("""async () => {
          const state = await VFVault.cloudState();
          return state.pending === 5 && Store.getSeen()['w-2'] > 0;
        }""")
        assert page.evaluate("""async () => {
          const state = await VFVault.cloudState();
          await VFVault.markSent(state.ops.map(op => op.id));
          return (await VFVault.cloudState()).ops.length === 0;
        }""")
        reload_vault(page, url)
        assert page.evaluate("""async () => {
          const state = await VFVault.cloudState();
          return state.pending === 5 && state.ops.length === 0 && state.revision === 0;
        }""")
        print("PASS persisted optimistic rows, ordered outbox, receipt across reload, and zero-valued baseline")

        # Read IDs from IndexedDB instead of replaying the locally persisted receipts.
        assert page.evaluate("""async () => {
          const state = await VFVault.cloudState();
          try {
            await VFVault.applyCloud({epoch:0,revision:1,changes:[]}, state.op);
            return false;
          } catch (e) { if (e.status !== 409) throw e; }
          const conn = await new Promise((ok, no) => {
            const req = indexedDB.open('vf-astra-study-1-cloud');
            req.onsuccess = () => ok(req.result);
            req.onerror = () => no(req.error);
          });
          const entries = await new Promise((ok, no) => {
            const req = conn.transaction('rows').objectStore('rows').getAll(
              IDBKeyRange.bound([state.owner,'outbox'],[state.owner,'outbox',[]]));
            req.onsuccess = () => ok(req.result);
            req.onerror = () => no(req.error);
          });
          conn.close();
          const day = '2026-01-01';
          const patches = [
            {daily:{[day]:{studyMs:730}}},
            {dailyFixed:{[day]:{dueTotal:1}}},
            {daily:{[day]:{studyMs:730,dueTotal:0,weakTotal:3}},dailyFixed:{[day]:{dueTotal:1,weakTotal:1}}},
            {seen:{'w-2':entries[3].op.patch['w-2']}},
            {settings:{newPerDay:27},settingTimes:{newPerDay:entries[4].op.at},settingsAt:entries[4].op.at}
          ];
          const changes = entries.map(({op}, i) => ({revision:i+1,id:op.id,patch:patches[i]}));
          await VFVault.applyCloud({epoch:0,revision:5,changes}, state.op);
          return !((await VFVault.cloudState()).dirty) &&
            Store.getStudyMs(Date.parse(day + 'T03:00:00Z')) === 730 &&
            ('undefined' === typeof VFVault.backup().data.updatedAt);
        }""")
        reload_vault(page, url)
        assert page.evaluate("""async () => (await VFVault.cloudState()).revision === 5 &&
          Store.getStudyMs(Date.parse('2026-01-01T03:00:00Z')) === 730 &&
          ('undefined' === typeof VFVault.backup().data.updatedAt)""")
        print("PASS contiguous authoritative pull, no double count, and removal of omitted optimistic fields")

        assert page.evaluate("""async () => {
          const initial = await VFVault.cloudState();
          const now = Date.now();
          let id;
          try {
            VFVault.batch(() => {
              id = VFVault.command({kind:'answer',at:now});
              Store.setCard('w-1', {state:'review'});
              Store.addLog({card_id:'w-1',reviewed_at:now,grade:3}, id);
              throw new Error('synthetic batch failure');
            });
            return false;
          } catch (e) { if (e.message !== 'synthetic batch failure') throw e; }
          const after = await VFVault.cloudState();
          return after.op === initial.op && after.pending === 0 &&
            Store.getCard('w-1') === null && Store.getReviewCount() === 0 && Store.getLogs().length === 0;
        }""")
        assert page.evaluate("""async () => {
          const before = await VFVault.cloudState();
          Store.setSettings({newPerDay:40});
          const expected = await VFVault.cloudState();
          const remote = {epoch:0,revision:6,changes:[
            {revision:6,id:crypto.randomUUID(),patch:{settings:{newPerDay:36}}}
          ]};
          for (const fence of [before.op, expected.op]) {
            try { await VFVault.applyCloud(remote, fence); return false; }
            catch (e) { if (e.status !== 409) throw e; }
          }
          await VFVault.applyCloud(remote, expected.op, true);
          return Store.getSettings().newPerDay === 36 &&
            (await VFVault.checkpoint()).data.settings.newPerDay === 40;
        }""")
        print("PASS failed batch rollback, stale fences, and confirmed discard with pending checkpoint")

        assert page.evaluate("""async () => {
          const s = await VFVault.cloudState();
          const data = VFVault.empty();
          const at = Date.parse('2026-01-01T00:00:00Z');
          data.logs = Array.from({length:20001}, (_, i) => ({
            card_id:'w-1',reviewed_at:at+i,grade:3,eventId:crypto.randomUUID()
          }));
          data.reviewCount = data.logs.length;
          VFVault.reconcile(s.op, data, s.revision, true, 'replace', true, null);
          const start = await VFVault.cloudState();
          const op = start.ops[0];
          if (!start.restoring || op.kind !== 'restore' || op.base !== 6) return false;
          await VFVault.markSent([op.id], 1);
          const acknowledged = await VFVault.cloudState();
          return acknowledged.restoring && acknowledged.epoch === 0 &&
            acknowledged.pending === 1 && !acknowledged.ops.length &&
            VFVault.backup().data.logs.length === 20001;
        }""")
        reload_vault(page, url)
        assert page.evaluate("""async () => {
          const s = await VFVault.cloudState();
          const conn = await new Promise((ok, no) => {
            const req = indexedDB.open('vf-astra-study-1-cloud');
            req.onsuccess = () => ok(req.result);
            req.onerror = () => no(req.error);
          });
          const restore = await new Promise((ok, no) => {
            const req = conn.transaction('rows').objectStore('rows').getAll(
              IDBKeyRange.bound([s.owner,'outbox'],[s.owner,'outbox',[]]));
            req.onsuccess = () => ok(req.result[0].op);
            req.onerror = () => no(req.error);
          });
          conn.close();
          if (!s.restoring || s.epoch !== 0 || s.ops.length) return false;
          await VFVault.applyCloud({epoch:1,revision:7,changes:[
            {id:restore.id,revision:7,patch:{replace:restore.data}}
          ]}, s.op);
          return !(await VFVault.cloudState()).restoring && VFVault.backup().data.reviewCount === 20001;
        }""")
        cost = page.evaluate("""async () => {
          const writes = [];
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function(value, key) {
            writes.push([key, JSON.stringify(value).length]);
            return put.call(this, value, key);
          };
          const now = Date.now();
          let id;
          try {
            VFVault.batch(() => {
              id = VFVault.command({kind:'answer',at:now,cardId:'w-1',grade:3});
              Store.setCard('w-1',{state:'review',reps:1});
              Store.addLog({card_id:'w-1',reviewed_at:now,grade:3}, id);
              Store.incDaily('new', now);
            });
            await VFVault.settled();
          } finally { IDBObjectStore.prototype.put = put; }
          return {writes:writes.length,bytes:writes.reduce((total, row)=>total+row[1],0),
            reviewCount:Store.getReviewCount(), logMatches:Store.getLogs().at(-1).eventId === id};
        }""")
        assert cost["writes"] <= 7 and cost["bytes"] < 4096, cost
        assert cost["reviewCount"] == 20002 and cost["logMatches"], cost
        print("PASS 20,001-log restore, sent restart, and one answer writes " + json.dumps(cost))

        failed = page.evaluate("""async () => {
          const at = Date.now();
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function(value, key) {
            if (key[1] === 'outbox') throw new DOMException('mock quota', 'QuotaExceededError');
            return put.call(this, value, key);
          };
          try {
            VFVault.batch(() => {
              const id = VFVault.command({kind:'answer',at,cardId:'w-1',grade:3});
              Store.setCard('w-1',{state:'review',reps:2});
              Store.addLog({card_id:'w-1',reviewed_at:at,grade:3}, id);
            });
            await VFVault.settled();
            return false;
          } catch (e) { return e.name === 'QuotaExceededError'; }
          finally { IDBObjectStore.prototype.put = put; }
        }""")
        assert failed
        reload_vault(page, url)
        assert page.evaluate("""async () => (await VFVault.cloudState()).pending === 1 &&
          Store.getCard('w-1').reps === 1 && VFVault.backup().data.logs.length === 20002""")
        print("PASS quota-style write failure rolls back earlier IndexedDB requests")

        assert page.evaluate("""async () => {
          const s = await VFVault.cloudState();
          const own = s.ops[0];
          const remote = crypto.randomUUID();
          const at = own.at - 1;
          const changes = [
            {revision:s.revision + 1,id:remote,patch:{
              cards:{'w-2':{state:'review',reps:1}},reviewCount:20002,
              log:{card_id:'w-2',reviewed_at:at,grade:2,eventId:remote}
            }},
            {revision:s.revision + 2,id:own.id,patch:{
              cards:{'w-1':{state:'review',reps:1}},reviewCount:20003,
              log:{card_id:'w-1',reviewed_at:own.at,grade:3,eventId:own.id}
            }}
          ];
          await VFVault.applyCloud({epoch:s.epoch,revision:s.revision + 2,changes}, s.op);
          return Store.getReviewCount() === 20003 && Store.getLogs().slice(-2).map(log => log.eventId).join() ===
            [remote, own.id].join() && !(await VFVault.cloudState()).dirty;
        }""")
        reload_vault(page, url)
        assert page.evaluate("""() => Store.getReviewCount() === 20003 &&
          VFVault.backup().data.logs.length === 20003 && Store.getCard('w-2').reps === 1""")
        assert page.evaluate("""() => {
          window.__VFApp = {DATA:{wordsFull:[{no:1,id:'w-1'}, {no:2,id:'wf-2'}]}};
          const blank = VFVault.empty();
          blank.cards = {'wf-1':{state:'review',last_review:42}, 'wf-2':{state:'review'}};
          blank.seen = {'wf-1':42};
          blank.logs = [{card_id:'wf-1',reviewed_at:42,grade:3}];
          blank.reviewCount = 1;
          const canonical = Store.canonicalCloudBackup(blank);
          return canonical.cards['w-1'].last_review === 42 && canonical.cards['wf-2'].state === 'review' &&
            canonical.seen['w-1'] === 42 && canonical.logs[0].card_id === 'w-1' && blank.cards['wf-1'].state === 'review';
        }""")
        print("PASS own plus remote accepted answer reconciliation and explicit recovery ID normalization")

        reload_vault(page, url, OTHER)
        assert page.evaluate("""async () => !(await VFVault.cloudState()).dirty &&
          Store.getCard('w-1') === null && Store.getReviewCount() === 0""")
        second = ctx.new_page()
        second.goto(url)
        locked = second.evaluate("""async uid => {
          try { await VFVault.open({uid}, true); return null; }
          catch (e) { return e.message; }
        }""", OWNER)
        assert locked and '別のタブ' in locked, locked
        second.close()
        page.goto("about:blank")
        open_vault(page, url, owner=None, cloud=False, tester=True)
        assert page.evaluate("""async () => {
          Store.setSettings({newPerDay:44});
          await VFVault.settled();
          return !VFVault.cloud && VFVault.backup().owner === 'tester' &&
            VFVault.backup().data.settings.newPerDay === 44 && Store.getReviewCount() === 0;
        }""")
        assert not errors, errors
        print("PASS account namespace, sole writer, and tester isolation")


with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        with sync_playwright() as api:
            browser = api.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN", "/usr/bin/chromium"))
            print(f"Chromium {browser.version}")
            run(browser, f"http://127.0.0.1:{server.server_port}")
            browser.close()
    finally:
        server.shutdown()
