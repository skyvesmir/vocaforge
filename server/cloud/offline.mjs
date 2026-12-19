export const offlineShell = '/astra-offline-shell.txt';

export function offlineWorkerSource({ version, files }) {
  return `(${runOfflineWorker.toString()})(${JSON.stringify(version)}, ${JSON.stringify(offlineShell)}, ${JSON.stringify(files)});\n`;
}

function runOfflineWorker(version, shell, files) {
  const prefix = 'vf-astra-shell-';
  const name = prefix + version;
  const origin = self.location.origin;
  const entries = new Map(files.map(([path, digest, type]) => [path, { digest, type }]));
  const key = (path, digest) => `${origin}${path}?vf_integrity=${digest}`;

  async function download(path, { digest, type }, cacheMode) {
    const response = await fetch(origin + path, {
      cache: cacheMode, credentials: 'omit', redirect: 'error', mode: 'same-origin',
      signal: AbortSignal.timeout(30000)
    });
    if (response.status !== 200) return null;
    const bytes = await response.arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    const actual = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    if (actual !== digest) return null;
    return new Response(bytes, { headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' } });
  }

  async function verified(path, entry) {
    // Reuse HTTP-cache bytes when possible, and bypass stale bytes on mismatch.
    const response = await download(path, entry, 'force-cache') || await download(path, entry, 'reload');
    if (!response) throw new Error(`Missing or mixed offline asset ${path}`);
    return response;
  }

  async function install() {
    const previous = (await caches.keys()).filter(item => item.startsWith(prefix) && item !== name);
    const cache = await caches.open(name);
    try {
      // Bound parallel downloads and settle each batch before cleanup on failure.
      for (let start = 0; start < files.length; start += 8) {
        const batch = await Promise.allSettled(files.slice(start, start + 8).map(async ([path, digest]) => {
          const request = key(path, digest);
          if (await cache.match(request)) return;
          for (const old of previous) {
            const reusable = await caches.match(request, { cacheName: old });
            if (reusable) {
              await cache.put(request, reusable);
              return;
            }
          }
          await cache.put(request, await verified(path, entries.get(path)));
        }));
        const failed = batch.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
      }
    } catch (error) {
      await caches.delete(name);
      throw error;
    }
  }

  self.addEventListener('install', event => event.waitUntil(install()));
  // Let the browser keep existing clients on their current release until they close.
  self.addEventListener('activate', event => event.waitUntil((async () => {
    const old = (await caches.keys()).filter(item => item.startsWith(prefix) && item !== name);
    await Promise.allSettled(old.map(item => caches.delete(item)));
  })()));

  async function serve(path, entry) {
    const cache = await caches.open(name);
    const request = key(path, entry.digest);
    const cached = await cache.match(request);
    if (cached) return cached;
    const recovered = await verified(path, entry);
    try { await cache.put(request, recovered.clone()); } catch { /* storage may be full */ }
    return recovered;
  }

  self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== origin) return;
    const isHome = request.mode === 'navigate' && url.pathname === '/';
    const path = isHome ? shell : url.pathname;
    if (!isHome && !path.startsWith('/static/')) return;
    const entry = entries.get(path);
    if (!entry) return;
    event.respondWith(serve(path, entry).catch(() => {
      if (!isHome) return Response.error();
      return new Response('オフライン用のデータを読み込めません。接続を確認してから再読み込みしてください。', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }));
  });
}
