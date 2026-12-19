// Only the same-origin application worker can attest an identity to the edge.
// All MACs cover the route, owner, time and exact request bytes.
const encoder = new TextEncoder();
const MAX = 8 * 1024 * 1024;
const id = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const writes = new Set(['push', 'pull']);
export const response = (status, data, cookies = []) => {
  const headers = new Headers({
    'cache-control': 'no-store, private', 'content-type': 'application/json',
    'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff'
  });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(data == null ? null : JSON.stringify(data), { status, headers });
};
function reject(status) { throw Object.assign(new Error('Request rejected'), {status}); }
function failure(e, cookies) {
  return response([400,401,403,404,409,413,422,429].includes(e?.status) ? e.status : 503, {error:'unavailable'}, cookies);
}
async function bounded(req) {
  if (Number(req.headers.get('content-length')) > MAX) reject(413);
  if (!req.body) reject(400);
  const reader = req.body.getReader(), decoder = new TextDecoder('utf-8',{fatal:true});
  let size = 0, text = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX) { await reader.cancel(); reject(413); }
    text += decoder.decode(value,{stream:true});
  }
  return text + decoder.decode();
}
async function signature(secret, route, uid, at, body, verify) {
  if (typeof secret !== 'string' || secret.length < 43) reject(503);
  const key = await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
  const bytes = encoder.encode(['vf2',route,uid,at,body].join('\n'));
  if (verify !== undefined) {
    if (!/^[\da-f]{64}$/.test(verify)) return false;
    return crypto.subtle.verify('HMAC',key,Uint8Array.from(verify.match(/../g), h => parseInt(h,16)),bytes);
  }
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,bytes)), b => b.toString(16).padStart(2,'0')).join('');
}
export function application({origin,auth,secret,endpoint,send = fetch}) {
  return async request => {
    let cookies = [];
    try {
      const url = new URL(request.url);
      if (url.origin !== origin || !/^\/astra\/[a-z]+$/.test(url.pathname)) reject(404);
      const route = url.pathname.slice(7);
      if (request.method === 'POST') {
        if (request.headers.get('origin') !== origin || request.headers.get('x-vf') !== '1' ||
            !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) reject(403);
        if (url.search) reject(400);
      }
      if (!writes.has(route)) {
        if (request.method !== (route === 'logout' || route === 'fixture' ? 'POST':'GET')) reject(404);
        if (request.method === 'POST') {
          const payload = await bounded(request);
          if (payload.length > 512) reject(413);
          request = new Request(url,{method:'POST',headers: request.headers,body:payload});
        }
        return await auth.handle(request);
      }
      if (request.method !== 'POST') reject(404);
      const info = await auth.verify(request);
      cookies = info.cookies;
      const uid = info.user?.uid;
      if (!uid || !id.test(uid)) reject(401);
      const body = await bounded(request);
      const at = String(Date.now());
      const signed = await signature(secret,route,uid,at,body);
      const r = await send(new Request(endpoint + '/' + route, {
        method:'POST', redirect:'error', signal:AbortSignal.timeout(25000),
        headers:{'content-type':'application/json','x-vf-user':uid,'x-vf-time':at,'x-vf-proof':signed},
        body
      }));
      if (!r.ok) reject(r.status);
      return response(200,await r.json(),cookies);
    } catch (e) { return failure(e,cookies); }
  };
}
export function edgeHandler(ledger,secret) {
  return async request => {
    try {
      const route = new URL(request.url).pathname.split('/').at(-1);
      if (!writes.has(route) || request.method !== 'POST') reject(404);
      const uid = request.headers.get('x-vf-user'), at = request.headers.get('x-vf-time');
      const proof = request.headers.get('x-vf-proof');
      if (!id.test(uid) || !/^\d{13}$/.test(at) || Math.abs(Date.now()-Number(at)) > 60000 || !proof) reject(403);
      const body = await bounded(request);
      if (!await signature(secret,route,uid,at,body,proof)) reject(403);
      let args;
      try { args = JSON.parse(body); } catch { reject(400); }
      if (args?.owner !== uid) reject(403);
      return response(200,await ledger[route](uid,args));
    } catch (e) { return failure(e); }
  };
}
