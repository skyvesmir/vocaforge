import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import '../public/static/astra-schema.js';

globalThis.window = globalThis;
await import('../public/static/fsrs.js');
await import('../public/static/store.js');
await import('../public/static/app-data.js');

const schema = globalThis.VFSchema;
const { mergeDailyRecord } = globalThis.Store;
const now = Date.parse('2026-12-18T10:00:00.000Z');
const day = '2026-12-18';
const log = patch => ({ card_id: 'w-1', reviewed_at: now, grade: 3, ...patch });
const snapshot = (patch = {}) => ({
  cards: {}, logs: [], daily: {}, settings: {}, seen: {}, reviewCount: 0, ...patch
});
const withLogs = (...logs) => snapshot({ logs, reviewCount: logs.length });
const event = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const merge = (a, b, manual) => schema.merge(a, b, mergeDailyRecord, manual);
const readLegacy = (source, metadata) => schema.readLegacy(source, 'fixture-A', mergeDailyRecord, metadata);
const oldRaw = obj => Object.fromEntries(Object.entries(obj).map(([key, value]) => ['vocaforge:' + key, JSON.stringify(value)]));
const packet = (data, metadata = {}) => ({
  app: 'vocaforge', type: 'vocaforge-backup', version: 1,
  exportedAt: new Date(now).toISOString(), data, ...metadata
});

test('dictionary identity, real groups and category names survive validation', () => {
  const read = name => JSON.parse(readFileSync(new URL('../public/static/data/' + name + '.json', import.meta.url)));
  const {
    DATA, normWord, normWordFull, normWordLeap, normPhrase, normPhraseFull, normEtym,
    buildThemeIndex, rootThemeOf, categoryOf
  } = globalThis.__VFApp;
  DATA.meta = read('meta');
  DATA.etym = read('etymology');
  buildThemeIndex();
  const cardSources = [
    read('words').map(normWord),
    read('words_target').map(normWord),
    read('words_full').map(normWordFull),
    read('phrases').map(normPhrase),
    read('phrases_target').map(normPhrase),
    read('phrases_full').map(normPhraseFull),
    DATA.etym.map(normEtym)
  ];
  const ids = cardSources.flatMap(cards => cards.map(card => card.id));
  const leapIds = read('words_leap').ids;
  ids.push(...leapIds);
  const wordById = new Map(read('words_full').map(word => [word.id, word]));
  for (const word of read('words_target')) {
    if (!wordById.has(word.id)) wordById.set(word.id, word);
  }
  cardSources.push(leapIds.filter(id => wordById.has(id))
    .map((id, i) => normWordLeap({ ...wordById.get(id), leapSection: Math.floor(i / 100) + 1 })));
  // Keep dictionary coverage independent of the link graph regenerated in #68.
  assert.equal(ids.length, 17955);
  const wordIds = new Set(read('words_full').map(word => word.id));
  const etymIds = new Set(DATA.etym.map(card => card.id));
  const links = Object.entries(read('etym_links'));
  assert.equal(links.length, 3295);
  let edges = 0;
  for (const [id, linked] of links) {
    assert.ok(wordIds.has(id), 'unknown word: ' + id);
    assert.ok(Array.isArray(linked) && linked.length > 0, 'empty links: ' + id);
    assert.equal(new Set(linked).size, linked.length, 'duplicate link: ' + id);
    for (const target of linked) assert.ok(etymIds.has(target), 'unknown etymology: ' + target);
    edges += linked.length;
    ids.push(id, ...linked);
  }
  assert.equal(edges, 4927);
  const categories = new Set();
  const themes = {};
  for (const cards of cardSources) {
    for (const card of cards) {
      const next = snapshot({ cards: { [card.id]: { state: 'new', deck: card.deck, group: card.group } } });
      assert.equal(schema.validate(next), next);
      categories.add(categoryOf(card));
      const theme = rootThemeOf(card.id);
      if (theme) themes[theme] = { done: 1, correct: 0 };
    }
  }
  assert.equal(Object.keys(themes).length, 15);
  assert.ok(categories.size > 100);
  const logs = ids.map((id, i) => log({ card_id: id, reviewed_at: now + i }));
  const next = snapshot({
    logs, reviewCount: ids.length,
    cards: Object.fromEntries(ids.map(id => [id, { state: 'new' }])),
    seen: Object.fromEntries(ids.map(id => [id, now])),
    daily: { [day]: { categories: [...categories], themes } }
  });
  assert.deepEqual(schema.readBackup(packet(next)), next);
});

