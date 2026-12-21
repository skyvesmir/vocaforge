import { seal } from '../server/release.mjs';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../server/astra-gateway.mjs';

const directory = await mkdtemp(join(tmpdir(), 'astra-google-'));
const publicOrigin = 'https://vocaforge.example.invalid';
const clientId = 'synthetic-client';
const clientSecret = 'synthetic-secret';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key', alg: 'RS256', use: 'sig' };
const network = globalThis.fetch;
const flows = new Map();
let service;
let exchanges = 0;
let keyReads = 0;

function token(claims, signatureValid) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const prefix = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode(claims);
  const signature = sign('RSA-SHA256', Buffer.from(prefix), privateKey);
  if (!signatureValid) signature[0] ^= 1;
  return prefix + '.' + signature.toString('base64url');
}

// Stub every outbound fetch performed by the adapter. Even unexpected URLs
// throw locally. Requests to the gateway itself use node:http.
globalThis.fetch = async (url, options) => {
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
    keyReads++;
    return Response.json({ keys: [jwk] });
  }
  assert.equal(url, 'https://oauth2.googleapis.com/token');
  assert.equal(options.method, 'POST');
  const params = options.body;
  assert.equal(params.get('grant_type'), 'authorization_code');
  assert.equal(params.get('client_id'), clientId);
  assert.equal(params.get('client_secret'), clientSecret);
  assert.equal(params.get('redirect_uri'), publicOrigin + '/astra/callback');
  const flow = flows.get(params.get('code'));
  assert.ok(flow);
  assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'),
    flow.target.searchParams.get('code_challenge'));
  exchanges++;
  await flow.gate;
  const now = Math.floor(Date.now() / 1000);
  return Response.json({ id_token: token({
    iss: 'https://accounts.google.com', aud: clientId, exp: now + 300, iat: now,
    nonce: flow.target.searchParams.get('nonce'), sub: '123456789',
    email_verified: true, email: 'test@example.invalid', name: 'Synthetic Name',
    ...flow.claims
  }, flow.signatureValid) });
};

function cookieLine(response, name) {
  const line = response.headers.getSetCookie().find(value => value.startsWith(name + '='));
  assert.match(line, /; Path=\/; HttpOnly; SameSite=Lax; Secure$/);
  return line.split(';')[0];
}

async function gateway(path, { status = 200, cookie, data, method = 'GET' } = {}) {
  const endpoint = new URL(path, 'http://127.0.0.1:' + service.server.address().port);
  const headers = { Host: new URL(publicOrigin).host };
  if (cookie) headers.Cookie = cookie;
  if (data) Object.assign(headers, { 'Content-Type': 'application/json', 'X-VF': '1', Origin: publicOrigin });
  return new Promise((done, fail) => {
    const req = httpRequest(endpoint, { method, headers }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', fail);
      res.on('end', () => {
        try {
          assert.equal(res.statusCode, status, method + ' ' + path);
          const received = new Headers();
          for (let i = 0; i < res.rawHeaders.length; i += 2) {
            received.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
          }
          done(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: received }));
        } catch (error) {
          fail(error);
        }
      });
    });
    req.setTimeout(15_000, () => req.destroy(new Error('gateway request timed out')));
    req.on('error', fail);
    req.end(data && JSON.stringify(data));
  });
}

