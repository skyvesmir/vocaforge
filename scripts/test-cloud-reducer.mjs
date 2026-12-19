import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { reduce } from '../server/cloud/reducer.mjs';
import { VFSchema } from '../server/cloud/schema.mjs';
import { groups } from '../server/cloud/vocabulary.generated.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const dayMs = 86_400_000;
const initial = Date.parse('2026-12-20T14:59:00.000Z');
const day = '2026-12-20';
const nextDay = '2026-12-21';
const sessionId = '13e0d87a-145e-4a46-b216-e1040997889b';
const cardId = 'w-1';
const blank = () => ({
  cards: {}, daily: {}, settings: {}, settingsAt: 0, settingTimes: {}, seen: {}, sessions: {},
  dailyFixed: {}, reviewCount: 0, updatedAt: 0, logs: []
});
const command = (kind, fields = {}) => ({ id: crypto.randomUUID(), kind, at: initial, ...fields });
const answer = (fields = {}) => command('answer', {
  cardId, grade: 3, correct: true, format: 'type-je', judge: 'ok', duration: 2000,
  weak: false, startedAt: initial - 5000, offset: -540, before: 0,
  retention: 0.9, dataset: 'target1900', zone: 'Asia/Tokyo', sessionId, ...fields
});

async function apply(state, op, now = op.at) {
  const patch = await reduce(state, op, now);
  for (const key of ['cards', 'daily', 'dailyFixed', 'seen', 'sessions']) {
    if (patch[key]) Object.assign(state[key], patch[key]);
  }
  for (const key of ['settings', 'settingsAt', 'settingTimes', 'reviewCount', 'updatedAt']) {
    if (Object.hasOwn(patch, key)) state[key] = patch[key];
  }
  if (patch.log) state.logs.push(patch.log);
  return patch;
}

test('deployed sources regenerate and the FSRS source is byte-for-byte identical', () => {
  execFileSync(process.execPath, ['scripts/build-cloud-reducer.mjs', '--check'], { cwd: root });
  const original = read('public/static/fsrs.js');
  assert.ok(read('public/static/fsrs-cloud.js').includes('\n' + original + '\n    return window.FSRS;\n'));
  let count = 0;
  for (const [key, sections] of Object.entries(groups)) {
    const [deck] = key.split(':');
    for (const [group, category, theme, ids] of sections) {
      const cards = Object.fromEntries(ids.map(id => [id, { deck, group, state: 'new' }]));
      const daily = { [day]: { categories: [category], themes: theme ? { [theme]: { done: 0, correct: 0 } } : {} } };
      VFSchema.validate({ cards, logs: [], daily, settings: {}, seen: {}, reviewCount: 0 });
      count += ids.length;
    }
  }
  assert.ok(count > 14_000);
});

test('real browser grading command and persistence match reducer across midnight and repeats', async () => {
  const values = new Map();
  const clone = value => JSON.parse(JSON.stringify(value));
  const app = {};
  const commands = [];
  let now = initial;
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const sandbox = {
    crypto, Date: Clock, document: { getElementById: () => app },
    localStorage: { getItem: () => null },
    VF: { STATE: {}, categoryOf: () => '単語:Section 1', rootThemeOf: () => null },
    VFVault: {
      cloud: true,
      read: (key, fallback) => clone(values.get(key) ?? fallback),
      write: (key, value) => values.set(key, clone(value)),
      readRow: (key, id) => values.get(key)?.[id],
      writeRow: (key, id, value) => values.set(key, { ...values.get(key), [id]: clone(value) }),
      appendLog: (entry, eventId) => {
        const logs = values.get('vocaforge:logs') || [];
        values.set('vocaforge:logs', [...logs, clone({ ...entry, eventId })]);
      },
      batch: callback => callback(),
      command: data => {
        const id = crypto.randomUUID();
        commands.push(clone({ ...data, id }));
        return id;
      },
      settled: async () => {},
      stop: message => assert.fail(message)
    },
    __VFSession: { nextCard() {} }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const path of ['fsrs.js', 'fsrs-cloud.js', 'store.js', 'session-answer.js']) {
    vm.runInContext(read('public/static/' + path), sandbox);
  }
  const state = blank();
  const card = { id: cardId, deck: 'words', group: 1 };
  const nextCard = { id: 'w-2', deck: 'words', group: 1 };
  const session = sandbox.VF.STATE.session = {
    deck: 'words', settings: sandbox.Store.getSettings(), startTs: initial - 5000,
    idx: 0, answered: 0, correct: 0, queue: [card], reAdd: [], againIds: {}
  };
  const trials = [
    [initial - dayMs, card, 1, false],
    [initial, card, 2, true],
    [initial + 5000, card, 3, false],
    [initial + 90_000, nextCard, 4, true]
  ];
  for (const [at, row, grade, correct] of trials) {
    now = at;
    if (at === initial - dayMs) session.startTs = at - 5000;
    if (at === initial) {
      session.startTs = at - 5000;
      delete session.cloudSessionId;
    }
    const q = { format: 'type-je', judge: correct ? 'ok' : 'close' };
    session.current = { card: row, q, shownAt: now - 2000 };
    await sandbox.__VFSession.applyGrade(row, q, grade, correct);
    const op = commands.at(-1);
    assert.equal(op.at, at);
    assert.equal(op.cardId, row.id);
    assert.equal(op.duration, 2000);
    const patch = await apply(state, op, now);
    assert.deepEqual(patch.cards[row.id], clone(sandbox.Store.getCard(row.id)));
    assert.deepEqual(patch.log, clone(sandbox.Store.getLogs().at(-1)));
    const today = sandbox.Store.todayStr(now);
    const browser = clone(sandbox.Store.getDaily(now));
    for (const [key, value] of Object.entries(patch.daily[today])) assert.deepEqual(value, browser[key]);
    assert.equal(state.reviewCount, sandbox.Store.getReviewCount());
  }
  assert.equal(new Set(commands.map(op => op.id)).size, 4);
  assert.equal(commands[2].sessionId, commands[3].sessionId);
});