test('valid schedule and optimized settings round trip with metadata and nulls', () => {
  const trained = FSRS.defaultWeights.slice();
  trained[0] += 0.05;
  assert.ok(FSRS.setWeights(trained));
  const result = FSRS.schedule({ state: 'new' }, 3, 0.92, now);
  const logEntry = log({ correct: null, s_before: 0, d_before: null, s_after: result.stability,
    d_after: result.difficulty, format: 'type-je', judge: 'close', duration_ms: -4 });
  const data = snapshot({
    cards: { 'w-1': { state: result.state, stability: result.stability, difficulty: result.difficulty,
      last_review: result.last_review, reps: 1, lapses: 0, due: result.due, first_day: day } },
    logs: [logEntry], reviewCount: 15, updatedAt: now, settingsAt: now - 2,
    dailyFixed: { [day]: { weakTotal: 1, dueTotal: 1 } }, lastSeenServerTime: now - 1,
    settings: { fsrsWeights: trained, fsrsWeightsEngine: FSRS.version,
      fsrsOptimizedAt: now, fsrsOptimizedReviews: 1800, requestRetention: 0.92 },
  });
  const reviewExtra = { day, n: 20 };
  const exported = JSON.parse(JSON.stringify(packet(data, { version: 2, owner: 'fixture-A', reviewExtra })));
  const metadata = {};
  assert.deepEqual(schema.readBackup(exported, 'fixture-A', metadata), data);
  assert.deepEqual(metadata, { reviewExtra });
  assert.throws(() => schema.readBackup(exported, 'fixture-B'), TypeError);
  assert.throws(() => schema.readBackup(packet(data, { owner: 'fixture-A' }), 'fixture-A'), TypeError);
  const stale = snapshot({ updatedAt: now + 100, settingsAt: now - 10, settings: { reviewPerDay: 30 } });
  assert.deepEqual(merge(stale, data).settings, data.settings);
  assert.equal(merge(data, stale).settingsAt, now - 2);
  assert.deepEqual(merge(snapshot({ updatedAt: now + 100 }), data).settings, data.settings);
  assert.deepEqual(merge(snapshot({ updatedAt: now + 100 }), snapshot({ settings: { newPerDay: 31 } })).settings, { newPerDay: 31 });
  assert.deepEqual(merge(data, stale, true).settings, { ...data.settings, reviewPerDay: 30 });
  assert.throws(() => schema.validate(snapshot({ settings: { fsrsWeights: trained.slice(1) } })), TypeError);
  assert.throws(() => schema.validate(snapshot({ settings: { fsrsWeights: Array(35).fill(Infinity) } })), TypeError);
});

