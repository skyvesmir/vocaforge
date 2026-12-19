import '../../public/static/fsrs-cloud.js';
import { VFSchema } from './schema.mjs';
import { groups, seenIds } from './vocabulary.generated.mjs';

const own = (value, key) => Object.hasOwn(value, key);
const record = value => value !== null && typeof value === 'object' &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const count = value => Number.isSafeInteger(value) && value >= 0;
const timestamp = value => count(value) && value <= 253402300799999;
const offsetValid = value => Number.isInteger(value) && value >= -840 && value <= 840;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const minute = 60_000;
const dayMs = 24 * 60 * minute;
const clockSkew = 5 * minute;
const sessionTrust = 3 * dayMs;
const formats = ['mc-ej', 'mc-je', 'type-je', 'cloze'];
const judges = ['ok', 'close', 'confused', 'wrong'];
const inputs = {
  answer: ['cardId', 'grade', 'correct', 'format', 'judge', 'duration', 'weak', 'startedAt',
    'offset', 'before', 'retention', 'dataset', 'zone', 'sessionId'],
  settings: ['patch', 'prior'],
  seen: ['patch'],
  study: ['day', 'ms'],
  baseline: ['day', 'dueTotal', 'weakTotal']
};

const cardsById = new Map();
for (const [key, sections] of Object.entries(groups)) {
  const [deck, dataset] = key.split(':');
  for (const [group, category, theme, ids] of sections) {
    const metadata = { deck, dataset, group, category, theme };
    for (const id of ids) {
      if (!cardsById.has(id)) cardsById.set(id, []);
      cardsById.get(id).push(metadata);
    }
  }
}
const otherSeenIds = new Set(seenIds);

function bad(field) {
  throw Object.assign(new Error('Invalid VocaForge ' + field), { status: 400 });
}

function conflict(field) {
  throw Object.assign(new Error('VocaForge conflict: ' + field), { status: 409 });
}

function civilDay(ms, offset = 0) {
  return new Date(ms - offset * minute).toISOString().slice(0, 10);
}

function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
  const ms = Date.parse(day);
  return Number.isFinite(ms) && civilDay(ms) === day;
}

function checkSnapshot(fields) {
  try {
    VFSchema.validate({ cards: {}, logs: [], daily: {}, settings: {}, seen: {}, reviewCount: 0, ...fields });
  } catch (error) {
    throw Object.assign(error, { status: 400 });
  }
}

function validateEnvelope(op, now) {
  if (!record(op) || typeof op.id !== 'string' || !uuid.test(op.id) ||
      !own(inputs, op.kind) || !timestamp(op.at) || op.at === 0 || op.at > now + clockSkew) bad('command');
  const allowed = ['id', 'kind', 'at', ...inputs[op.kind]];
  if (Object.keys(op).some(key => !allowed.includes(key))) bad('command field');
}

function timezoneFor(op) {
  if (op.zone === undefined) return null;
  if (typeof op.zone !== 'string' || !/^[A-Za-z0-9_+\/-]{1,80}$/.test(op.zone)) bad('time zone');
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone: op.zone, timeZoneName: 'longOffset' });
  } catch {
    bad('time zone');
  }
  const offsetAt = ms => {
    const parts = formatter.formatToParts(ms);
    const gmt = parts.find(part => part.type === 'timeZoneName').value;
    if (gmt === 'GMT') return 0;
    const [, sign, hours, minutes] = /^GMT([+-])(\d{2}):(\d{2})(?::\d{2})?$/.exec(gmt) || [];
    if (!sign) return NaN;
    return (sign === '+' ? -1 : 1) * (60 * Number(hours) + Number(minutes));
  };
  return offsetAt(op.at) === op.offset ? offsetAt : null;
}

function fsrsFor(id, settings, offsetFor) {
  // Keep the browser's local-date FSRS behavior independent of the server's own timezone.
  class ReviewDate extends Date {
    localTime() { return new Date(this.getTime() - offsetFor(this.getTime()) * minute); }
    getFullYear() { return this.localTime().getUTCFullYear(); }
    getMonth() { return this.localTime().getUTCMonth(); }
    getDate() { return this.localTime().getUTCDate(); }
  }
  const engine = globalThis.VFCloudFSRS.forAnswer(id, ReviewDate);
  if (settings.fsrsWeightsEngine === engine.version && settings.fsrsWeights) engine.setWeights(settings.fsrsWeights);
  return engine;
}

