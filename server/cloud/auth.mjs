const loginName = '__Host-vf_cloud_pkce';
const sessionName = '__Host-vf_cloud_session';
const loginLifetime = 10 * 60;
const sessionLifetime = 30 * 24 * 60 * 60;

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const namespacePattern = /^[A-Za-z0-9_-]{22}$/;
const verifierPattern = /^[A-Za-z0-9_-]{43}$/;
const accessPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const refreshPattern = /^[A-Za-z0-9_-]+$/;
const codePattern = /^[A-Za-z0-9_-]+$/;
const routes = new Map([
  ['/astra/login', 'GET'],
  ['/astra/callback', 'GET'],
  ['/astra/session', 'GET'],
  ['/astra/logout', 'POST']
]);

function httpsOrigin(value) {
  const target = new URL(value);
  if (target.protocol !== 'https:' || target.href !== target.origin + '/') {
    throw new Error('Expected an HTTPS origin');
  }
  return target.origin;
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function randomToken(bytes) {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

function epochSeconds() {
  return Math.floor(Date.now() / 1000);
}

function readCookie(request, name) {
  const prefix = name + '=';
  const cookies = (request.headers.get('cookie') ?? '').split(';')
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie.startsWith(prefix));
  return cookies.length === 1 ? cookies[0].slice(prefix.length) : '';
}

function setCookie(name, value, maxAge) {
  return name + '=' + value + '; Max-Age=' + maxAge + '; Path=/; Secure; HttpOnly; SameSite=Lax';
}

function sessionCookies(namespace) {
  return {
    gate: '__Host-vf_cloud_gate_' + namespace,
    access: '__Host-vf_cloud_access_' + namespace,
    refresh: '__Host-vf_cloud_refresh_' + namespace
  };
}

function getSession(request) {
  const namespace = readCookie(request, sessionName);
  if (!namespacePattern.test(namespace)) return null;
  const names = sessionCookies(namespace);
  const [uid, expiration, ...extra] = readCookie(request, names.gate).split('.');
  const expires = Number(expiration);
  const ttl = expires - epochSeconds();
  if (!uuidPattern.test(uid) || extra.length || !Number.isSafeInteger(expires) ||
      ttl <= 0 || ttl > sessionLifetime) {
    return null;
  }
  return { namespace, names, uid: uid.toLowerCase(), expires };
}

function deleteSession(session) {
  // Session-specific names keep in-flight refreshes and logouts from modifying another login.
  return session ? Object.values(session.names).map((name) => setCookie(name, '', 0)) : [];
}

function saveTokens(session, tokens) {
  const maxAge = Math.max(0, session.expires - epochSeconds());
  return [
    setCookie(session.names.access, tokens.access, maxAge),
    setCookie(session.names.refresh, tokens.refresh, maxAge)
  ];
}

function readAccess(value) {
  return typeof value === 'string' && value.length <= 3800 && accessPattern.test(value) ? value : '';
}

function readRefresh(value) {
  return typeof value === 'string' && value.length <= 1024 && refreshPattern.test(value) ? value : '';
}

// Decode only the exact bearer already verified by this project's Auth /user.
// Keep the session reference out of user, the browser-facing identity.
function verifiedSession(access, uid) {
  try {
    const payload = access.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
    const { sub, session_id, exp } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (sub === uid && typeof session_id === 'string' && uuidPattern.test(session_id) &&
        Number.isSafeInteger(exp) && exp > epochSeconds()) {
      return { id: session_id.toLowerCase(), exp };
    }
  } catch { /* Malformed claims cannot authenticate. */ }
  return null;
}

function readUser(value) {
  if (typeof value?.id !== 'string' || !uuidPattern.test(value.id) ||
      typeof value.email !== 'string' || !value.email.trim() || value.email.length > 320 ||
      value.is_anonymous === true || (value.role !== undefined && value.role !== 'authenticated')) {
    return null;
  }
  const uid = value.id.toLowerCase();
  const user = { uid, email: value.email };
  // Only GoTrue's provider binding. User-editable metadata and email are never identifiers.
  const identities = Array.isArray(value.identities) ? value.identities.filter(i =>
    i?.provider === 'google' && i.user_id === uid && typeof i.id === 'string' && i.identity_data?.sub === i.id &&
    /^[0-9]{1,64}$/.test(i.id)) : [];
  if (identities.length === 1) user.legacyOwner = 'google:' + identities[0].id;
  return user;
}

function response(status, body, cookies = [], headers = {}) {
  const resultHeaders = new Headers({
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    ...headers
  });
  if (body !== null) resultHeaders.set('Content-Type', 'application/json; charset=utf-8');
  for (const cookie of cookies) resultHeaders.append('Set-Cookie', cookie);
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: resultHeaders });
}