test('independently edited settings merge by field instead of the last study time', () => {
  const left = snapshot({ updatedAt: now + 100, settingsAt: now + 2, settingTimes: { newPerDay: now + 2 },
    settings: { newPerDay: 42, reviewPerDay: 200, formats: { 'mc-je': true } } });
  const right = snapshot({ updatedAt: now + 200, settingsAt: now + 3,
    settingTimes: { newPerDay: now + 1, reviewPerDay: now + 3, formats: now + 3 },
    settings: { newPerDay: 20, reviewPerDay: 240, formats: { 'mc-je': false } } });
  const settings = { newPerDay: 42, reviewPerDay: 240, formats: { 'mc-je': false } };
  const settingTimes = { newPerDay: now + 2, reviewPerDay: now + 3, formats: now + 3 };
  for (const result of [merge(left, right), merge(right, left)]) {
    assert.deepEqual(result.settings, settings);
    assert.deepEqual(result.settingTimes, settingTimes);
    assert.equal(result.settingsAt, now + 3);
  }
  const legacy = snapshot({ updatedAt: now + 1, settings: { newPerDay: 15, studyTimeAskOnReturn: true } });
  assert.deepEqual(merge(left, legacy).settings, { ...left.settings, studyTimeAskOnReturn: true });
  assert.deepEqual(merge(left, right, true).settings, right.settings);
  assert.throws(() => schema.validate(snapshot({ settingTimes: { newPerDay: now } })), TypeError);
  assert.throws(() => schema.validate(snapshot({ settingTimes: { unknownSetting: now } })), TypeError);
});

test('card timestamps and daily maxima preserve old metadata without incrementing counts', () => {
  const id = 'w-1';
  const local = snapshot({
    cards: { [id]: { state: 'review', last_review: now - 1, first_day: day, group: 1, deck: 'words' } },
    seen: { [id]: now }, daily: { [day]: { new: 3, dueDone: 1, categories: ['単語:Section 1'] } },
    dailyFixed: { [day]: { dueTotal: 1 } }, lastSeenServerTime: now
  });
  const remote = snapshot({
    cards: { [id]: { state: 'review', last_review: now - 3, updated_at_ms: now + 1, reps: 2 } },
    seen: { [id]: now - 1 }, daily: { [day]: { new: 2, dueDone: 4, categories: ['語根:感覚'] } },
    dailyFixed: { [day]: { weakTotal: 1 } }, lastSeenServerTime: now - 2
  });
  const result = merge(local, remote);
  assert.deepEqual(result.cards[id], { ...local.cards[id], ...remote.cards[id] });
  assert.equal(result.seen[id], now);
  assert.equal(result.daily[day].new, 3);
  assert.equal(result.daily[day].dueDone, 4);
  assert.deepEqual(result.daily[day].categories, ['単語:Section 1', '語根:感覚']);
  assert.deepEqual(result.dailyFixed, { [day]: { dueTotal: 1, weakTotal: 1 } });
  assert.equal(result.lastSeenServerTime, now);
});

test('calendar and strict shapes agree across ingestion paths', () => {
  for (const [input, expected] of [
    ['0001-01-01', true], ['1600-02-29', true], ['2024-02-29', true], ['9999-12-31', true],
    ['0000-01-01', false], ['1900-02-29', false], ['2025-02-29', false], ['2026-04-31', false],
    ['2026-13-01', false], ['2026-01-00', false], ['2026-1-01', false], ['2026-12-18\n', false], [null, false]
  ]) assert.equal(schema.validDay(input), expected, String(input));
  const invalidDate = { '0000-01-01': { dueDone: 1 } };
  assert.throws(() => schema.validate(snapshot({ daily: invalidDate })), TypeError);
  assert.throws(() => schema.readBackup(packet(snapshot({ daily: invalidDate }))), TypeError);
  assert.throws(() => readLegacy(oldRaw({ daily: invalidDate })), TypeError);
  assert.throws(() => schema.validate(snapshot({ dailyFixed: { '2026-02-29': { dueTotal: 1 } } })), TypeError);
  assert.throws(() => schema.validate(snapshot({ cards: { 'w-1': { state: 'new', first_day: '0000-12-31' } } })), TypeError);
  assert.throws(() => schema.validate(snapshot({ daily: { [day]: { sessionStarts: [
    { startedAt: '2026-12-18T24:00:00.000Z', dueDone: 1 }
  ] } } })), TypeError);

  for (const id of ['password', 'token', 'secret', 'authorization', 'access_token', 'api_key', 'syntheticLegacyId-17']) {
    const data = snapshot({ cards: { [id]: { state: 'review' } }, seen: { [id]: now } });
    assert.deepEqual(schema.validate(data), data);
    assert.deepEqual(readLegacy(oldRaw({ cards: data.cards, seen: data.seen })), data);
  }
  for (const data of [
    snapshot({ token: 'fixture' }),
    snapshot({ cards: JSON.parse('{"__proto__":{"state":"review"}}') }),
    snapshot({ cards: { 'sk-fixture': { state: 'review' } } }),
    snapshot({ cards: { 'w-1': { state: 'review', token: 'fixture' } } }),
    withLogs(log({ user_id: 'fixture-B' })),
    snapshot({ settings: { unknownSetting: { fixture: 'B' } } }),
    snapshot({ daily: { [day]: { themes: { 'Bearer fixture': { done: 1, correct: 1 } } } } })
  ]) {
    assert.throws(() => schema.validate(data), TypeError);
    assert.throws(() => schema.readBackup(packet(data)), TypeError);
  }
});