function metadataFor(op, settings) {
  if (typeof op.cardId !== 'string') bad('card ID');
  const variants = cardsById.get(op.cardId);
  if (!variants) bad('card ID');
  const deck = variants[0].deck;
  const configured = deck === 'words' ? settings.wordDataset : settings.phraseDataset;
  const dataset = op.dataset ?? configured;
  const chosen = variants.find(item => item.dataset === dataset);
  if (own(op, 'dataset') && !chosen) bad('card dataset');
  return chosen || variants[0];
}

function answer(state, op, now) {
  if (![1, 2, 3, 4].includes(op.grade) || typeof op.correct !== 'boolean' ||
      !formats.includes(op.format) || (op.judge !== null && !judges.includes(op.judge)) ||
      !Number.isSafeInteger(op.duration) || typeof op.weak !== 'boolean' ||
      !timestamp(op.startedAt) || !offsetValid(op.offset) || !count(op.before) ||
      (op.sessionId !== undefined && (typeof op.sessionId !== 'string' || !uuid.test(op.sessionId))) ||
      !Number.isFinite(op.retention) || op.retention <= 0 || op.retention >= 1) bad('answer');

  const metadata = metadataFor(op, state.settings);
  const day = civilDay(op.at, op.offset);
  if (!validDay(day)) bad('answer date');
  const offsetAt = timezoneFor(op);
  const offsets = new Map([[op.at, op.offset]]);
  function offsetFor(ms) {
    if (!offsets.has(ms)) {
      const value = offsetAt?.(ms);
      offsets.set(ms, offsetValid(value) ? value : op.offset);
    }
    return offsets.get(ms);
  }
  const fsrs = fsrsFor(op.id, state.settings, offsetFor);
  const before = state.cards[op.cardId] || { state: 'new', stability: 0, difficulty: 0, reps: 0, lapses: 0 };
  const previousReps = before.reps || 0;
  const lastTouched = Math.max(before.last_review || 0, before.updated_at_ms || 0);
  // A later answer can be replayed against already accepted reviews. An older answer
  // cannot be inserted into the scheduler's history without changing accepted reviews.
  if (op.before > previousReps || op.at < lastTouched) conflict('card history');
  if (op.weak && !fsrs.isLeech(before)) conflict('weak card');

  const { deck, group, category, theme } = metadata;
  const wasNew = before.state === 'new' || before.state == null;
  const common = {
    reps: previousReps + 1,
    lapses: (before.lapses || 0) + (op.grade === 1 ? 1 : 0),
    deck, group
  };
  let card, log;
  if (op.weak) {
    card = { ...before, ...common, updated_at_ms: op.at };
  } else {
    const result = fsrs.schedule(before, op.grade, op.retention, op.at);
    card = {
      state: result.state, stability: result.stability, difficulty: result.difficulty,
      due: result.due, last_review: result.last_review, ...common
    };
    const firstDay = before.first_day || (before.state === 'new' ? day : undefined);
    if (firstDay) card.first_day = firstDay;
    log = {
      eventId: op.id, card_id: op.cardId, reviewed_at: op.at, grade: op.grade, format: op.format,
      elapsed_days: result.elapsed_days, correct: op.correct, judge: op.judge, duration_ms: op.duration,
      s_before: before.stability || 0, d_before: before.difficulty || 0,
      s_after: result.stability, d_after: result.difficulty
    };
  }
  card.is_leech = fsrs.isLeech(card);

  const daily = structuredClone(state.daily[day] || {});
  const reviewDay = before.last_review && civilDay(before.last_review, offsetFor(before.last_review));
  const countsToday = !op.weak && reviewDay !== day;
  const due = !wasNew && countsToday;
  if (countsToday) add(daily, wasNew ? 'new' : 'review');
  if (due) {
    add(daily, 'dueDone');
    if (op.correct) add(daily, 'dueCorrect');
  } else if (previousReps === 0 && op.correct) {
    add(daily, 'newFirstPassed');
  }
  if (op.weak) add(daily, 'weakDone');
  if (category) {
    daily.categories ??= [];
    if (!daily.categories.includes(category)) daily.categories.push(category);
  }
  if (theme) {
    daily.themes ??= {};
    const tally = daily.themes[theme] ??= { done: 0, correct: 0 };
    tally.done++;
    if (op.correct) tally.correct++;
  }
  const patch = { cards: { [op.cardId]: card }, daily: { [day]: daily } };
  const session = countSession(state, daily, op, now, due);
  if (session) patch.sessions = { [op.sessionId]: session };
  if (log) {
    patch.log = log;
    patch.reviewCount = state.reviewCount + 1;
  }
  checkSnapshot({ cards: patch.cards, daily: patch.daily, reviewCount: patch.reviewCount ?? 0, logs: log ? [log] : [] });
  return patch;
}