async function begin({ claims = {}, signatureValid = true, session, gate } = {}) {
  const response = await gateway('/astra/login', { status: 303, cookie: session });
  const target = new URL(response.headers.get('location'));
  assert.equal(target.origin + target.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(target.searchParams.get('redirect_uri'), publicOrigin + '/astra/callback');
  assert.equal(target.searchParams.get('client_id'), clientId);
  assert.equal(target.searchParams.get('response_type'), 'code');
  assert.equal(target.searchParams.get('scope'), 'openid email profile');
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
  for (const key of ['state', 'nonce', 'code_challenge']) assert.match(target.searchParams.get(key), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(new Set(['state', 'nonce', 'code_challenge'].map(key => target.searchParams.get(key))).size, 3);
  const code = 'synthetic-' + flows.size;
  const flow = {
    code, target, claims, signatureValid, gate,
    cookie: [cookieLine(response, '__Host-vf_astra_login'), session].filter(Boolean).join('; '),
    state: target.searchParams.get('state')
  };
  flows.set(code, flow);
  return flow;
}

function callback(flow, status, state = flow.state, suffix = '') {
  const query = new URLSearchParams({ state, code: flow.code });
  return gateway('/astra/callback?' + query + suffix, { cookie: flow.cookie, status });
}

try {
  await mkdir(join(directory, 'static'));
  await writeFile(join(directory, '_worker.js'),
    'export default { fetch() { return Response.json({ tester: false, protocol: 1 }); } };');
  await seal(directory);
  service = await serve({ dist: directory, port: 0, db: join(directory, 'google.sqlite'), publicOrigin,
    oauth: { clientId, clientSecret } });
  assert.deepEqual(await (await gateway('/astra/session')).json(), { user: null, enabled: true, fixture: false });
  await gateway('/astra/fixture', { method: 'POST', data: { uid: 'alice' }, status: 404 });

  const valid = await begin();
  assert.equal((await callback(valid, 401, 'wrong-state')).headers.get('set-cookie'), null);
  await callback(valid, 401, valid.state, '&state=' + valid.state);
  await callback(valid, 401, valid.state, '&code=' + valid.code);
  await callback(valid, 401, valid.state, '&error=access_denied');
  assert.equal(exchanges, 0);
  const result = await callback(valid, 303);
  assert.equal(result.headers.get('location'), '/');
  const session = cookieLine(result, '__Host-vf_astra');
  assert.match(result.headers.getSetCookie().find(value => value.startsWith('__Host-vf_astra_login=')), /Max-Age=0/);
  const { user } = await (await gateway('/astra/session', { cookie: session })).json();
  assert.deepEqual(user, { uid: 'google:123456789', name: 'Synthetic Name', email: 'test@example.invalid' });
  await gateway('/astra/snapshot?owner=' + encodeURIComponent(user.uid), { cookie: session });
  await gateway('/astra/snapshot?owner=alice', { cookie: session, status: 403 });
  await callback(valid, 401);
  assert.equal(exchanges, 1);
  assert.equal(keyReads, 1);
  console.log('PASS loopback Google login handshake using synthetic provider, PKCE, nonce, state, duplicate callback checks, secure cookie and owner restrictions');

  for (const bad of [
    { claims: { nonce: 'unrelated' } }, { claims: { iss: 'https://fake.example.invalid' } },
    { claims: { aud: 'other-audience' } }, { claims: { azp: 'other-authorized-party' } },
    { claims: { sub: 'invalid-subject' } }, { claims: { email_verified: false } },
    { claims: { exp: Math.floor(Date.now() / 1000) - 1 } }, { claims: { iat: 0 } },
    { signatureValid: false }
  ]) {
    const flow = await begin(bad);
    await callback(flow, 401);
  }
  assert.equal(exchanges, 10);
  assert.equal(keyReads, 1);
  console.log('PASS JWT claim, signature, expiration and audience rejection using locally signed synthetic tokens');

  let release;
  const gate = new Promise(done => { release = done; });
  const pending = await begin({ session, gate });
  const previousExchanges = exchanges;
  const login = callback(pending, 401);
  // Wait until the stub has actually begun exchanging the callback.
  try {
    for (let i = 0; i < 500 && exchanges === previousExchanges; i++) {
      await new Promise(done => setTimeout(done, 2));
    }
    assert.equal(exchanges, previousExchanges + 1);
    await callback(pending, 401);
    await gateway('/astra/logout', { method: 'POST', status: 403, data: { owner: 'alice' }, cookie: pending.cookie });
    await gateway('/astra/logout', { method: 'POST', data: { owner: user.uid }, cookie: pending.cookie });
  } finally {
    release();
  }
  await login;
  assert.equal((await (await gateway('/astra/session', { cookie: session })).json()).user, null);
  console.log('PASS concurrent callback replay and pending callback invalidation when the active owner logs out');
} finally {
  globalThis.fetch = network;
  if (service) await new Promise((done, fail) => service.server.close(error => error ? fail(error) : done()));
  await rm(directory, { recursive: true, force: true });
}
