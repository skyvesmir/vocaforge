"""Exercise the generated normal shell in an isolated Chromium profile on loopback."""
import argparse
from collections import Counter
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import threading
import time
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


parser = argparse.ArgumentParser()
parser.add_argument("dist", type=Path)
parser.add_argument("--chromium", default="/usr/bin/chromium")
args = parser.parse_args()
dist = args.dist.resolve()
worker = (dist / "sw.js").read_bytes()
shell = (dist / "astra-offline-shell.txt").read_bytes()
script_path = "/static/astra-offline.js"
script = (dist / script_path[1:]).read_bytes()
changed = script + b"\nwindow.testOfflineRelease = 2;\n"
revision = re.search(rb'\("([a-f0-9]{64})",\s*"/astra-offline-shell.txt"', worker)[1]
updated = worker.replace(revision, b"8" * 64).replace(
    sha256(script).hexdigest().encode(), sha256(changed).hexdigest().encode()
)
assert updated != worker and sha256(changed).hexdigest().encode() in updated
state = {"release": 1, "corrupt": False}
requests = Counter()


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        requests[(path, self.headers.get("Cookie", ""))] += 1
        content_type = "application/octet-stream"
        if path == "/":
            body, content_type = shell, "text/html; charset=utf-8"
        elif path == "/astra-offline-shell.txt":
            body, content_type = shell, "text/plain; charset=utf-8"
        elif path == "/sw.js":
            body = worker if state["release"] == 1 else updated
            content_type = "text/javascript"
        elif path == "/astra/session":
            body, content_type = b'{"enabled":false,"fixture":false,"user":null}', "application/json"
        elif path == "/astra/login":
            body, content_type = b"test-auth-live", "text/plain"
        elif path.startswith("/static/"):
            target = (dist / path[1:]).resolve()
            if not target.is_relative_to(dist / "static") or not target.is_file():
                self.send_error(404)
                return
            body = target.read_bytes()
            if path == script_path and state["release"] == 2:
                body = changed if not state["corrupt"] else b"broken candidate"
            if path.endswith(".js"):
                content_type = "text/javascript"
            if path.endswith(".css"):
                content_type = "text/css"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *_):
        pass


def update(page, expected):
    result = page.evaluate("""async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      const result = new Promise(resolve => registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        worker.addEventListener('statechange', () => {
          if (['installed', 'redundant'].includes(worker.state)) resolve(worker.state);
        });
      }, {once: true}));
      await registration.update();
      return await Promise.race([result, new Promise(resolve => setTimeout(() => resolve('timeout'), 15000))]);
    }""")
    assert result == expected, result


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
origin = f"http://127.0.0.1:{server.server_port}"
try:
    with sync_playwright() as playwright, TemporaryDirectory(prefix="vf-offline-") as profile:
        def launch_context():
            return playwright.chromium.launch_persistent_context(
                profile, executable_path=args.chromium, args=["--no-sandbox"]
            )

        context = launch_context()
        context.add_cookies([{"name": "fixture", "value": "test", "url": origin}])
        page = context.pages[0]
        page.goto(origin + "/", wait_until="domcontentloaded")
        page.wait_for_function("document.documentElement.dataset.vfOffline === 'ready'", timeout=90000)
        assert page.evaluate("navigator.serviceWorker.controller === null")
        keys = page.evaluate("""async () => {
          const [name] = await caches.keys();
          return (await (await caches.open(name)).keys()).map(item => new URL(item.url).pathname);
        }""")
        assert "/static/data/words_full.json" in keys and "/static/data/phrases_full.json" in keys
        assert "/static/data/words_leap.json" in keys and "/static/data/etym_links.json" in keys
        assert "/astra-offline-shell.txt" in keys and all(
            key.startswith("/static/") or key == "/astra-offline-shell.txt" for key in keys
        )
        assert requests[("/astra-offline-shell.txt", "fixture=test")] == 0
        assert requests[("/astra-offline-shell.txt", "")] == 1
        print(f"Initial installation verified {len(keys)} public resources and omitted credentials")

        page.reload(wait_until="domcontentloaded")
        assert page.evaluate("Boolean(navigator.serviceWorker.controller)")
        assert page.evaluate("fetch('/astra/login', {cache:'no-store'}).then(r => r.text())") == "test-auth-live"
        assert requests[("/astra/login", "fixture=test")] == 1
        context.set_offline(True)
        page.close()
        page = context.new_page()
        assert page.goto(origin + "/?offline=1", wait_until="domcontentloaded").status == 200
        assert page.evaluate("fetch('/static/data/meta.json').then(r => r.json()).then(Boolean)")
        assert page.evaluate("fetch('/astra/login').then(() => false, () => true)")
        assert page.evaluate("typeof window.testOfflineRelease") == "undefined"
        context.set_offline(False)
        print("Offline new-page navigation loaded the original shell and vocabulary while auth failed closed")

        state.update(release=2, corrupt=True)
        update(page, "redundant")
        assert len(page.evaluate("caches.keys()")) == 1
        context.set_offline(True)
        assert page.reload(wait_until="domcontentloaded").status == 200
        assert page.evaluate("typeof window.testOfflineRelease") == "undefined"
        context.set_offline(False)

        state.update(corrupt=False)
        before = sum(count for (path, _), count in requests.items() if path.startswith("/static/"))
        update(page, "installed")
        after = sum(count for (path, _), count in requests.items() if path.startswith("/static/"))
        assert after - before == 1, (before, after)
        assert page.evaluate("typeof window.testOfflineRelease") == "undefined"
        assert len(page.evaluate("caches.keys()")) == 2
        page.close()
        for _ in range(10):
            time.sleep(0.1)
            page = context.new_page()
            assert page.goto(origin + "/", wait_until="domcontentloaded").status == 200
            if page.evaluate("window.testOfflineRelease === 2"):
                break
            page.close()
        else:
            raise AssertionError("The waiting release did not activate")
        assert len(page.evaluate("caches.keys()")) == 1
        print("A corrupt update preserved the old release. Retrying fetched only the changed asset and activated after the old page closed")
        context.close()

        offline_context = launch_context()
        offline_context.set_offline(True)
        page = offline_context.pages[0]
        assert page.goto(origin + "/", wait_until="domcontentloaded").status == 200
        assert page.evaluate("window.testOfflineRelease") == 2
        assert page.evaluate("fetch('/static/data/words_leap.json').then(r => r.json()).then(x => x.ids.length > 0)")
        assert page.evaluate("fetch('/astra/session').then(() => false, () => true)")
        offline_context.close()
        print("Restarted the browser offline with the same persistent profile and booted the updated shell")
finally:
    server.shutdown()
    server.server_close()
