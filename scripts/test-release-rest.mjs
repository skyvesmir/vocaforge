import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

const phase = process.argv[2];
const host = 'http://127.0.0.1:3000/';
const one = '00000000-0000-0000-0000-000000000001';
const two = '00000000-0000-0000-0000-000000000002';
const version = 'vf32-1';
const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
function headers(uid, release) {
  const h = { 'Content-Type': 'application/json' };
  if (release) h['x-vf-release'] = release;
  if (uid) {
    const claims = encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub: uid, role: 'authenticated' });
    h.Authorization = 'Bearer ' + claims + '.' + createHmac('sha256', 'synthetic-loopback-only-key-for-vocaforge')
      .update(claims).digest('base64url');
  }
  return h;
}
async function request(h, path, expected, body, method = body ? 'POST' : 'GET') {
  const r = await fetch(host + path, { method, headers: h, body: JSON.stringify(body) });
  const text = await r.text();
  assert.equal(r.status, expected, phase + ' ' + path + ' ' + text);
  return text && JSON.parse(text);
}
const settings = { p_expected_user: one, p_expected_version: 0, p_expected_settings: { limit: 100 },
  p_new_settings: { limit: 250 } };
const rpc = 'rpc/vf_save_settings_v1';
const log = { user_id: one, card_id: 'test', reviewed_at: 600, grade: 2, correct: null };
const card = { user_id: one, card_id: 'test', state: 'review', updated_at_ms: 600, reps: 1 };
const daily = { user_id: one, day: '2026-12-04', stats: { review: 1 } };
const ready = ['pilot', 'all'].includes(phase);
for (let i = 0; i < 100; ++i) {
  try { if ((await fetch(host)).ok) break; } catch {}
  await delay(100);
}
for (const [uid, release] of [[one, null], [one, 'old'], [one, version], [two, version], [null, version]]) {
  if (ready && release === version && (uid === one || (uid === two && phase === 'all'))) continue;
  const h = headers(uid, release);
  const denied = uid ? 403 : 401;
  if (!uid && ['before', 'rollback'].includes(phase)) {
    const r = await fetch(host + 'card_states', { headers: h });
    if (r.status === 200) assert.deepEqual(await r.json(), []);
    else assert.equal(r.status, 401);
  } else await request(h, 'card_states', denied);
  await request(h, 'card_states', denied, { ...card, user_id: uid ?? one });
  await request(h, 'card_states?card_id=eq.missing', denied, { reps: 4 }, 'PATCH');
  await request(h, 'daily_stats', denied, { ...daily, user_id: uid ?? one });
  await request(h, 'review_logs', denied, { ...log, user_id: uid ?? one });
  await request(h, 'user_data', denied, { user_id: uid ?? one, data: {} });
  if (!['before', 'rollback'].includes(phase)) await request(h, rpc, denied, { ...settings, p_expected_user: uid ?? one });
}
if (ready) {
  const h = headers(one, version);
  const rows = await request(h, 'card_states', 200);
  assert.ok(rows.length && rows.every(r => r.user_id === one));
  await request(h, 'user_data', 403, { user_id: one, data: {} });
  await request(h, 'review_logs', 403, { ...log, user_id: two });
  await request(h, rpc, 403, { ...settings, p_expected_user: two });
  if (phase === 'pilot') {
    await request(h, 'card_states', 201, card);
    await request(h, 'daily_stats', 201, daily);
    await request(h, 'review_logs', 201, log);
    assert.equal((await request(h, rpc, 200, settings)).applied, true);
  } else {
    assert.equal((await request(h, rpc, 200, settings)).applied, false);
    assert.equal((await request(headers(two, version), 'card_states', 200))[0].user_id, two);
  }
}
console.log('PASS release REST', phase);