function add(record, key, by = 1) {
  record[key] = (record[key] || 0) + by;
}

function countSession(state, daily, op, now, due) {
  const same = op.sessionId && state.sessions?.[op.sessionId];
  if (same && same.startedAt !== op.startedAt) conflict('session start');
  if (!due && !same) return;
  const dueDone = (same?.dueDone || 0) + (due ? 1 : 0);
  if (!count(dueDone)) bad('session review count');
  const recordedAt = same?.recordedAt ?? (op.startedAt === 0 || op.startedAt > Math.min(op.at, now) + clockSkew
    ? null : Math.max(op.startedAt, now - sessionTrust));
  if (recordedAt !== null) {
    const started = new Date(recordedAt).toISOString();
    setSession(daily, started, dueDone, !op.sessionId);
  }
  if (op.sessionId && (!same || due || recordedAt !== same.recordedAt)) {
    return { startedAt: op.startedAt, recordedAt, dueDone };
  }
}

function setSession(daily, started, dueDone, addToExisting) {
  daily.sessionStarts ??= [];
  const existing = daily.sessionStarts.find(entry => entry.startedAt === started);
  if (existing) existing.dueDone = addToExisting ? existing.dueDone + 1 : Math.max(existing.dueDone, dueDone);
  else daily.sessionStarts.push({ startedAt: started, dueDone });
}

function identical(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => value === right[index]);
  }
  if (record(left) && record(right)) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key => own(right, key) && left[key] === right[key]);
  }
  return false;
}

function settingChange(state, op) {
  if (!record(op.patch) || !record(op.prior)) bad('settings change');
  const keys = Object.keys(op.patch);
  if (keys.length === 0 || keys.length !== Object.keys(op.prior).length ||
      keys.some(key => !own(op.prior, key))) bad('settings prior');
  checkSnapshot({ settings: op.patch });
  checkSnapshot({ settings: Object.fromEntries(Object.entries(op.prior).filter(([, value]) => value !== null)) });

  const settings = { ...state.settings };
  const settingTimes = { ...state.settingTimes };
  for (const key of keys) {
    const current = own(settings, key) ? settings[key] : null;
    if (own(settings, key) && identical(current, op.patch[key])) continue;
    if (!identical(current, op.prior[key])) conflict('settings ' + key);
    settings[key] = op.patch[key];
    settingTimes[key] = Math.max(settingTimes[key] || 0, op.at);
  }
  return { settings, settingTimes, settingsAt: Math.max(state.settingsAt || 0, ...Object.values(settingTimes)) };
}

function seenChange(state, op, now) {
  if (!record(op.patch) || Object.keys(op.patch).length === 0 || Object.keys(op.patch).length > 32) bad('seen cards');
  const seen = {};
  for (const [id, at] of Object.entries(op.patch)) {
    if ((!cardsById.has(id) && !otherSeenIds.has(id)) || !timestamp(at) || at > now + clockSkew) bad('seen card');
    seen[id] = Math.max(at, state.seen[id] || 0);
  }
  return { seen };
}

function dayChange(state, op) {
  if (!validDay(op.day)) bad('date');
  const daily = { ...state.daily[op.day] };
  if (op.kind === 'study') {
    if (!count(op.ms) || op.ms < 1 || op.ms > 25 * 60 * minute) bad('study duration');
    add(daily, 'studyMs', op.ms);
    if (!count(daily.studyMs)) bad('daily study duration');
    return { daily: { [op.day]: daily } };
  }

  const fields = ['dueTotal', 'weakTotal'].filter(key => own(op, key));
  if (!fields.length || fields.some(key => !count(op[key]) || op[key] > cardsById.size)) bad('daily baseline');
  const fixed = { ...state.dailyFixed?.[op.day] };
  for (const key of fields) {
    if (fixed[key]) continue;
    if (!(daily[key] > 0)) daily[key] = op[key];
    fixed[key] = 1;
  }
  return { daily: { [op.day]: daily }, dailyFixed: { [op.day]: fixed } };
}

export async function reduce(state, op, now) {
  validateEnvelope(op, now);
  let patch;
  if (op.kind === 'answer') patch = answer(state, op, now);
  else if (op.kind === 'settings') patch = settingChange(state, op);
  else if (op.kind === 'seen') patch = seenChange(state, op, now);
  else patch = dayChange(state, op);
  return { ...patch, updatedAt: Math.max(state.updatedAt || 0, now) };
}
