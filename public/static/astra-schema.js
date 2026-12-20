/* Shared validation and merge rules for Astra snapshots. */
(function (global) {
  'use strict';

  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const plainObject = value => {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  };
  const forbiddenKey = key => has(Object.prototype, key) || key === 'prototype';
  const fail = field => { throw new TypeError('Invalid VocaForge ' + field); };
  const finite = Number.isFinite;
  const integer = Number.isSafeInteger;
  const count = value => integer(value) && value >= 0;
  const timestamp = value => count(value) && value <= 253402300799999;
  const nonnegative = value => finite(value) && value >= 0;
  const bool = value => typeof value === 'boolean';
  const oneOf = (...values) => value => values.includes(value);
  const nullable = check => value => value === null || check(value);
  const pattern = re => value => typeof value === 'string' && re.test(value);
  const uuid = pattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const ownerId = pattern(/^[a-zA-Z0-9:_-]{1,80}$/);
  const sensitiveToken = /(?:^|[ :/])(?:bearer +[a-z0-9]|basic +[a-z0-9]|sb_(?:secret|publishable)_|sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|(?:akia|asia)[a-z0-9]{12,})/i;

  function validDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
    const day = new Date(value + 'T00:00:00.000Z');
    return finite(day.getTime()) && day.toISOString().slice(0, 10) === value;
  }

  function isoTime(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
    const parsed = new Date(value);
    return validDay(value.slice(0, 10)) && finite(parsed.getTime()) && parsed.toISOString() === value;
  }

  function record(value, fields, required, label) {
    if (!plainObject(value)) fail(label);
    for (const key of Object.keys(value)) {
      if (!has(fields, key) || !fields[key](value[key])) fail(label);
    }
    for (const key of required) {
      if (!has(value, key)) fail(label);
    }
    return true;
  }

  function values(value, keyCheck, entryCheck, label) {
    if (!plainObject(value)) fail(label);
    for (const key of Object.keys(value)) {
      if (forbiddenKey(key) || !keyCheck(key) || !entryCheck(value[key])) fail(label);
    }
    return true;
  }

  function list(value, entryCheck) {
    if (!Array.isArray(value)) return false;
    for (const entry of value) {
      if (!entryCheck(entry)) return false;
    }
    return true;
  }

  const cardId = value => {
    if (typeof value !== 'string' || forbiddenKey(value)) return false;
    // Keep opaque IDs from earlier datasets in the ID fields only.
    return /^[a-zA-Z0-9]+(?:[-_][a-zA-Z0-9]+)*$/.test(value) && value.length <= 40
      && !sensitiveToken.test(value);
  };

  const labelChars = pattern(/^[\p{L}\p{N}・･ー〜～／/、。:：()（）#&＋+!！?？. -]{1,100}$/u);
  const labelText = value => labelChars(value) && !sensitiveToken.test(value);
  const category = value => typeof value === 'string'
    && /^(単語|熟語|語根):/.test(value) && labelText(value.slice(value.indexOf(':') + 1));
  const deck = oneOf('words', 'phrases', 'etym', 'weak');
  const format = oneOf('mc-ej', 'mc-je', 'type-je', 'cloze');
  const cardFields = {
    state: nullable(oneOf('new', 'learning', 'review', 'relearning')),
    stability: nonnegative, difficulty: nonnegative, due: nullable(timestamp),
    last_review: nullable(timestamp), reps: count, lapses: count,
    is_leech: bool, suspended: bool, deck,
    group: nullable(value => count(value) || labelText(value)),
    first_day: nullable(validDay), updated_at_ms: timestamp
  };
  const cardState = value => record(value, cardFields, ['state'], 'card');

  const logFields = {
    card_id: cardId, reviewed_at: timestamp, grade: oneOf(1, 2, 3, 4), eventId: uuid,
    format: nullable(format), elapsed_days: nullable(nonnegative), correct: nullable(bool),
    judge: nullable(oneOf('ok', 'close', 'confused', 'wrong')), duration_ms: nullable(integer),
    s_before: nullable(nonnegative), d_before: nullable(nonnegative),
    s_after: nullable(nonnegative), d_after: nullable(nonnegative)
  };
  const logKeys = Object.keys(logFields);
  const reviewLog = value => record(value, logFields, ['card_id', 'reviewed_at', 'grade'], 'review log');

  function logIdentity(log) {
    return log.eventId || 'legacy:' + log.card_id + '@' + log.reviewed_at;
  }

  function sameLog(a, b) {
    return logKeys.every(key => has(a, key) === has(b, key) && a[key] === b[key]);
  }

  // The signature distinguishes an absent property from an explicit NULL.
  function logSignature(log) {
    return JSON.stringify(logKeys.map(key => has(log, key) ? [log[key]] : []));
  }

  function compatibleLegacyLogs(a, b) {
    return logKeys.every(key => a[key] == null || b[key] == null || a[key] === b[key]);
  }

  function mergeSameLog(a, b) {
    if (a.eventId) {
      if (!sameLog(a, b)) fail('review log identity conflict');
      return a;
    }

    // Legacy rows from the old outbox and cloud can omit local-only fields,
    // or represent data they never recorded as NULL.
    if (!compatibleLegacyLogs(a, b)) fail('legacy review log conflict');
    let combined = a;
    for (const key of logKeys) {
      if ((!has(a, key) && has(b, key)) || (a[key] === null && b[key] != null)) {
        if (combined === a) combined = { ...a };
        combined[key] = b[key];
      }
    }
    return combined;
  }

  function logsByIdentity(logs) {
    const byId = new Map();
    for (const log of logs) {
      const id = logIdentity(log);
      const existing = byId.get(id);
      if (!existing) {
        byId.set(id, [log]);
      } else {
        if (log.eventId) fail('duplicate review event');
        existing.push(log);
      }
    }
    return byId;
  }

  function unmatchedLogs(source, other) {
    const available = new Map();
    for (const log of other) {
      const key = logSignature(log);
      available.set(key, (available.get(key) || 0) + 1);
    }
    return source.filter(log => {
      const key = logSignature(log);
      const count = available.get(key) || 0;
      if (!count) return true;
      available.set(key, count - 1);
      return false;
    });
  }

  function mergeLogGroup(a, b) {
    if (!a) return b;
    if (!b) return a;
    if (a[0].eventId) {
      mergeSameLog(a[0], b[0]);
      return a;
    }
    if (a.length === 1 && b.length === 1 && sameLog(a[0], b[0])) return a;
    const unmatchedA = unmatchedLogs(a, b);
    const unmatchedB = unmatchedLogs(b, a);
    if (!unmatchedB.length) return a;
    if (!unmatchedA.length) return a.concat(unmatchedB);
    if (unmatchedA.length === 1 || unmatchedB.length === 1) {
      const singleOnLeft = unmatchedA.length === 1;
      const single = (singleOnLeft ? unmatchedA : unmatchedB)[0];
      const choices = (singleOnLeft ? unmatchedB : unmatchedA).filter(log => compatibleLegacyLogs(log, single));
      if (choices.length === 1) {
        const left = singleOnLeft ? single : choices[0];
        const right = singleOnLeft ? choices[0] : single;
        const replacement = mergeSameLog(left, right);
        const additions = unmatchedB.filter(log => log !== right);
        if (replacement === left && !additions.length) return a;
        const result = a.concat(additions);
        result[a.lastIndexOf(left)] = replacement;
        return result;
      }
    }
    fail('ambiguous legacy review logs');
  }

  function assertLogContinuation(previousLogs, nextLogs) {
    const next = logsByIdentity(nextLogs);
    for (const [id, previous] of logsByIdentity(previousLogs)) {
      const candidate = next.get(id);
      if (!candidate || mergeLogGroup(candidate, previous) !== candidate) fail('review log history');
    }
  }

  function mergeLogs(local, remote) {
    const groups = logsByIdentity(local);
    const additions = new Map();
    for (const [id, group] of logsByIdentity(remote)) {
      const existing = groups.get(id);
      const merged = mergeLogGroup(existing, group);
      groups.set(id, merged);
      for (let i = existing?.length || 0; i < merged.length; i++) {
        const added = merged[i];
        additions.set(added, (additions.get(added) || 0) + 1);
      }
    }
    const offsets = new Map();
    const logs = local.map(log => {
      const id = logIdentity(log);
      const offset = offsets.get(id) || 0;
      offsets.set(id, offset + 1);
      return groups.get(id)[offset];
    });
    for (const log of remote) {
      const remaining = additions.get(log) || 0;
      if (remaining) {
        additions.set(log, remaining - 1);
        logs.push(log);
      }
    }
    logs.sort((a, b) => a.reviewed_at - b.reviewed_at);
    return logs;
  }

  const dailyFields = {
    new: count, review: count, studyMs: count, dueTotal: count, dueDone: count, dueCorrect: count,
    newFirstPassed: count, weakTotal: count, weakDone: count,
    sessionStarts: value => list(value, entry =>
      record(entry, { startedAt: isoTime, dueDone: count }, ['startedAt', 'dueDone'], 'daily session')),
    categories: value => list(value, category),
    themes: value => values(value, labelText, entry =>
      record(entry, { done: count, correct: count }, ['done', 'correct'], 'daily theme'), 'daily themes'),
    game: value => record(value, { stageClears: count, bossChallenges: count, upgrades: count, dispatches: count }, [], 'daily game')
  };
  const dailyRecord = value => record(value, dailyFields, [], 'daily record');
  const dailyFixed = value => values(value, validDay, entry => record(entry,
    { dueTotal: oneOf(1), weakTotal: oneOf(1) }, [], 'daily flags'), 'daily flags');
  const reviewExtra = value => record(value, { day: validDay, n: count }, ['day', 'n'], 'extra reviews');

  const settingFields = {
    requestRetention: value => finite(value) && value > 0 && value < 1,
    newPerDay: count, reviewPerDay: count, reviewCapEnabled: bool,
    interleave: bool, onScreenKeyboard: bool, leechThreshold: count, sectionNewLimit: count,
    formats: value => record(value, { 'mc-ej': bool, 'mc-je': bool, 'type-je': bool, cloze: bool }, [], 'question formats'),
    wordDataset: oneOf('target1900', 'full', 'leap'),
    phraseDataset: oneOf('target1000', 'full'), studyTimeAskOnReturn: bool,
    fsrsWeights: nullable(value => Array.isArray(value) && value.length === 35 && list(value, finite)),
    fsrsWeightsEngine: nullable(pattern(/^fsrs[4567](?:[-.][a-z0-9]+){0,5}$/i)),
    fsrsOptimizedAt: nullable(timestamp), fsrsOptimizedReviews: count
  };
  const settingTimes = Object.fromEntries(Object.keys(settingFields).map(key => [key, timestamp]));
  const dataFields = {
    cards: value => values(value, cardId, cardState, 'cards'),
    logs: value => list(value, reviewLog),
    daily: value => values(value, validDay, dailyRecord, 'days'),
    settings: value => record(value, settingFields, [], 'settings'),
    seen: value => values(value, cardId, timestamp, 'seen cards'),
    reviewCount: count, updatedAt: timestamp, settingsAt: timestamp,
    settingTimes: value => record(value, settingTimes, [], 'settings timestamps'),
    dailyFixed, lastSeenServerTime: timestamp
  };

  function validate(data) {
    record(data, dataFields, ['cards', 'logs', 'daily', 'settings', 'seen', 'reviewCount'], 'snapshot');
    if (data.reviewCount < data.logs.length) fail('review count');
    if (data.settingTimes && Object.keys(data.settingTimes).some(key => !has(data.settings, key))) fail('settings timestamp without value');
    logsByIdentity(data.logs);
    return data;
  }

  const union = (a, b) => new Set([...Object.keys(a), ...Object.keys(b)]);
  const touchedAt = card => card.updated_at_ms || card.last_review || 0;

  function selectCard(local, remote) {
    if (!local) return remote;
    if (!remote) return local;
    const byTime = touchedAt(local) - touchedAt(remote);
    if (byTime) return byTime > 0 ? local : remote;
    return (local.reps || 0) > (remote.reps || 0) ? local : remote;
  }

  function mergeCard(local, remote) {
    const winner = selectCard(local, remote);
    if (!local || !remote) return winner;
    const other = winner === local ? remote : local;
    const missing = {};
    for (const key of ['deck', 'group', 'first_day', 'suspended']) {
      if (!has(winner, key) && has(other, key)) missing[key] = other[key];
    }
    return Object.keys(missing).length ? { ...winner, ...missing } : winner;
  }

  function mergeSettings(local, remote, manual) {
    const localTime = local.settingsAt ?? local.updatedAt ?? 0;
    const remoteTime = remote.settingsAt ?? remote.updatedAt ?? 0;
    if (local.settingTimes || remote.settingTimes) {
      const settings = {};
      const settingTimes = {};
      for (const key of union(local.settings, remote.settings)) {
        const left = local.settingTimes ? (local.settingTimes[key] ?? 0) : localTime;
        const right = remote.settingTimes ? (remote.settingTimes[key] ?? 0) : remoteTime;
        const useRemote = has(remote.settings, key) && (manual || !has(local.settings, key) || right > left);
        settings[key] = useRemote ? remote.settings[key] : local.settings[key];
        const time = useRemote ? right : left;
        const sourceTimes = (useRemote ? remote : local).settingTimes;
        if (time > 0 || (sourceTimes && has(sourceTimes, key))) settingTimes[key] = time;
      }
      return { settings, settingTimes, settingsAt: Math.max(localTime, remoteTime) };
    }
    const localHasSettings = has(local, 'settingsAt') || Object.keys(local.settings).length > 0;
    const remoteHasSettings = has(remote, 'settingsAt') || Object.keys(remote.settings).length > 0;
    const useRemote = remoteHasSettings && (!localHasSettings || remoteTime > localTime);
    const settings = manual ? { ...local.settings, ...remote.settings } : useRemote ? remote.settings : local.settings;
    if (!has(local, 'settingsAt') && !has(remote, 'settingsAt')) return { settings };
    return { settings, settingsAt: manual ? Math.max(localTime, remoteTime) : useRemote ? remoteTime : localTime };
  }

  function merge(local, remote, mergeDailyRecord, manual = false) {
    validate(local);
    validate(remote);
    const cards = {};
    for (const id of union(local.cards, remote.cards)) {
      cards[id] = mergeCard(local.cards[id], remote.cards[id]);
    }
    const logs = mergeLogs(local.logs, remote.logs);

    const daily = {};
    for (const day of union(local.daily, remote.daily)) {
      const left = local.daily[day];
      const right = remote.daily[day];
      daily[day] = left && right ? mergeDailyRecord(left, right) : left || right;
    }
    const seen = { ...local.seen };
    for (const id of Object.keys(remote.seen)) {
      seen[id] = Math.max(seen[id] || 0, remote.seen[id]);
    }
    const localTime = local.updatedAt || 0;
    const remoteTime = remote.updatedAt || 0;
    const merged = {
      cards, logs, daily, seen, updatedAt: Math.max(localTime, remoteTime),
      ...mergeSettings(local, remote, manual),
      reviewCount: Math.max(local.reviewCount, remote.reviewCount, logs.length)
    };

    if (local.dailyFixed || remote.dailyFixed) {
      const left = local.dailyFixed || {};
      const right = remote.dailyFixed || {};
      merged.dailyFixed = {};
      for (const day of union(left, right)) {
        merged.dailyFixed[day] = { ...left[day], ...right[day] };
      }
    }
    if (has(local, 'lastSeenServerTime') || has(remote, 'lastSeenServerTime')) {
      merged.lastSeenServerTime = Math.max(local.lastSeenServerTime || 0, remote.lastSeenServerTime || 0);
    }
    return validate(merged);
  }

  const backupFields = {
    app: oneOf('vocaforge'), type: oneOf('vocaforge-backup'), version: oneOf(1, 2),
    exportedAt: isoTime, data: validate
  };

  // Store.setSettings preserved retired keys whenever the user changed any
  // preference. Only project known inert values at the legacy input boundary.
  // Do not change the original, the wire schema, or the current grading policy.
  function legacySettings(settings, metadata) {
    if (!plainObject(settings)) fail('settings');
    const next = { ...settings };
    const retired = [];
    if (has(next, 'strictInput') && bool(next.strictInput)) {
      delete next.strictInput;
      retired.push('strictInput');
    }
    if (has(next, 'game') && (next.game === null ||
        (plainObject(next.game) && !Object.keys(next.game).length))) {
      delete next.game;
      retired.push('game');
    }
    record(next, settingFields, [], 'settings');
    if (metadata && retired.length) metadata.retired = retired;
    return next;
  }

  function legacySnapshot(data, metadata) {
    if (!plainObject(data) || !has(data, 'settings')) fail('snapshot');
    return validate({ ...data, settings: legacySettings(data.settings, metadata) });
  }

  function readBackup(obj, owner, metadata) {
    const required = Object.keys(backupFields);
    if (!plainObject(obj)) fail('backup');
    if (obj.version === 1) {
      record(obj, { ...backupFields, data: plainObject }, required, 'backup');
      return legacySnapshot(obj.data, metadata);
    }
    if (obj.version !== 2) fail('backup version');
    if (!ownerId(owner) || obj.owner !== owner) fail('backup owner');
    record(obj, { ...backupFields, owner: oneOf(owner), reviewExtra }, [...required, 'owner'], 'backup');
    if (metadata && has(obj, 'reviewExtra')) metadata.reviewExtra = obj.reviewExtra;
    return obj.data;
  }

  const legacyFieldNames = {
    'vocaforge:cards': 'cards',
    'vocaforge:logs': 'logs',
    'vocaforge:daily': 'daily',
    'vocaforge:settings': 'settings',
    'vocaforge:seen': 'seen',
    'vocaforge:review_count': 'reviewCount',
    'vocaforge:updated_at': 'updatedAt',
    'vocaforge:daily_fixed': 'dailyFixed',
    'vocaforge:last_seen_server_time': 'lastSeenServerTime'
  };
  const outboxKey = 'vocaforge:outbox';
  const logoutKey = 'vocaforge:last_logout_backup';
  const reviewExtraKey = 'vocaforge:review_extra';
  const legacyKeys = Object.freeze([...Object.keys(legacyFieldNames), outboxKey, logoutKey, reviewExtraKey]);
  const blank = () => ({ cards: {}, logs: [], daily: {}, settings: {}, seen: {}, reviewCount: 0 });
  const idString = value => typeof value === 'string';
  const oldOutboxCard = {
    card_id: cardId, state: cardFields.state, due: cardFields.due,
    stability: nonnegative, difficulty: nonnegative, reps: count, lapses: count,
    last_review: cardFields.last_review, suspended: bool, updated_at_ms: timestamp
  };
  const oldOutboxLog = Object.fromEntries(Object.entries(logFields).filter(([key]) => !['eventId', 'judge'].includes(key)));

  function equalJson(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => has(b, key) && equalJson(a[key], b[key]));
  }

  function queueRows(items, mergeDailyRecord, multipleBoxes) {
    const byId = new Map();
    const fields = { id: idString, kind: oneOf('card', 'log', 'daily'), createdAt: timestamp,
      tries: count, payload: plainObject };
    for (const item of items) {
      record(item, fields, multipleBoxes ? ['id', 'kind', 'payload'] : Object.keys(fields), 'outbox item');
      const payload = item.payload;
      let expectedId;
      if (item.kind === 'card') {
        record(payload, oldOutboxCard, ['card_id', 'state', 'updated_at_ms'], 'outbox card');
        expectedId = 'card:' + payload.card_id;
      } else if (item.kind === 'log') {
        record(payload, oldOutboxLog, ['card_id', 'reviewed_at', 'grade'], 'outbox log');
        expectedId = 'log:' + payload.card_id + '@' + payload.reviewed_at;
      } else {
        record(payload, { day: validDay, stats: dailyRecord }, ['day', 'stats'], 'outbox day');
        expectedId = 'daily:' + payload.day;
      }
      if (item.id !== expectedId) fail('outbox item identity');
      const previous = byId.get(item.id);
      if (!previous) {
        byId.set(item.id, item);
      } else if (!multipleBoxes) {
        fail('outbox item identity');
      } else if (item.kind === 'daily') {
        byId.set(item.id, { ...item, payload: { day: payload.day,
          stats: mergeDailyRecord(previous.payload.stats, payload.stats) } });
      } else if (item.kind === 'card' && previous.payload.updated_at_ms !== payload.updated_at_ms) {
        if (previous.payload.updated_at_ms < payload.updated_at_ms) byId.set(item.id, item);
      } else if (!equalJson(previous.payload, payload)) {
        fail('outbox payload conflict');
      }
    }
    return byId.values();
  }

  function mergeLegacyOutbox(data, items, mergeDailyRecord, multipleBoxes = false) {
    const pending = blank();
    const localLogs = logsByIdentity(data.logs);
    const enriched = new Map();
    const newLogs = [];
    for (const item of queueRows(items, mergeDailyRecord, multipleBoxes)) {
      const payload = item.payload;

      if (item.kind === 'card') {
        const { card_id: id, ...state } = payload;
        // The queue never included metadata such as deck, group or first_day.
        // Preserve them from the saved card when a newer queued state wins.
        const local = data.cards[id];
        if (selectCard(local, state) === state) pending.cards[id] = { ...local, ...state };
      } else if (item.kind === 'log') {
        const existing = localLogs.get(logIdentity(payload));
        if (!existing) {
          newLogs.push(payload);
        } else {
          const matches = existing.filter(log => compatibleLegacyLogs(payload, log));
          if (!matches.length) fail('outbox log conflict');
          // Earlier queue serializers projected an unknown value to false or
          // zero. Use the row copy for non-lossy fields and keep known NULLs.
          const detail = { ...payload };
          for (const key of logKeys) if (detail[key] === null) delete detail[key];
          if (detail.correct === false) delete detail.correct;
          if (detail.elapsed_days === 0) delete detail.elapsed_days;
          if (matches.some(log => mergeSameLog(log, detail) === log)) continue;
          if (matches.length !== 1) fail('ambiguous outbox log');
          enriched.set(matches[0], mergeSameLog(matches[0], detail));
        }
      } else {
        pending.daily[payload.day] = payload.stats;
      }
    }
    const logs = data.logs.map(log => enriched.get(log) || log).concat(newLogs);
    return merge({ ...data, logs, reviewCount: Math.max(data.reviewCount, logs.length) }, pending, mergeDailyRecord);
  }

  function readLegacy(raw, owner, mergeDailyRecord, metadata) {
    // The caller verifies the provenance of these ownerless keys.
    if (!ownerId(owner) || !plainObject(raw)) fail('legacy owner or source');
    const parsed = {};
    for (const key of Object.keys(raw)) {
      if (!legacyKeys.includes(key) || typeof raw[key] !== 'string') fail('legacy key or value');
      try { parsed[key] = JSON.parse(raw[key]); } catch { fail('legacy JSON'); }
    }
    if (!Object.keys(parsed).length) fail('empty legacy source');

    if (has(parsed, logoutKey)) {
      // The logout snapshot can belong to an earlier user of the device.
      if (Object.keys(parsed).length !== 1) fail('mixed legacy sources');
      const logout = parsed[logoutKey];
      const fields = { savedAt: timestamp, updatedAt: timestamp, logsTruncated: bool, data: plainObject };
      record(logout, fields, Object.keys(fields), 'logout backup');
      const snapshot = { ...legacySnapshot(logout.data, metadata), updatedAt: logout.updatedAt };
      if (metadata) metadata.logsTruncated = logout.logsTruncated;
      return snapshot;
    }

    if (has(parsed, reviewExtraKey)) reviewExtra(parsed[reviewExtraKey]);
    const data = blank();
    for (const [key, field] of Object.entries(legacyFieldNames)) {
      if (has(parsed, key)) {
        if (field === 'settings') parsed[key] = legacySettings(parsed[key], metadata);
        if (!dataFields[field](parsed[key])) fail('legacy field');
        data[field] = parsed[key];
      }
    }
    data.reviewCount = Math.max(data.reviewCount, data.logs.length);
    validate(data);
    let snapshot = data;
    if (has(parsed, outboxKey)) {
      if (!Array.isArray(parsed[outboxKey])) fail('outbox');
      snapshot = mergeLegacyOutbox(data, parsed[outboxKey], mergeDailyRecord);
    }
    if (metadata && has(parsed, reviewExtraKey)) metadata.reviewExtra = parsed[reviewExtraKey];
    return snapshot;
  }

  const inertId = value => ownerId(value) && cardId(value);
  const recoveryKeys = ['cards', 'logs', 'daily', 'seen', 'reviewCount', 'updatedAt'];
  const settingsRecord = value => record(value, settingFields, [], 'settings');
  const recoveryBase = value => record(value, { version: count, settings: nullable(settingsRecord) },
    ['version', 'settings'], 'recovery settings base');
  const recoveryEdit = value => record(value, { id: inertId, at: timestamp }, ['id', 'at'], 'recovery settings edit');
  const recoverySettings = value => record(value, {
    value: settingsRecord, base: nullable(recoveryBase), edit: nullable(recoveryEdit), conflict: oneOf(null)
  }, ['value', 'base', 'edit', 'conflict'], 'recovery settings');
  const rawText = value => typeof value === 'string';

  function parseText(value) {
    try { return JSON.parse(value); }
    catch { fail('recovery JSON'); }
  }

  async function readRecovery(file, owner, mergeDailyRecord, metadata) {
    if (!ownerId(owner) || ['guest', 'tester'].includes(owner)) fail('recovery owner');
    const header = {
      type: oneOf('vocaforge-recovery'), version: oneOf(1), data: plainObject,
      sha256: pattern(/^[0-9a-f]{64}$/)
    };
    record(file, header, Object.keys(header), 'recovery envelope');
    const source = JSON.stringify(file.data);
    const expectedChecksum = file.sha256;
    const digest = await global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
    const checksum = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (expectedChecksum !== checksum) fail('recovery checksum');

    // Verify the same serialized image used for the digest after the asynchronous
    // check; a change to the caller's input cannot replace the verified fields.
    const data = parseText(source);
    const fields = {
      owner: oneOf(owner), generation: nullable(inertId), authGeneration: count,
      local: value => plainObject(value) && value.version === 1 && record(value, backupFields, Object.keys(backupFields), 'recovery snapshot'),
      localRaw: value => record(value, Object.fromEntries(recoveryKeys.map(key => [key, nullable(rawText)])),
        recoveryKeys, 'recovery raw storage'),
      settingsRaw: nullable(rawText), settings: recoverySettings,
      pendingAnswer: oneOf(null), importBackup: oneOf(null), localDailyRaw: nullable(rawText),
      queueRaw: value => list(value, rawText), pending: Array.isArray, queueError: oneOf(null),
      guest: value => Array.isArray(value) && value.length === 0, guestUnreadable: oneOf(false),
      guestSettings: oneOf(null), guestClaimed: bool, legacyQueue: oneOf(null), legacyClaimed: bool
    };
    record(data, fields, Object.keys(fields).filter(key => key !== 'queueRaw'), 'recovery data');
    const snapshot = data.local.data;
    if (!equalJson(data.settings.value, snapshot.settings)) fail('recovery settings mismatch');
    if (data.settingsRaw !== null && !equalJson(parseText(data.settingsRaw), data.settings)) fail('recovery raw settings mismatch');
    if (data.localDailyRaw !== data.localRaw.daily) fail('recovery raw daily mismatch');

    const raw = blank();
    for (const key of recoveryKeys) {
      if (data.localRaw[key] === null) continue;
      raw[key] = parseText(data.localRaw[key]);
      if (!dataFields[key](raw[key])) fail('recovery raw field');
    }
    raw.reviewCount = Math.max(raw.reviewCount, raw.logs.length);
    if (!['cards', 'logs', 'seen', 'reviewCount'].every(key => equalJson(raw[key], snapshot[key]))) fail('recovery raw snapshot mismatch');
    const rawDays = Object.keys(raw.daily);
    if (rawDays.length !== Object.keys(snapshot.daily).length) fail('recovery daily count mismatch');
    for (const day of rawDays) {
      if (!has(snapshot.daily, day)
          || !equalJson(raw.daily[day].sessionStarts || [], snapshot.daily[day].sessionStarts || [])
          || !equalJson(mergeDailyRecord(raw.daily[day], undefined), mergeDailyRecord(snapshot.daily[day], undefined))) {
        fail('recovery normalized daily mismatch');
      }
    }
    if (has(snapshot, 'updatedAt') && snapshot.updatedAt !== raw.updatedAt) fail('recovery raw timestamp mismatch');

    if (has(data, 'queueRaw')) {
      const rows = [];
      for (const text of data.queueRaw) {
        const box = parseText(text);
        if (!Array.isArray(box)) fail('recovery outbox source');
        for (const item of box) rows.push(item);
      }
      if (!equalJson(rows, data.pending)) fail('recovery pending mismatch');
    }
    const migrated = mergeLegacyOutbox({ ...snapshot, ...raw, daily: snapshot.daily, settings: data.settings.value },
      data.pending, mergeDailyRecord, true);
    if (metadata && data.settings.edit !== null) metadata.settingsDraft = data.settings.edit;
    return migrated;
  }

  global.VFSchema = Object.freeze({
    validDay, validate, merge, mergeCard, readBackup, readLegacy, readRecovery, legacyKeys, logIdentity, assertLogContinuation
  });
})(globalThis);
