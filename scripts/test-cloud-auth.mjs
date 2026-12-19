import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createAuth } from '../server/cloud/auth.mjs';

const origin = 'https://app.example';
const url = 'https://supabase.example';
const key = 'sb_publishable_fixture';
const alice = { id: '96a52b06-bda3-425d-8eea-591aec64d4d5', email: 'alice@example.invalid' };
const bob = { id: '3162672d-59f2-446a-a137-2f5c2144b2b3', email: 'bob@example.invalid' };
const viewer = (user) => ({ uid: user.id, email: user.email });

function browser() {
  const values = new Map();
  return {
    values,
    save(result) {
      for (const cookie of result.headers.getSetCookie()) {
        const [pair, ...attributes] = cookie.split('; ');
        assert.ok(attributes.includes('Secure'));
        assert.ok(attributes.includes('Path=/'));
        assert.ok(attributes.includes('HttpOnly'));
        assert.ok(attributes.includes('SameSite=Lax'));
        assert.ok(attributes.some((value) => /^Max-Age=\d+$/.test(value)));
        assert.ok(!attributes.some((value) => value.toLowerCase().startsWith('domain=')));
        const [name, value] = pair.split('=');
        assert.match(name, /^__Host-/);
        if (attributes.includes('Max-Age=0')) values.delete(name);
        else values.set(name, value);
      }
    },
    request(path, { method = 'GET', body } = {}) {
      const headers = new Headers({ Cookie: [...values].map(([name, value]) => name + '=' + value).join('; ') });
      if (body) {
        headers.set('Content-Type', 'application/json');
        headers.set('X-VF', '1');
        headers.set('Origin', origin);
      }
      return new Request(new URL(path, origin), { method, headers, body: body && JSON.stringify(body) });
    }
  };
}

function setup() {
  const accessUsers = new Map();
  const refreshUsers = new Map();
  const codes = new Map();
  const calls = [];
  let next = 0;
  let unavailable = false;
  let refreshedAs = null;
  let refreshAccessAs = null;
  let logoutUnavailable = false;

  function issue(user, accessUser = user) {
    next += 1;
    const access = 'fake.access.token' + next;
    const refresh = 'mock_refresh_' + next;
    accessUsers.set(access, accessUser);
    refreshUsers.set(refresh, user);
    return { access_token: access, refresh_token: refresh, user };
  }

  const auth = createAuth({
    url, key, origin,
    async fetchImpl(target, options) {
      assert.equal(new URL(target).origin, url);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal);
      assert.equal(options.headers.get('apikey'), key);
      const endpoint = new URL(target).pathname + new URL(target).search;
      const body = options.body && JSON.parse(options.body);
      const bearer = options.headers.get('authorization');
      calls.push({ endpoint, method: options.method, body });
      if (unavailable) throw new Error('private upstream diagnostic');
      if (endpoint === '/auth/v1/token?grant_type=pkce') {
        assert.equal(options.method, 'POST');
        const record = codes.get(body.auth_code);
        const challenge = createHash('sha256').update(body.code_verifier).digest('base64url');
        if (record?.challenge !== challenge) return Response.json({}, { status: 400 });
        codes.delete(body.auth_code);
        return Response.json(issue(record.user));
      }
      if (endpoint === '/auth/v1/user') {
        assert.equal(options.method, 'GET');
        const user = bearer && accessUsers.get(bearer.slice(7));
        return user ? Response.json(user) : Response.json({}, { status: 401 });
      }
      if (endpoint === '/auth/v1/token?grant_type=refresh_token') {
        assert.equal(options.method, 'POST');
        const stored = refreshUsers.get(body.refresh_token);
        if (!stored) return Response.json({}, { status: 400 });
        refreshUsers.delete(body.refresh_token);
        const user = refreshedAs || stored;
        return Response.json(issue(user, refreshAccessAs || user));
      }
      if (endpoint === '/auth/v1/logout?scope=local') {
        assert.equal(options.method, 'POST');
        assert.ok(bearer?.startsWith('Bearer '));
        if (logoutUnavailable) return Response.json({}, { status: 500 });
        return new Response(null, { status: 204 });
      }
      assert.fail('Unexpected upstream request: ' + endpoint);
    }
  });

  async function login(targetBrowser, user, authCode) {
    const start = await auth.handle(targetBrowser.request('/astra/login?next=https://hostile.example'));
    assert.equal(start.status, 302);
    assert.equal(start.headers.get('cache-control'), 'no-store');
    assert.equal(start.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(start.headers.getSetCookie().length, 1);
    targetBrowser.save(start);
    const target = new URL(start.headers.get('location'));
    assert.equal(target.origin + target.pathname, url + '/auth/v1/authorize');
    assert.equal(target.searchParams.get('provider'), 'google');
    assert.equal(target.searchParams.get('redirect_to'), origin + '/astra/callback');
    assert.equal(target.searchParams.get('code_challenge_method'), 's256');
    assert.match(target.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
    assert.ok(!target.href.includes('hostile.example') && !target.href.includes(key));
    codes.set(authCode, { user, challenge: target.searchParams.get('code_challenge') });
    return auth.handle(targetBrowser.request('/astra/callback?code=' + authCode + '&next=https://hostile.example'));
  }

  return {
    auth, calls, login, codes,
    expire: () => accessUsers.clear(),
    outage: (value) => { unavailable = value; },
    switchRefreshSubject: (value) => { refreshedAs = value; },
    switchAccessSubject: (value) => { refreshAccessAs = value; },
    breakLogout: (value) => { logoutUnavailable = value; }
  };
}

test('Google PKCE exchange, verified session and dedicated callback', async () => {
  const { auth, calls, login } = setup();
  const jar = browser();
  const blank = await auth.handle(jar.request('/astra/session'));
  assert.deepEqual(await blank.json(), { enabled: true, fixture: false, user: null, protocol: 2 });
  assert.equal(calls.length, 0);

  const callback = await login(jar, alice, 'valid_code');
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('location'), origin + '/');
  assert.equal(callback.headers.get('cache-control'), 'no-store');
  assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
  assert.deepEqual(calls.map(({ endpoint }) => endpoint), [
    '/auth/v1/token?grant_type=pkce', '/auth/v1/user'
  ]);
  jar.save(callback);
  const session = await auth.handle(jar.request('/astra/session'));
  assert.deepEqual(await session.json(), { enabled: true, fixture: false, user: viewer(alice), protocol: 2 });
  assert.deepEqual(await auth.verify(jar.request('/astra/pull')), { user: viewer(alice), cookies: [] });
  assert.equal((await auth.handle(jar.request('/astra/callback?code=valid_code'))).status, 401);
  assert.equal((await auth.handle(jar.request('/?code=valid_code'))).status, 404);
});

