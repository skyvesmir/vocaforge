import { createHash } from 'node:crypto';
import { openRelease } from './release.mjs';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createAuth } from './astra-auth.mjs';
import { copySnapshots, openSnapshots } from './astra-db.mjs';

const maxBody = 32 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const defaultDist = fileURLToPath(new URL('../dist', import.meta.url));
const types = new Map([
  ['.avif', 'image/avif'],
  ['.css', 'text/css; charset=utf-8'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.mp3', 'audio/mpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.wasm', 'application/wasm'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.txt', 'text/plain; charset=utf-8']
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function redirect(res, location, cookies) {
  res.writeHead(303, { Location: location, 'Set-Cookie': cookies });
  res.end();
}

function hasKeys(body, needed, optional = []) {
  return body && typeof body === 'object' && !Array.isArray(body) &&
    needed.every((key) => Object.hasOwn(body, key)) &&
    Object.keys(body).every((key) => needed.includes(key) || optional.includes(key));
}

function requireMutation(req, origin) {
  const fetchSite = req.headers['sec-fetch-site'];
  if ((req.headers.origin && req.headers.origin !== origin) ||
      (fetchSite && fetchSite !== 'same-origin') || req.headers['x-vf'] !== '1') {
    throw new HttpError(403, 'request-origin');
  }
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(req.headers['content-type'] ?? '') ||
      (req.headers['content-encoding'] && req.headers['content-encoding'] !== 'identity')) {
    throw new HttpError(415, 'content-type');
  }
}

async function jsonBody(req) {
  if (Number(req.headers['content-length']) > maxBody) throw new HttpError(413, 'body-too-large');
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBody) throw new HttpError(413, 'body-too-large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks, bytes);
  try {
    return { raw, body: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)) };
  } catch {
    throw new HttpError(400, 'invalid-json');
  }
}

function checkOwner(auth, req, owner) {
  const user = auth.session(req);
  if (!user) throw new HttpError(401, 'authentication-required');
  if (owner !== user.uid) throw new HttpError(403, 'owner-mismatch');
}

function snapshotJSON(res, owner, { revision, data, lastOp, lastReplace, lastReplaceOp }) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end('{"owner":' + JSON.stringify(owner) + ',"revision":' + revision + ',"lastOp":' +
    JSON.stringify(lastOp) + ',"lastReplace":' + lastReplace + ',"lastReplaceOp":' + JSON.stringify(lastReplaceOp) +
    ',"serverTime":' + Date.now() + ',"data":' + data + '}');
}

function api(auth, store, origin) {
  return async function handle(req, res, url) {
    const { pathname, searchParams } = url;
    const method = req.method;
    if (pathname === '/astra/session' && method === 'GET') {
      return json(res, 200, { user: auth.session(req), enabled: auth.enabled, fixture: auth.fixture });
    }
    if (pathname === '/astra/login' && method === 'GET' && auth.google) {
      const login = auth.begin(req);
      if (!login) throw new HttpError(503, 'login-capacity');
      return redirect(res, login.target, [login.cookie]);
    }
    if (pathname === '/astra/callback' && method === 'GET' && auth.google) {
      let cookie;
      try {
        cookie = await auth.finish(req, searchParams);
      } catch {
        throw new HttpError(401, 'login-failed');
      }
      if (!cookie) throw new HttpError(401, 'login-failed');
      return redirect(res, '/', [auth.discardLogin(), cookie]);
    }
    if (pathname === '/astra/snapshot' && method === 'GET') {
      const owners = searchParams.getAll('owner');
      if (owners.length !== 1) throw new HttpError(400, 'invalid-owner');
      checkOwner(auth, req, owners[0]);
      return snapshotJSON(res, owners[0], store.get(owners[0]));
    }

    if (pathname === '/astra/fixture' && method === 'POST' && auth.fixture) {
      requireMutation(req, origin);
      const { body } = await jsonBody(req);
      const user = hasKeys(body, ['uid']) ? auth.fixtureUser(body.uid) : undefined;
      if (!user) throw new HttpError(400, 'invalid-fixture');
      const cookie = auth.grant(req, user);
      if (!cookie) throw new HttpError(503, 'session-capacity');
      res.setHeader('Set-Cookie', cookie);
      return json(res, 200, { user });
    }
    if (pathname === '/astra/logout' && method === 'POST') {
      requireMutation(req, origin);
      const { body } = await jsonBody(req);
      if (!hasKeys(body, ['owner'])) throw new HttpError(400, 'invalid-logout');
      checkOwner(auth, req, body.owner);
      res.setHeader('Set-Cookie', auth.revoke(req));
      return json(res, 200, { user: null });
    }
    if (pathname === '/astra/snapshot' && method === 'PUT') {
      requireMutation(req, origin);
      if (!auth.session(req)) throw new HttpError(401, 'authentication-required');
      const { raw, body } = await jsonBody(req);
      if (!hasKeys(body, ['owner', 'base', 'op', 'data'], ['mode'])) {
        throw new HttpError(400, 'invalid-write');
      }
      const { owner, base, op, data, mode } = body;
      checkOwner(auth, req, owner);
      if (!Number.isSafeInteger(base) || base < 0 || typeof op !== 'string' || !uuid.test(op) ||
          (mode !== undefined && mode !== 'merge' && mode !== 'replace')) {
        throw new HttpError(400, 'invalid-write');
      }
      const fingerprint = createHash('sha256').update(raw).digest();
      const result = store.put(owner, base, op, data, fingerprint, mode);
      if (result.status === 400) throw new HttpError(400, 'invalid-snapshot');
      if (result.status === 422) return json(res, 422, { error: result.error });
      if (result.status === 409) return json(res, 409, { error: 'stale', owner, revision: result.revision });
      return json(res, 200, { owner, revision: result.revision, op });
    }
    throw new HttpError(404, 'not-found');
  };
}