test('UUID identities preserve same-time answers and prohibit mutation', () => {
  const first = log({ eventId: event(1), grade: 1, correct: null });
  const second = log({ eventId: event(2), grade: 3, correct: true });
  const third = log({ eventId: event(3), grade: 3, reviewed_at: now + 1, correct: true });
  const data = merge(withLogs(first, second), withLogs(first, third));
  assert.deepEqual(data.logs, [first, second, third]);
  assert.equal(data.reviewCount, 3);
  assert.deepEqual(merge(data, data).logs, data.logs);
  assert.doesNotThrow(() => schema.assertLogContinuation([first, second], data.logs));
  assert.throws(() => schema.assertLogContinuation([first, second], [second, third]), TypeError);
  assert.throws(() => schema.assertLogContinuation([first], [{ ...first, grade: 4 }]), TypeError);
  assert.throws(() => schema.validate(withLogs(first, first)), TypeError);
  assert.throws(() => merge(withLogs(first), withLogs({ ...first, grade: 4 })), TypeError);
  const { correct, ...missingNull } = first;
  assert.throws(() => merge(withLogs(first), withLogs(missingNull)), TypeError);
});

test('legacy same-time multiplicities and distinct grades survive safe merge', () => {
  const first = log({ grade: 1 });
  const second = log({ grade: 3, duration_ms: null });
  const other = log({ card_id: 'w-2', grade: 2 });
  const third = log({ grade: 4 });
  const original = withLogs(first, other, second, first);
  assert.doesNotThrow(() => schema.validate(original));
  assert.deepEqual(merge(original, withLogs(first, second, first, third)).logs, [...original.logs, third]);
  assert.deepEqual(merge(original, original).logs, original.logs);
  const enriched = { ...second, duration_ms: 40 };
  assert.deepEqual(merge(original, withLogs(first, second, first)).logs, original.logs);
  const next = merge(original, withLogs(first, first, enriched));
  assert.deepEqual(next.logs, [first, other, enriched, first]);
  assert.deepEqual(merge(original, withLogs(first, first, enriched, third)).logs, [...next.logs, third]);
  assert.doesNotThrow(() => schema.assertLogContinuation(original.logs, [...next.logs, third]));
  assert.doesNotThrow(() => schema.assertLogContinuation(original.logs, next.logs));
  assert.throws(() => schema.assertLogContinuation(original.logs, [first, other, second]), TypeError);
  assert.throws(() => merge(withLogs(first), withLogs(second)), TypeError);
  assert.throws(() => merge(withLogs(first, first), withLogs(second, second)), TypeError);
});