test('a callback without its matching browser verifier or with ambiguous input fails', async () => {
  const { auth, calls, login } = setup();
  const jar = browser();
  for (const path of [
    '/astra/callback?code=unknown',
    '/astra/callback?code=a&code=b',
    '/astra/callback?code=a&error=access_denied'
  ]) {
    assert.equal((await auth.handle(jar.request(path))).status, 401);
  }
  assert.equal(calls.length, 0);
  assert.equal((await auth.handle(new Request('https://hostile.example/astra/login'))).status, 403);
  assert.equal((await auth.handle(jar.request('/astra/login', { method: 'POST' }))).status, 405);
  assert.equal((await auth.handle(jar.request('/astra/callback?code=secret_code'))).status, 401);

  // A code bound to the first browser's challenge cannot log the second browser in.
  const original = await auth.handle(jar.request('/astra/login'));
  jar.save(original);
  const other = browser();
  await login(other, bob, 'other_code');
  const stolen = await auth.handle(jar.request('/astra/callback?code=other_code'));
  assert.equal(stolen.status, 401);
  assert.equal(stolen.headers.getSetCookie().length, 0);
});

test('expired access gets a rotation verified against the same Supabase user', async () => {
  const { auth, calls, expire, login } = setup();
  const jar = browser();
  jar.save(await login(jar, alice, 'initial_code'));
  expire();
  const pastCalls = calls.length;
  const session = await auth.handle(jar.request('/astra/session'));
  assert.equal(session.status, 200);
  assert.equal(session.headers.getSetCookie().length, 2);
  assert.deepEqual((await session.json()).user, viewer(alice));
  assert.deepEqual(calls.slice(pastCalls).map(({ endpoint }) => endpoint), [
    '/auth/v1/user', '/auth/v1/token?grant_type=refresh_token', '/auth/v1/user'
  ]);
  jar.save(session);
  assert.deepEqual(await auth.verify(jar.request('/astra/push')), { user: viewer(alice), cookies: [] });
});

test('both rotated token response and independent user endpoint must agree with the current user', async () => {
  for (const mode of ['rotation', 'user']) {
    const { auth, expire, login, switchRefreshSubject, switchAccessSubject } = setup();
    const jar = browser();
    jar.save(await login(jar, alice, 'initial_code'));
    expire();
    if (mode === 'rotation') switchRefreshSubject(bob);
    else switchAccessSubject(bob);
    const result = await auth.verify(jar.request('/astra/push'));
    assert.deepEqual(result, { user: null, cookies: [] });
  }
});

