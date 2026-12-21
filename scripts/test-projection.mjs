import assert from 'node:assert/strict';
import { projectLegacy } from '../server/legacy-projection.mjs';
const user_id = '00000000-0000-4000-8000-000000000010';
const identities = [{user_id, provider:'google', provider_id:'42'}];
const log = {card_id:'w-1', reviewed_at:7, grade:3, s_before:null, correct:false};
const cut = {cutId:'consistent-cut-1',
  user_data:[{user_id, updated_at_ms:3, data:{cards:{'w-1':{state:'review', first_day:'2026-12-01', last_review:10}},
    daily:{'2026-12-04':{review:3}}, settings:{newPerDay:17,game:{}},seen:{'w-1':1}, logs:[log],reviewCount:1}}],
  card_states:[{user_id, card_id:'w-1',state:'review',last_review:12,updated_at_ms:13,reps:2}],
  review_logs:Array.from({length:2017},(_,i)=>({user_id,...log,reviewed_at:i+7})),
  daily_stats:[{user_id,day:'2026-12-04',stats:{review:2, studyMs:2300}}]};
const binding = {cutId:cut.cutId,oldOwner:user_id,owner:'google:42',
  counts:{user_data:1,card_states:1,review_logs:2017,daily_stats:1}};
const original = JSON.stringify(cut);
const {data} = projectLegacy(cut, binding, identities);
assert.equal(original,JSON.stringify(cut));
assert.equal(data.logs.length,2017);
assert.equal(data.logs[0].s_before,null);
assert.deepEqual(data.settings,{newPerDay:17});
assert.equal(data.cards['w-1'].updated_at_ms,13);
assert.equal(data.cards['w-1'].first_day,'2026-12-01');
assert.equal(data.daily['2026-12-04'].review,3);
assert.equal(data.daily['2026-12-04'].studyMs,2300);
for(const mut of [
  c=>c.cutId='other', c=>c.user_data[0].user_id='B',
  c=>c.review_logs.pop(), c=>c.card_states[0].user_id='B',
  c=>c.review_logs[6].user_id='B', c=>c.daily_stats[0].user_id='B',
  c=>c.review_logs[0].grade=1, c=>c.daily_stats[0].day='0000-01-01',
  c=>c.user_data[0].data.settings.game={unrecognized:true},
  c=>c.user_data[0].data.settings.authorization='fixture',
]) {
  const copy=structuredClone(cut);
  mut(copy);
  assert.throws(()=>projectLegacy(copy,binding,identities));
}
console.log('PASS synthetic single-owner cut: 2017 logs, preserved NULL and metadata, 10 invalid variants refused');