async function staticHandler(dist) {
  const release = await openRelease(dist);
  const { default: worker } = await import(pathToFileURL(release.entry).href + '?sha=' + release.worker);
  if (!worker || typeof worker.fetch !== 'function') throw new Error('invalid built Hono worker');

  const marker = await worker.fetch(new Request('http://127.0.0.1/api/health'));
  const health = marker.ok ? await marker.json() : null;
  if (health?.protocol !== 1 || typeof health.tester !== 'boolean') {
    throw new Error('Astra build protocol marker is missing or incompatible');
  }

  async function handle(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(404, 'not-found');
    if (url.pathname === '/' || url.pathname === '/api/health') {
      const response = await worker.fetch(new Request(url, { method: req.method }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
      return;
    }
    if (!url.pathname.startsWith('/static/')) throw new HttpError(404, 'not-found');
    let name;
    try { name = decodeURIComponent(url.pathname.slice('/static/'.length)); }
    catch { throw new HttpError(404, 'not-found'); }
    const bytes = release.assets.get(name);
    if (!bytes) throw new HttpError(404, 'not-found');
    res.writeHead(200, {
      'Content-Type': types.get(extname(name)) ?? 'application/octet-stream',
      'Content-Length': bytes.length
    });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  }
  return { handle, tester: health.tester };
}

export async function serve({ db, dist = defaultDist, port = 8788, fixture = false, publicOrigin, oauth }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('invalid port');
  if (fixture && (publicOrigin || oauth)) throw new Error('fixture mode requires a loopback-only origin');
  if (oauth && (!publicOrigin || !oauth.clientId || !oauth.clientSecret)) {
    throw new Error('OAuth requires explicit public origin, client ID and client secret');
  }
  let origin;
  if (publicOrigin) {
    origin = new URL(publicOrigin);
    if (origin.href !== origin.origin + '/' || origin.protocol !== 'https:' ||
        origin.username || origin.password || origin.hostname === 'localhost' ||
        origin.hostname === '127.0.0.1' || origin.hostname === '[::1]') {
      throw new Error('public origin must be a separate HTTPS origin without a path');
    }
  }
  const files = await staticHandler(dist);
  if (files.tester && (fixture || oauth || publicOrigin || db)) {
    throw new Error('tester build requires no database, fixture or public origin');
  }
  if (!files.tester && !db) throw new Error('normal build requires --db FILE');
  const store = files.tester ? null : openSnapshots(db, fixture ? 'fixture' : oauth ? 'google' : 'local');
  let handleAPI;
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 15_000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    try {
      if (req.headers.host !== origin.host || !req.url?.startsWith('/') || req.url.startsWith('//')) {
        throw new HttpError(421, 'host-mismatch');
      }
      const url = new URL(req.url, origin);
      if (url.origin !== origin.origin) throw new HttpError(421, 'host-mismatch');
      if (url.pathname === '/astra' || url.pathname.startsWith('/astra/')) {
        if (files.tester) throw new HttpError(404, 'not-found');
        await handleAPI(req, res, url);
      } else {
        await files.handle(req, res, url);
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        if (!res.destroyed) res.destroy();
        return;
      }
      if (!req.readableEnded && (req.method === 'PUT' || req.method === 'POST')) {
        res.setHeader('Connection', 'close');
      }
      if (error instanceof HttpError) return json(res, error.status, { error: error.message });
      if (error.code === 'ERR_SQLITE_ERROR' && (error.errcode & 255) === 5) {
        return json(res, 503, { error: 'database-busy' });
      }
      console.error('Astra request failed', error.code ?? error.name);
      return json(res, 500, { error: 'internal' });
    }
  });
  server.once('close', () => store?.close());
  try {
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', fail);
        origin ??= new URL('http://127.0.0.1:' + server.address().port);
        if (store) handleAPI = api(createAuth(origin, { fixture, oauth }), store, origin.origin);
        done();
      });
    });
  } catch (error) {
    store?.close();
    throw error;
  }
  return { server, origin: origin.origin };
}

async function cli() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'backup' || command === 'restore') {
    if (args.length !== 2) throw new Error('usage: astra-gateway.mjs backup|restore SOURCE DESTINATION');
    await copySnapshots(...args);
    console.log('Astra SQLite copy verified and saved');
    return;
  }
  const { values } = parseArgs({
    args: command === 'serve' ? args : [command, ...args].filter(Boolean),
    options: {
      db: { type: 'string' },
      dist: { type: 'string' },
      port: { type: 'string' },
      fixture: { type: 'boolean' }
    }
  });
  const clientId = process.env.ASTRA_GOOGLE_CLIENT_ID;
  const clientSecret = process.env.ASTRA_GOOGLE_CLIENT_SECRET;
  const { server, origin } = await serve({
    ...values,
    port: values.port === undefined ? undefined : Number(values.port),
    publicOrigin: process.env.ASTRA_PUBLIC_ORIGIN,
    oauth: clientId || clientSecret ? { clientId, clientSecret } : undefined
  });
  console.log('Astra listening at ' + origin);
  process.on('SIGINT', () => server.close());
  process.on('SIGTERM', () => server.close());
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  cli().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