test('raw keys migrate with their metadata and resolve remaining outbox rows', () => {
  const original = log({ correct: null, elapsed_days: null, s_before: 0, judge: 'ok' });
  const sameTimeAgain = log({ grade: 1, correct: false });
  const unrecorded = log({ card_id: 'w-2', reviewed_at: now + 3, correct: null });
  const oldCard = { state: 'review', deck: 'words', group: 12, first_day: day, last_review: now, reps: 1 };
  const row = (id, kind, payload) => ({ id, kind, payload, createdAt: now + 3, tries: 2 });
  const source = oldRaw({
    cards: { 'w-1': oldCard }, logs: [original, sameTimeAgain], review_count: 77, updated_at: now,
    settings: { wordDataset: 'leap' }, daily: { [day]: { dueDone: 2 } },
    seen: { 'w-1': now }, daily_fixed: { [day]: { dueTotal: 1 } }, last_seen_server_time: now - 5,
    review_extra: { day, n: 25 },
    outbox: [
      row('card:w-1', 'card', { card_id: 'w-1', state: 'relearning', reps: 2, updated_at_ms: now + 3 }),
      row('log:w-1@' + now, 'log', log({ correct: false, elapsed_days: 0, s_before: 0, format: 'type-je' })),
      row('log:w-2@' + (now + 3), 'log', unrecorded),
      row('daily:' + day, 'daily', { day, stats: { dueDone: 5, dueCorrect: 3 } })
    ]
  });
  const unchanged = structuredClone(source);
  const metadata = {};
  const migrated = readLegacy(source, metadata);
  assert.deepEqual(source, unchanged);
  assert.deepEqual(metadata, { reviewExtra: { day, n: 25 } });
  assert.deepEqual(migrated.logs, [{ ...original, format: 'type-je' }, sameTimeAgain, unrecorded]);
  assert.deepEqual(migrated.cards['w-1'], { ...oldCard, state: 'relearning', reps: 2, updated_at_ms: now + 3 });
  assert.equal(migrated.daily[day].dueDone, 5);
  assert.equal(migrated.daily[day].dueCorrect, 3);
  assert.equal(migrated.reviewCount, 77);
  assert.equal(migrated.updatedAt, now);
  assert.deepEqual(migrated.settings, { wordDataset: 'leap' });
  assert.deepEqual(migrated.dailyFixed, { [day]: { dueTotal: 1 } });
  assert.equal(migrated.lastSeenServerTime, now - 5);
  assert.throws(() => readLegacy({ ...source, 'vocaforge:cards': '{' }), TypeError);
  assert.throws(() => readLegacy({ ...source, 'unscoped:unknown': '{}' }), TypeError);
  assert.throws(() => readLegacy(oldRaw({ logs: [original], outbox: [
    row('log:w-1@' + now, 'log', { ...log(), grade: 4 })
  ] })), TypeError);
  const backup = oldRaw({ last_logout_backup: { savedAt: now + 5, updatedAt: now, logsTruncated: true, data: migrated } });
  const logoutMetadata = {};
  assert.deepEqual(readLegacy(backup, logoutMetadata), migrated);
  assert.deepEqual(logoutMetadata, { logsTruncated: true });
  assert.throws(() => readLegacy({ ...backup, ...source }), TypeError);
});

function recoveryFile(data) {
  return {
    type: 'vocaforge-recovery', version: 1, data,
    sha256: createHash('sha256').update(JSON.stringify(data)).digest('hex')
  };
}