test('fuzz uses the same operation draw on every replay and retains its spread', async () => {
  const low = answer({ id: '00000000-0000-4000-8000-000000000000', grade: 4 });
  const high = answer({ id: 'ffffffff-ffff-4000-8000-000000000000', grade: 4 });
  const a = await reduce(blank(), low, initial);
  const retry = await reduce(blank(), low, initial + 5000);
  const b = await reduce(blank(), high, initial);
  const days = patch => (patch.cards[cardId].due - initial) / dayMs;
  assert.equal(days(a), 16);
  assert.equal(days(retry), days(a));
  assert.equal(days(b), 18);
  assert.equal(b.cards[cardId].stability, a.cards[cardId].stability);
});

test('weak drill preserves the schedule, increments lapses, and skips optimizer logs', async () => {
  const state = blank();
  state.cards[cardId] = {
    state: 'review', stability: 0.7, difficulty: 8.5, reps: 5, lapses: 3,
    due: initial + 1, last_review: initial - 2 * dayMs, first_day: '2026-12-15'
  };
  const old = { ...state.cards[cardId] };
  const patch = await apply(state, answer({ weak: true, correct: false, grade: 1, before: 5 }));
  assert.equal(patch.daily[day].weakDone, 1);
  assert.equal(patch.daily[day].review, undefined);
  assert.equal(patch.log, undefined);
  assert.equal(patch.reviewCount, undefined);
  assert.equal(patch.cards[cardId].lapses, 4);
  assert.equal(patch.cards[cardId].reps, 6);
  assert.equal(patch.cards[cardId].updated_at_ms, initial);
  for (const field of ['state', 'stability', 'difficulty', 'due', 'last_review', 'first_day']) {
    assert.equal(patch.cards[cardId][field], old[field]);
  }
});

test('session markers retain cumulative reviews across the local day and guard identity', async () => {
  const state = blank();
  const first = answer({ at: initial - dayMs, startedAt: initial - dayMs - 5000 });
  await apply(state, first);
  await apply(state, answer({ before: 1 }));
  const plus = await apply(state, answer({ at: initial + 2 * 60_000, before: 2 }));
  assert.equal(plus.daily[nextDay].sessionStarts[0].dueDone, 2);
  assert.equal(plus.daily[nextDay].dueDone, 1);
  await assert.rejects(apply(state, answer({ at: initial + 3 * 60_000, before: 3, startedAt: initial - 4000 })),
    { status: 409 });
});

test('old offline sessions use a stable server-normalized timestamp', async () => {
  const state = blank();
  const delayed = initial + 5 * dayMs;
  await apply(state, answer({ at: initial - dayMs, startedAt: initial - dayMs - 5000, sessionId: undefined }), delayed);
  const patch = await apply(state, answer({ before: 1 }), delayed + 1000);
  assert.deepEqual(patch.daily[day].sessionStarts,
    [{ startedAt: new Date(delayed + 1000 - 3 * dayMs).toISOString(), dueDone: 1 }]);
  const next = await apply(state, answer({ at: initial + dayMs, before: 2 }), delayed + 5000);
  assert.equal(next.daily[nextDay].sessionStarts[0].startedAt, patch.daily[day].sessionStarts[0].startedAt);
});

test('server serializes safe same-card answers and retains history on conflicts', async () => {
  const state = blank();
  await apply(state, answer());
  const concurrent = answer({ at: initial + 1, before: 0 });
  const patch = await apply(state, concurrent);
  assert.equal(patch.cards[cardId].reps, 2);
  assert.equal(patch.daily[day].new, 1);
  assert.equal(patch.daily[day].dueDone, undefined);
  assert.equal(patch.log.eventId, concurrent.id);
  await assert.rejects(apply(state, answer({ at: initial - 1, before: 0 })), { status: 409 });
  await assert.rejects(apply(state, answer({ at: initial + 2, before: 3 })), { status: 409 });
  assert.equal(state.reviewCount, 2);
});

