import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

const authorizationUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const keysUrl = 'https://www.googleapis.com/oauth2/v3/certs';
const loginTtl = 10 * 60;
const sessionTtl = 12 * 60 * 60;
const compactToken = /^[A-Za-z0-9_-]{43}$/;
const fixtureUsers = new Map([
  ['alice', Object.freeze({ uid: 'alice', name: 'Alice (fixture)', email: 'alice@example.invalid' })],
  ['bob', Object.freeze({ uid: 'bob', name: 'Bob (fixture)', email: 'bob@example.invalid' })]
]);

const token = () => randomBytes(32).toString('base64url');
const elapsed = () => Math.floor(Date.now() / 1000);

function cookieValue(req, name) {
  const values = (req.headers.cookie ?? '').split(';').map((value) => value.trim())
    .filter((value) => value.startsWith(name + '='));
  const value = values.length === 1 ? values[0].slice(name.length + 1) : '';
  return compactToken.test(value) ? value : '';
}

function active(map, key) {
  const entry = map.get(key);
  if (entry && entry.until > elapsed()) return entry;
  map.delete(key);
  return null;
}

function remember(map, key, entry, cap) {
  for (const id of map.keys()) active(map, id);
  if (map.size >= cap) return false;
  map.set(key, entry);
  return true;
}

async function googleJSON(url, options) {
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error('Google endpoint returned an error');
  return response.json();
}

function oidc(url, { clientId, clientSecret }) {
  const redirectUri = new URL('/astra/callback', url).href;
  let keys = new Map();
  let keysUntil = 0;

  async function claimsFor(idToken, nonce) {
    if (typeof idToken !== 'string' || idToken.length > 16_384) throw new Error('invalid ID token');
    const parts = idToken.split('.');
    if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
      throw new Error('invalid ID token');
    }
    const [headerPart, claimsPart, signaturePart] = parts;
    const parse = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
    const header = parse(headerPart);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid ||
        header.crit !== undefined) throw new Error('invalid ID token header');
    if (elapsed() >= keysUntil || !keys.has(header.kid)) {
      const jwks = await googleJSON(keysUrl);
      keys = new Map(jwks.keys.filter((jwk) =>
        jwk.kty === 'RSA' && jwk.use === 'sig' && jwk.alg === 'RS256'
      ).map((jwk) => [jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })]));
      keysUntil = elapsed() + 300;
    }
    const key = keys.get(header.kid);
    if (!key || !verify('RSA-SHA256', Buffer.from(headerPart + '.' + claimsPart), key,
      Buffer.from(signaturePart, 'base64url'))) throw new Error('invalid ID token signature');

    const claims = parse(claimsPart);
    const now = elapsed();
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) ||
        claims.aud !== clientId || (claims.azp !== undefined && claims.azp !== clientId) ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
        !Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat < now - loginTtl ||
        claims.nonce !== nonce || typeof claims.sub !== 'string' ||
        !/^[0-9]{1,73}$/.test(claims.sub) ||
        claims.email_verified !== true || typeof claims.email !== 'string' ||
        !claims.email || claims.email.length > 320) {
      throw new Error('invalid ID token claims');
    }
    return {
      uid: 'google:' + claims.sub,
      name: typeof claims.name === 'string' ? claims.name.slice(0, 200) : '',
      email: claims.email
    };
  }

  return {
    authorization(entry) {
      const url = new URL(authorizationUrl);
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state: entry.state,
        nonce: entry.nonce,
        code_challenge: createHash('sha256').update(entry.verifier).digest('base64url'),
        code_challenge_method: 'S256'
      });
      return url.href;
    },
    async exchange(code, entry) {
      const response = await googleJSON(tokenUrl, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          code,
          code_verifier: entry.verifier
        })
      });
      return claimsFor(response.id_token, entry.nonce);
    }
  };
}

export function createAuth(url, { fixture, oauth }) {
  const sessions = new Map();
  const logins = new Map();
  const secure = url.protocol === 'https:';
  const prefix = secure ? '__Host-' : '';
  const sessionName = prefix + 'vf_astra';
  const loginName = prefix + 'vf_astra_login';
  const google = oauth ? oidc(url, oauth) : null;
  const enabled = Boolean(fixture || oauth);

  function cookie(name, value, maxAge) {
    return name + '=' + value + '; Max-Age=' + maxAge + '; Path=/; HttpOnly; SameSite=Lax' +
      (secure ? '; Secure' : '');
  }

  function session(req) {
    return active(sessions, cookieValue(req, sessionName))?.user ?? null;
  }

  function grant(req, user) {
    const key = token();
    sessions.delete(cookieValue(req, sessionName));
    if (!remember(sessions, key, { user, until: elapsed() + sessionTtl }, 4096)) return null;
    return cookie(sessionName, key, sessionTtl);
  }

  return {
    enabled,
    fixture,
    google: Boolean(google),
    session,
    fixtureUser: (uid) => fixture ? fixtureUsers.get(uid) : undefined,
    grant,
    revoke(req) {
      sessions.delete(cookieValue(req, sessionName));
      logins.delete(cookieValue(req, loginName));
      return [cookie(sessionName, '', 0), cookie(loginName, '', 0)];
    },
    begin(req) {
      const key = token();
      const entry = {
        state: token(),
        nonce: token(),
        verifier: token(),
        until: elapsed() + loginTtl,
        session: cookieValue(req, sessionName)
      };
      logins.delete(cookieValue(req, loginName));
      if (!remember(logins, key, entry, 1024)) return null;
      return {
        target: google.authorization(entry),
        cookie: cookie(loginName, key, loginTtl)
      };
    },
    discardLogin: () => cookie(loginName, '', 0),
    async finish(req, params) {
      const key = cookieValue(req, loginName);
      const entry = active(logins, key);
      if (!entry || entry.used) return null;
      const state = params.getAll('state');
      const codes = params.getAll('code');
      if (entry.session !== cookieValue(req, sessionName) ||
          state.length !== 1 || state[0] !== entry.state ||
          codes.length !== 1 || !codes[0] || codes[0].length > 4096 || params.has('error')) return null;
      entry.used = true;
      try {
        const user = await google.exchange(codes[0], entry);
        if (active(logins, key) !== entry || (entry.session && !active(sessions, entry.session))) return null;
        return grant(req, user);
      } finally {
        logins.delete(key);
      }
    }
  };
}