function emergencyData() {
  const activeSettings = { reviewPerDay: 22 };
  const state = { value: activeSettings, edit: { id: event(3), at: now }, base: { version: 3, settings: {} }, conflict: null };
  const daily = { [day]: { new: 1, review: 2 } };
  const logs = [log({ correct: null })];
  const queued = [
    { id: 'card:w-1', kind: 'card', payload: { card_id: 'w-1', state: 'review', updated_at_ms: now } },
    { id: 'daily:' + day, kind: 'daily', payload: { day, stats: { dueDone: 4 } } },
    { id: 'daily:' + day, kind: 'daily', payload: { day, stats: { dueDone: 2, dueCorrect: 1 } } },
    { id: 'log:w-1@' + now, kind: 'log', payload: log({ correct: false, s_before: 0 }) }
  ];
  return {
    owner: 'fixture-A', generation: event(2), authGeneration: 2,
    local: packet(snapshot({ logs, reviewCount: 1, settings: activeSettings, daily: { [day]: mergeDailyRecord(daily[day]) } })),
    localRaw: { cards: null, logs: JSON.stringify(logs), daily: JSON.stringify(daily),
      seen: null, reviewCount: null, updatedAt: String(now) },
    settingsRaw: JSON.stringify(state), settings: state,
    pendingAnswer: null, importBackup: null, localDailyRaw: JSON.stringify(daily),
    queueRaw: [JSON.stringify(queued.slice(0, 2)), JSON.stringify(queued.slice(2))],
    pending: queued, queueError: null, guest: [], guestUnreadable: false, guestSettings: null,
    guestClaimed: false, legacyQueue: null, legacyClaimed: false
  };
}

test('known E7/E20 emergency envelopes check the digest and keep safe draft values and queues', async () => {
  const data = emergencyData();
  const file = recoveryFile(data);
  const metadata = {};
  const migrated = await schema.readRecovery(file, 'fixture-A', mergeDailyRecord, metadata);
  assert.equal(migrated.settings.reviewPerDay, 22);
  assert.equal(migrated.cards['w-1'].state, 'review');
  assert.equal(migrated.updatedAt, now);
  assert.equal(migrated.logs[0].correct, null);
  assert.equal(migrated.logs[0].s_before, 0);
  assert.equal(migrated.daily[day].dueDone, 4);
  assert.equal(migrated.daily[day].dueCorrect, 1);
  assert.deepEqual(metadata.settingsDraft, data.settings.edit);
  const preE20 = structuredClone(data);
  delete preE20.queueRaw;
  assert.deepEqual(await schema.readRecovery(recoveryFile(preE20), 'fixture-A', mergeDailyRecord), migrated);
  const modified = structuredClone(file);
  modified.data.settings.value.reviewPerDay++;
  await assert.rejects(schema.readRecovery(modified, 'fixture-A', mergeDailyRecord), /checksum/);
});

test('emergency restoration holds unknown, unresolved, unowned and malformed originals', async () => {
  for (const patch of [
    { owner: 'fixture-B' }, { owner: null }, { pendingAnswer: '{}' }, { importBackup: '{}' },
    { legacyQueue: '[]' }, { guest: [{}] }, { guestSettings: '{}' }, { queueError: 'unreadable' },
    { settingsRaw: '{}' }, { localDailyRaw: '{}' }, { pending: [] }, { queueRaw: ['[{"kind":"daily"'] },
    { unrelated: true }
  ]) {
    const data = { ...emergencyData(), ...patch };
    const metadata = {};
    await assert.rejects(schema.readRecovery(recoveryFile(data), 'fixture-A', mergeDailyRecord, metadata), TypeError);
    assert.deepEqual(metadata, {});
  }
  for (const input of [
    { localRaw: { logs: '{' } },
    { settings: { value: { reviewPerDay: 22 }, base: null, edit: null,
      conflict: { version: 5, settings: { reviewPerDay: 55 } } } }
  ]) {
    const data = emergencyData();
    for (const [key, patch] of Object.entries(input)) Object.assign(data[key], patch);
    await assert.rejects(schema.readRecovery(recoveryFile(data), 'fixture-A', mergeDailyRecord), TypeError);
  }
  await assert.rejects(schema.readRecovery(recoveryFile(emergencyData()), 'tester', mergeDailyRecord), TypeError);
  await assert.rejects(schema.readRecovery({ data: emergencyData() }, 'fixture-A', mergeDailyRecord), TypeError);
});