test('legacy null state uses fresh scheduling and preserves an absent first day', async () => {
  const state = blank();
  state.cards[cardId] = { state: null, reps: 1, first_day: null };
  const patch = await apply(state, answer({ before: 1 }));
  assert.equal(patch.cards[cardId].state, 'review');
  assert.equal(patch.cards[cardId].stability, 4.1283);
  assert.equal(patch.cards[cardId].reps, 2);
  assert.equal(Object.hasOwn(patch.cards[cardId], 'first_day'), false);
  assert.equal(patch.daily[day].new, 1);
  assert.equal(patch.daily[day].newFirstPassed, undefined);
});

test('server derives vocabulary metadata and uses the historical offset at DST boundaries', async () => {
  const word = await reduce(blank(), answer({ dataset: 'leap' }), initial);
  assert.match(word.daily[day].categories[0], /^単語:Leap Section /);
  const [group, category, theme, [rootId]] = groups['etym:etym'].find(([, , rootTheme]) => rootTheme);
  const root = await reduce(blank(), answer({ cardId: rootId, dataset: 'etym' }), initial);
  assert.equal(root.cards[rootId].group, group);
  assert.deepEqual(root.daily[day].categories, [category]);
  assert.deepEqual(root.daily[day].themes, { [theme]: { done: 1, correct: 1 } });

  const state = blank();
  const pre = Date.parse('2026-11-01T04:30:00.000Z');
  const post = Date.parse('2026-11-01T06:30:00.000Z');
  const zone = 'America/New_York';
  await apply(state, answer({ at: pre, startedAt: pre - 1000, offset: 240, zone }));
  const after = await apply(state, answer({ at: post, startedAt: pre - 1000, offset: 300, zone, before: 1 }));
  assert.equal(after.daily['2026-11-01'].new, 1);
  assert.equal(after.daily['2026-11-01'].review, undefined);
});

test('server settings conflict per field and use saved optimized weights only for their engine', async () => {
  const state = blank();
  const weights = vm.runInNewContext(read('public/static/fsrs.js') + '\nwindow.FSRS.defaultWeights', { window: {} });
  weights[2] = 6.25;
  await apply(state, command('settings', { patch: { newPerDay: 31 }, prior: { newPerDay: null } }));
  await apply(state, command('settings', { patch: { reviewPerDay: 71 }, prior: { reviewPerDay: null } }));
  await apply(state, command('settings', { patch: { newPerDay: 31 }, prior: { newPerDay: null } }));
  await assert.rejects(apply(state, command('settings', {
    patch: { newPerDay: 55, requestRetention: 0.8 }, prior: { newPerDay: null, requestRetention: null }
  })), { status: 409 });
  assert.deepEqual(state.settings, { newPerDay: 31, reviewPerDay: 71 });

  await apply(state, command('settings', {
    patch: { fsrsWeights: weights, fsrsWeightsEngine: 'fsrs7-draft35-vf2' },
    prior: { fsrsWeights: null, fsrsWeightsEngine: null }
  }));
  const optimized = await apply(state, answer());
  assert.equal(optimized.cards[cardId].stability, 6.25);
  await apply(state, command('settings', {
    patch: { fsrsWeightsEngine: 'fsrs7-legacy' }, prior: { fsrsWeightsEngine: 'fsrs7-draft35-vf2' }
  }));
  const oldEngine = await apply(state, answer({ cardId: 'w-2' }));
  assert.equal(oldEngine.cards['w-2'].stability, 4.1283);
});

test('zero baselines are immutable and study time adds across devices', async () => {
  const state = blank();
  await apply(state, command('study', { day, ms: 30_000 }));
  await apply(state, command('baseline', { day, dueTotal: 0 }));
  await apply(state, command('baseline', { day, dueTotal: 11, weakTotal: 2 }));
  await apply(state, command('study', { day, ms: 45_000 }));
  assert.deepEqual(state.daily[day], { dueTotal: 0, weakTotal: 2, studyMs: 75_000 });
  assert.deepEqual(state.dailyFixed[day], { dueTotal: 1, weakTotal: 1 });
  await apply(state, command('seen', { patch: { [cardId]: initial } }));
  await apply(state, command('seen', { patch: { [cardId]: initial - 1 } }));
  assert.equal(state.seen[cardId], initial);
});

test('invalid input, spoofed state, unsupported cards and future clocks are rejected', async () => {
  const state = blank();
  for (const op of [
    answer({ cardId: 'w-99999999' }),
    answer({ dataset: 'target1000' }),
    answer({ offset: -841 }),
    answer({ zone: 'fake/fake' }),
    answer({ at: initial + 300_001 }),
    answer({ cards: { [cardId]: { state: 'review' } } }),
    answer({ format: 'unknown' }),
    command('seen', { patch: { fake: initial } }),
    command('settings', { patch: { game: {} }, prior: { game: null } }),
    command('study', { day: '2026-02-29', ms: 1 }),
    command('baseline', { day: '0000-01-01', dueTotal: 0 }),
    command('baseline', { day, dueTotal: -1 })
  ]) await assert.rejects(reduce(state, op, initial), { status: 400 });
  assert.deepEqual(state, blank());
});