test('a late refresh cannot overwrite an account switch, and a late logout cannot erase it', async () => {
  const { auth, expire, login } = setup();
  const jar = browser();
  jar.save(await login(jar, alice, 'alice_login'));
  expire();
  const lateRefresh = await auth.handle(jar.request('/astra/session'));
  assert.equal(lateRefresh.headers.getSetCookie().length, 2);
  const lateLogout = await auth.handle(jar.request('/astra/logout', {
    method: 'POST', body: { owner: alice.id }
  }));
  assert.equal(lateLogout.status, 200);
  jar.save(await login(jar, bob, 'bob_login'));
  jar.save(lateLogout);
  jar.save(lateRefresh);
  assert.deepEqual(await auth.verify(jar.request('/astra/push')), { user: viewer(bob), cookies: [] });
});

test('logout requires the same owner and a stale refresh cannot restore a logged-out session', async () => {
  const { auth, calls, expire, login } = setup();
  const jar = browser();
  jar.save(await login(jar, alice, 'initial_code'));
  const wrongOwner = await auth.handle(jar.request('/astra/logout', {
    method: 'POST', body: { owner: bob.id }
  }));
  assert.equal(wrongOwner.status, 403);
  assert.deepEqual(wrongOwner.headers.getSetCookie(), []);
  assert.equal((await auth.handle(jar.request('/astra/logout', { method: 'POST', body: { owner: 'x'.repeat(300) } }))).status, 400);
  assert.equal((await auth.handle(jar.request('/astra/logout', { method: 'POST', body: { owner: alice.id, extra: true } }))).status, 400);
  expire();
  const staleInput = jar.request('/astra/logout', { method: 'POST', body: { owner: alice.id } });
  const lateRefresh = await auth.handle(jar.request('/astra/session'));
  const done = await auth.handle(staleInput);
  assert.equal(done.status, 200);
  jar.save(done);
  jar.save(lateRefresh);
  assert.deepEqual(await auth.verify(jar.request('/astra/push')), { user: null, cookies: [] });

  jar.save(await login(jar, alice, 'again'));
  const logout = await auth.handle(jar.request('/astra/logout', {
    method: 'POST', body: { owner: alice.id }
  }));
  assert.deepEqual(await logout.json(), { user: null });
  assert.equal(calls.at(-1).endpoint, '/auth/v1/logout?scope=local');
  jar.save(logout);
  assert.deepEqual(await auth.verify(jar.request('/astra/pull')), { user: null, cookies: [] });
});

test('transient auth and logout failures keep session recoverable and hide upstream errors', async () => {
  const { auth, breakLogout, expire, login, outage } = setup();
  const jar = browser();
  jar.save(await login(jar, alice, 'initial_code'));
  outage(true);
  const unavailable = await auth.handle(jar.request('/astra/session'));
  assert.equal(unavailable.status, 502);
  assert.deepEqual(await unavailable.json(), { error: 'auth-unavailable' });
  assert.deepEqual(unavailable.headers.getSetCookie(), []);
  await assert.rejects(auth.verify(jar.request('/astra/push')), { status: 502 });
  outage(false);
  expire();
  breakLogout(true);
  const logout = await auth.handle(jar.request('/astra/logout', { method: 'POST', body: { owner: alice.id } }));
  assert.equal(logout.status, 502);
  assert.equal(logout.headers.getSetCookie().length, 2);
  jar.save(logout);
  assert.deepEqual(await auth.verify(jar.request('/astra/pull')), { user: viewer(alice), cookies: [] });
});

test('legacy owner derives only from one verified Google provider binding', async () => {
  const binding={provider:'google',user_id:alice.id,id:'1234567890',identity_data:{sub:'1234567890'}};
  for (const identities of [[binding],[],[{...binding,user_id:bob.id}],[{...binding,provider:'other'}],[{...binding,identity_data:{sub:'987'}}],[binding,binding]]) {
    const {auth,login}=setup();
    const jar=browser();
    jar.save(await login(jar,{...alice,identities,user_metadata:{sub:'1234567890'}},'verified_owner'));
    const user=(await (await auth.handle(jar.request('/astra/session'))).json()).user;
    assert.equal(user.legacyOwner,identities.length===1 && identities[0]===binding ? 'google:1234567890':undefined);
  }
});
