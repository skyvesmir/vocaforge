import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const window = {};
vm.runInNewContext(fs.readFileSync('public/static/store.js', 'utf8'), { window });
const merge = window.Store.mergeDailyRecord;
const pairs = [
  [{ extension: { old: true }, game: { x: { a: 1 } }, themes: { topic: { extra: 1 } }, sessionStarts: [{ startedAt: '10', old: 1 }] },
   { extension: { new: true }, game: { x: { b: 1 } }, themes: { topic: { extra: 2, next: 3 } }, sessionStarts: [{ startedAt: '10', next: 2 }] }],
  [{ review: 10, new: 5 }, { review: 12, new: 2 }],
  [{ dueDone: 3, studyMs: 33, weakDone: 2 }, { dueDone: 2, studyMs: 22, weakDone: 7 }],
  [{ dueTotal: -3, dueDone: -1, new: -4, studyMs: -9 }, { dueTotal: -5, dueDone: -2, studyMs: -3 }],
  [{ weakDone: '5', categories: 'not-an-array', game: 'invalid', themes: ['invalid'] }, null],
  [{ categories: ['語根:身体', 5, '同じ', '語根:身体'] }, { categories: ['同じ', '単語:Part 1'] }],
  [{ sessionStarts: [{ startedAt: '10', dueDone: -2 }, { startedAt: '10', dueDone: -3 }] },
   { sessionStarts: [{ startedAt: '09', dueDone: 4 }, { startedAt: '10', dueDone: '4' }] }],
  [{ themes: { topic: { done: 3, correct: 1 }, extra: true } },
   { themes: { topic: { done: 2, correct: 3 }, new: { done: 7, correct: 3 } } }],
  [{ game: { bossChallenges: 2, stageClears: 4 } },
   { game: { bossChallenges: 3, stageClears: 2, dispatches: 1 } }],
  [{ new: Number.MAX_SAFE_INTEGER, studyMs: 4123456789, review: 2 ** 31 - 1 }, { review: 2 ** 31 }],
  [{ sessionStarts: [{ startedAt: '10', dueDone: 1 }] },
   { sessionStarts: [{ startedAt: '10', dueDone: 5 }] }],
  [{ sessionStarts: [{ startedAt: '\uE000', dueDone: 1 }] },
   { sessionStarts: [{ startedAt: '\u{1F4A1}', dueDone: 3 }] }],
  [{}, {}]
];
const inputs = pairs.flatMap(([first, second]) => [[first, second], [second, first]]);
assert.equal(typeof merge, 'function');
for (const [index, [first, second]] of inputs.entries()) {
  const expected = merge(first, second);
  const literal = value => '$vf_json$' + JSON.stringify(value) + '$vf_json$::jsonb';
  console.log(`SELECT public.vf_test_assert(public.vf_merge_daily_v1(${literal(first)},${literal(second)}) = ${literal(expected)}, 'Store daily parity case ${index + 1}');`);
}