test('owner-bound emergency conversion uses a separate one-to-one provider registry', async () => {
  const {projectEmergency} = await import('../server/legacy-projection.mjs');
  const user_id = '00000000-0000-4000-8000-000000000010';
  const row = {user_id,provider:'google',provider_id:'42'};
  const source = recoveryFile({...emergencyData(),owner:user_id});
  const raw = JSON.stringify(source);
  const migrated = await projectEmergency(source,[row],'google:42');
  assert.equal(schema.readBackup(migrated,'google:42').settings.reviewPerDay,22);
  assert.equal(migrated.data.logs[0].correct,null);
  assert.equal(JSON.stringify(source),raw);
  assert.throws(()=>schema.readBackup(migrated,'google:43'));
  for (const rows of [[],[row,row],[{...row,provider:'other'}],[{...row,user_id:'other'}],
      [row,{...row,user_id:'not-this-owner'}],[row,{...row,provider_id:'999'}]]) {
    await assert.rejects(projectEmergency(source,rows,'google:42'));
  }
  await assert.rejects(projectEmergency(source,[row],'google:43'));
  await assert.rejects(projectEmergency({...source,sha256:'a'.repeat(64)},[row],'google:42'));
});

test('old Store export: retired values are scoped to legacy input, never current snapshots', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/store-v1.json', import.meta.url)));
  assert.equal(fixture.data.settings.strictInput, false);
  for (const strictInput of [true, false]) for (const game of [null, {}]) {
    const source = structuredClone(fixture);
    Object.assign(source.data.settings, {strictInput, game});
    const original = structuredClone(source);
    const expected = structuredClone(fixture.data);
    delete expected.settings.strictInput;
    const meta = {};
    assert.deepEqual(schema.readBackup(source, 'fixture-A', meta), expected);
    assert.deepEqual(source, original);
    assert.deepEqual(meta.retired, ['strictInput','game']);
    assert.throws(() => schema.validate(source.data));
    assert.throws(() => schema.readBackup({...source, version:2, owner:'fixture-A'}, 'fixture-A'));
    assert.deepEqual(readLegacy(oldRaw({settings:source.data.settings})).settings, expected.settings);
    const logout = {savedAt:now,updatedAt:now,logsTruncated:false,data:source.data};
    assert.deepEqual(readLegacy(oldRaw({last_logout_backup:logout})), {...expected,updatedAt:now});
  }
  for (const invalid of [{strictInput:0}, {game:[]}, {game:{level:1}}, {owner:'fixture-B'}, {bad:0}]) {
    const source = structuredClone(fixture);
    Object.assign(source.data.settings, invalid);
    assert.throws(() => schema.readBackup(source, 'fixture-A'));
    assert.throws(() => readLegacy(oldRaw({settings:source.data.settings})));
  }
  for (const header of [{version:2}, {version:3}, {version:'1'}, {owner:'fixture-B'}, {user_id:'other'}]) {
    assert.throws(() => schema.readBackup({...fixture,...header}, 'fixture-A'));
  }
});

test('shared word aliases merge before event matching, without losing later drill changes', () => {
  const word=JSON.parse(readFileSync(new URL('../public/static/data/words_full.json',import.meta.url))).find(w=>w.id.startsWith('w-'));
  globalThis.__VFApp.DATA.wordsFull = [word];
  const old='wf-'+word.no, id=word.id;
  const legacy = packet(snapshot({
    cards: {[id]:{state:'review',reps:1,last_review:20,first_day:day},[old]:{state:'review',reps:2,last_review:20,updated_at_ms:30}},
    seen:{[old]:30,[id]:20},logs:[log({card_id:old})],reviewCount:4
  }));
  const first=Store.canonicalCloudBackup(schema.readBackup(legacy));
  assert.deepEqual(first.cards, {[id]:{state:'review',reps:2,last_review:20,updated_at_ms:30,first_day:day}});
  assert.deepEqual(first.seen,{[id]:30});
  const again=merge(first,Store.canonicalCloudBackup(schema.readBackup(legacy)),true);
  assert.deepEqual(again.logs,[log({card_id:id})]);
  assert.equal(again.reviewCount,4);
  assert.equal(legacy.data.logs[0].card_id,old);
});