function unavailable() {
  return Object.assign(new Error('Authentication service unavailable'), { status: 502 });
}

function authRejected(result) {
  return result.status === 401 || result.status === 403;
}

async function logoutOwner(request) {
  if (request.headers.get('content-type')?.split(';')[0].toLowerCase().trim() !== 'application/json' ||
      !request.body) {
    return null;
  }
  const reader = request.body.getReader();
  const bytes = new Uint8Array(256);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > bytes.length) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.length;
    }
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    return payload && Object.keys(payload).length === 1 && typeof payload.owner === 'string' &&
      uuidPattern.test(payload.owner) ? payload.owner.toLowerCase() : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function createAuth({ url, key, origin, active, fetchImpl = fetch }) {
  const upstream = httpsOrigin(url);
  const app = httpsOrigin(origin);
  if (typeof active !== 'function') throw new Error('Expected a live session check');
  if (typeof key !== 'string' || !/^[A-Za-z0-9_.-]{1,4096}$/.test(key) || key.startsWith('sb_secret_')) {
    throw new Error('Expected a Supabase publishable key');
  }
  const callback = app + '/astra/callback';

  async function requestAuth(path, { bearer, method = 'GET', body } = {}) {
    const headers = new Headers({ apikey: key, Accept: 'application/json' });
    if (bearer) headers.set('Authorization', 'Bearer ' + bearer);
    if (body) headers.set('Content-Type', 'application/json');
    try {
      return await fetchImpl(upstream + '/auth/v1/' + path, {
        method, headers, body: body && JSON.stringify(body),
        redirect: 'error', signal: AbortSignal.timeout(10000)
      });
    } catch {
      throw unavailable();
    }
  }

  async function json(result) {
    try {
      return await result.json();
    } catch {
      throw unavailable();
    }
  }

  async function checkUser(access) {
    const result = await requestAuth('user', { bearer: access });
    if (authRejected(result)) return null;
    if (!result.ok) throw unavailable();
    const user = readUser(await json(result));
    if (!user) throw unavailable();
    const session = verifiedSession(access, user.uid);
    return session ? { user, session } : null;
  }

  async function isActive({ user, session }) {
    try {
      const live = await active(user.uid, session);
      if (typeof live === 'boolean') return live;
    } catch { /* Never expose an upstream diagnostic. */ }
    throw unavailable();
  }

  async function exchange(grant, body) {
    const result = await requestAuth('token?grant_type=' + grant, { method: 'POST', body });
    if (result.status === 400 || authRejected(result)) return null;
    if (!result.ok) throw unavailable();
    const payload = await json(result);
    const access = readAccess(payload?.access_token);
    const refresh = readRefresh(payload?.refresh_token);
    const user = readUser(payload?.user);
    if (!access || !refresh || !user) throw unavailable();
    return { access, refresh, user };
  }

  async function authenticate(request, session) {
    const anonymous = { user: null, cookies: [] };
    if (!session) return anonymous;
    const access = readAccess(readCookie(request, session.names.access));
    if (access) {
      const identity = await checkUser(access);
      if (identity) {
        return identity.user.uid === session.uid && session.expires > epochSeconds()
          ? { ...identity, cookies: [], access }
          : anonymous;
      }
    }

    const refresh = readRefresh(readCookie(request, session.names.refresh));
    if (!refresh) return anonymous;
    const tokens = await exchange('refresh_token', { refresh_token: refresh });
    if (!tokens || tokens.user.uid !== session.uid) return anonymous;
    const identity = await checkUser(tokens.access);
    if (identity?.user.uid !== session.uid || session.expires <= epochSeconds()) return anonymous;
    return { ...identity, cookies: saveTokens(session, tokens), access: tokens.access };
  }

  async function verify(request, { forLedger = false } = {}) {
    const gate = new URL(request.url).origin === app ? getSession(request) : null;
    const { user, cookies, session } = await authenticate(request, gate);
    if (!user) return { user: null, cookies: [] };
    session.exp = Math.min(session.exp, gate.expires);
    // push/pull check the same reference in their own database transaction.
    if (forLedger) return { user, cookies, session };
    try {
      if (await isActive({ user, session })) return { user, cookies };
      return { user: null, cookies: deleteSession(gate) };
    } catch (error) {
      // A temporary Edge failure must not strand newly rotated credentials.
      throw Object.assign(error, { cookies });
    }
  }

  async function login(request) {
    const verifier = randomToken(32);
    const challenge = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const target = new URL(upstream + '/auth/v1/authorize');
    target.search = new URLSearchParams({
      provider: 'google',
      redirect_to: callback,
      code_challenge: base64url(new Uint8Array(challenge)),
      code_challenge_method: 's256'
    });
    const context = getSession(request)?.namespace ?? '-';
    return response(302, null, [setCookie(loginName, verifier + '.' + context, loginLifetime)], {
      Location: target.href
    });
  }

  async function finish(request, params) {
    const [verifier, context, ...extra] = readCookie(request, loginName).split('.');
    const previous = getSession(request);
    const codes = params.getAll('code');
    const failed = () => response(401, { error: 'login-failed' });
    if (!verifierPattern.test(verifier) || extra.length || context !== (previous?.namespace ?? '-') ||
        codes.length !== 1 || codes[0].length > 4096 || !codePattern.test(codes[0]) || params.has('error')) {
      return failed();
    }
    const tokens = await exchange('pkce', { auth_code: codes[0], code_verifier: verifier });
    if (!tokens) return failed();
    const identity = await checkUser(tokens.access);
    if (identity?.user.uid !== tokens.user.uid || !await isActive(identity)) return failed();
    const { user } = identity;
    const namespace = randomToken(16);
    const names = sessionCookies(namespace);
    const expires = epochSeconds() + sessionLifetime;
    const cookies = [
      setCookie(loginName, '', 0),
      ...deleteSession(previous),
      setCookie(sessionName, namespace, sessionLifetime),
      setCookie(names.gate, user.uid + '.' + expires, sessionLifetime),
      ...saveTokens({ names, expires }, tokens)
    ];
    return response(303, null, cookies, { Location: app + '/' });
  }

  async function logout(request) {
    const owner = await logoutOwner(request);
    if (!owner) return response(400, { error: 'invalid-logout' });
    const session = getSession(request);
    if (!session) return response(401, { error: 'authentication-required' });
    if (owner !== session.uid) return response(403, { error: 'owner-mismatch' });
    const result = await authenticate(request, session);
    if (result.user) {
      try {
        const remote = await requestAuth('logout?scope=local', { method: 'POST', bearer: result.access });
        if (!remote.ok && !authRejected(remote)) throw unavailable();
        if (await isActive(result)) throw unavailable();
      } catch {
        // Keep the replacement tokens usable if a logout fails after valid rotation.
        return response(502, { error: 'auth-unavailable' }, result.cookies);
      }
    }
    return response(200, { user: null }, deleteSession(session));
  }

  async function handle(request) {
    const target = new URL(request.url);
    if (target.origin !== app) return response(403, { error: 'invalid-origin' });
    const method = routes.get(target.pathname);
    if (!method) return response(404, { error: 'not-found' });
    if (request.method !== method) return response(405, { error: 'method-not-allowed' }, [], { Allow: method });

    try {
      if (target.pathname === '/astra/login') return await login(request);
      if (target.pathname === '/astra/callback') return await finish(request, target.searchParams);
      if (target.pathname === '/astra/logout') return await logout(request);
      const { user, cookies } = await verify(request);
      return response(200, { enabled: true, fixture: false, user, protocol: 2 }, cookies);
    } catch (error) {
      if (error?.status !== 502) throw error;
      return response(502, { error: 'auth-unavailable' }, error.cookies);
    }
  }

  return { handle, verify };
}
