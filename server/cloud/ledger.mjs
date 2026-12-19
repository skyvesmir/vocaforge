const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const KINDS = new Set(['answer', 'settings', 'study', 'seen', 'baseline', 'restore']);
const MAPS = ['cards', 'daily', 'seen', 'dailyFixed', 'sessions'];
const META = ['settings', 'settingsAt', 'settingTimes', 'reviewCount', 'updatedAt'];
const MAX_EPOCH = 2 ** 31 - 1;
const PAGE_ROWS = 100;
const PAGE_BYTES = 1024 * 1024;
const encoder = new TextEncoder();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const counter = value => Number.isSafeInteger(value) && value >= 0;
const uuid = value => typeof value === 'string' && UUID.test(value);

function verifyOwner(uid, input) {
  if (!uuid(uid)) fail(403, 'owner-mismatch');
  if (!record(input) || !uuid(input.owner)) fail(400, 'invalid-owner');
  if (input.owner.toLowerCase() !== uid.toLowerCase()) fail(403, 'owner-mismatch');
  if (!counter(input.epoch) || input.epoch > MAX_EPOCH) fail(400, 'invalid-epoch');
  return uid.toLowerCase();
}

function canonical(value, depth = 0) {
  if (depth > 32) fail(400, 'invalid-operation-json');
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (typeof value === 'string') {
    if (value.includes('\0') || !value.isWellFormed()) fail(400, 'invalid-operation-json');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(item => canonical(item, depth + 1)).join(',') + ']';
  if (!record(value)) fail(400, 'invalid-operation-json');
  return '{' + Object.keys(value).sort().map(key =>
    canonical(key, depth + 1) + ':' + canonical(value[key], depth + 1)).join(',') + '}';
}

async function payloadHash(op) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(canonical(op)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function scope(tx, owner) {
  await tx`set local role vf_api`;
  await tx`select set_config('vf_cloud.owner', ${owner}, true)`;
}

function opDay(op) {
  if (op.kind === 'answer') {
    if (!Number.isSafeInteger(op.offset) || Math.abs(op.offset) > 840) fail(400, 'invalid-offset');
    const date = new Date(op.at - op.offset * 60_000);
    if (!Number.isFinite(date.getTime())) fail(400, 'invalid-day');
    return date.toISOString().slice(0, 10);
  }
  return (op.kind === 'study' || op.kind === 'baseline') && typeof op.day === 'string' ? op.day : null;
}

function opFields(op) {
  const card = op.kind === 'answer' && typeof op.cardId === 'string' ? op.cardId : null;
  const seen = op.kind === 'seen' && record(op.patch) ? Object.keys(op.patch) : card ? [card] : [];
  const session = op.kind === 'answer' && uuid(op.sessionId) ? op.sessionId : null;
  return { card, day: opDay(op), seen, session };
}

async function readProjection(tx, owner, op, meta) {
  const { card, day, seen, session } = opFields(op);
  const state = {
    settings: {}, settingsAt: 0, settingTimes: {}, reviewCount: 0, updatedAt: 0, ...meta,
    cards: {}, daily: {}, seen: {}, dailyFixed: {}, sessions: {}
  };
  if (card === null && day === null && !seen.length) return state;
  const rows = await tx`
    select kind, key, value from vf_cloud.projection where owner = ${owner} and kind = 1 and key = ${card}
    union all
    select kind, key, value from vf_cloud.projection where owner = ${owner} and kind in (2, 4) and key = ${day}
    union all
    select kind, key, value from vf_cloud.projection where owner = ${owner} and kind = 3 and key = any(${tx.array(seen)}::text[])
    union all
    select kind, key, value from vf_cloud.projection where owner = ${owner} and kind = 5 and key = ${session}`;
  for (const { kind, key, value } of rows) {
    Object.defineProperty(state[MAPS[kind - 1]], key, { value, enumerable: true, writable: true, configurable: true });
  }
  return state;
}

async function writeProjection(tx, owner, patch) {
  const maps = Object.fromEntries(MAPS.filter(key => Object.hasOwn(patch, key)).map(key => [key, patch[key]]));
  if (!Object.keys(maps).length) return;
  await tx`
    insert into vf_cloud.projection (owner, kind, key, value)
    select ${owner}, source.kind, entry.key, entry.value
    from (values (1, 'cards'), (2, 'daily'), (3, 'seen'), (4, 'dailyFixed'), (5, 'sessions')) as source(kind, field)
    cross join lateral jsonb_each(${tx.json(maps)}::jsonb -> source.field) as entry(key, value)
    on conflict (owner, kind, key) do update set value = excluded.value
      where vf_cloud.projection.value is distinct from excluded.value`;
}

function patchMeta(meta, patch) {
  return { ...meta, ...Object.fromEntries(META.filter(key => Object.hasOwn(patch, key)).map(key => [key, patch[key]])) };
}

async function saveEvent(tx, owner, revision, epoch, op, hash, patch) {
  await tx`
    insert into vf_cloud.event (owner, revision, epoch, id, hash, patch, patch_bytes)
    select ${owner}, ${revision}, ${epoch}, ${op.id}, decode(${hash}, 'hex'), value, octet_length(value::text)
    from (select ${tx.json(patch)}::jsonb as value) as entry`;
}

export function createLedger(sql, reduce, validateRestore) {
  async function push(uid, input) {
    const owner = verifyOwner(uid, input);
    if (!Array.isArray(input.ops) || input.ops.length < 1 || input.ops.length > 32) fail(400, 'invalid-operations');
    const ids = new Set();
    for (const op of input.ops) {
      if (!record(op) || !uuid(op.id) || !KINDS.has(op.kind) || !counter(op.at)) fail(400, 'invalid-operation');
      const id = op.id.toLowerCase();
      if (ids.has(id)) fail(400, 'duplicate-operation');
      ids.add(id);
      if (op.kind === 'restore' && input.ops.length !== 1) fail(400, 'restore-must-be-alone');
    }
    const hashes = await Promise.all(input.ops.map(op => payloadHash({ ...op, id: op.id.toLowerCase() })));
    return sql.begin(async tx => {
      await scope(tx, owner);
      await tx`insert into vf_cloud.account (owner) values (${owner}) on conflict do nothing`;
      const [account] = await tx`select epoch, revision, meta from vf_cloud.account where owner = ${owner} for update`;
      let { epoch, meta } = account;
      let revision = Number(account.revision);
      const initialRevision = revision;
      const existing = await tx`
        select id, revision, encode(hash, 'hex') as hash
        from vf_cloud.event where owner = ${owner} and id = any(${tx.array([...ids])}::uuid[])`;
      const prior = new Map(existing.map(entry => [entry.id, entry]));
      const receipts = [];
      if (input.epoch > epoch) fail(409, 'epoch-conflict');
      const now = Date.now();
      for (const [index, op] of input.ops.entries()) {
        const hash = hashes[index];
        const id = op.id.toLowerCase();
        if (prior.has(id)) {
          const entry = prior.get(id);
          if (entry.hash !== hash) fail(409, 'operation-conflict');
          receipts.push({ id, revision: Number(entry.revision) });
          continue;
        }
        if (input.epoch !== epoch) fail(409, 'epoch-conflict');
        if (revision >= Number.MAX_SAFE_INTEGER) fail(409, 'revision-limit');
        let patch;
        if (op.kind === 'restore') {
          if (!counter(op.base) || !record(op.data)) fail(400, 'invalid-restore');
          if (op.base !== revision || epoch === MAX_EPOCH) fail(409, 'restore-conflict');
          if (typeof validateRestore !== 'function') throw new Error('Missing restore validator');
          try {
            validateRestore(op.data);
          } catch {
            fail(400, 'invalid-restore');
          }
          epoch++;
          await tx`delete from vf_cloud.projection where owner = ${owner}`;
          await writeProjection(tx, owner, op.data);
          meta = patchMeta({}, op.data);
          patch = { replace: op.data };
        } else {
          patch = await reduce(await readProjection(tx, owner, op, meta), op, now);
          await writeProjection(tx, owner, patch);
          meta = patchMeta(meta, patch);
          if (Object.hasOwn(patch, 'sessions')) {
            const { sessions, ...publicPatch } = patch;
            patch = publicPatch;
          }
        }
        revision++;
        await saveEvent(tx, owner, revision, epoch, op, hash, patch);
        receipts.push({ id, revision });
      }
      if (revision !== initialRevision) {
        await tx`update vf_cloud.account set epoch = ${epoch}, revision = ${revision}, meta = ${tx.json(meta)}
          where owner = ${owner}`;
      }
      return { owner, epoch, revision, receipts, serverTime: now };
    });
  }

  async function pull(uid, input) {
    const owner = verifyOwner(uid, input);
    const { after } = input;
    const pinned = Object.hasOwn(input, 'until');
    if (!counter(after) || (pinned && (!counter(input.until) || input.until < after))) fail(400, 'invalid-cursor');
    return sql.begin('isolation level repeatable read read only', async tx => {
      await scope(tx, owner);
      const [head] = await tx`select epoch, revision from vf_cloud.account where owner = ${owner}`;
      const latest = Number(head?.revision ?? 0);
      const until = pinned ? input.until : latest;
      if (until > latest || after > until) fail(400, 'invalid-cursor');
      const epochAt = async revision => {
        if (!revision) return 0;
        if (revision === latest) return head.epoch;
        const [event] = await tx`select epoch from vf_cloud.event where owner = ${owner} and revision = ${revision}`;
        return event.epoch;
      };
      const epoch = await epochAt(until);
      if (input.epoch > epoch || (!pinned && input.epoch !== await epochAt(after))) fail(409, 'epoch-conflict');
      const rows = after === until ? [] : await tx`
        with candidates as materialized (
          select revision, patch_bytes from vf_cloud.event
          where owner = ${owner} and revision > ${after} and revision <= ${until}
          order by revision limit ${PAGE_ROWS}
        ), budget as (
          select revision, sum(patch_bytes + 96) over (order by revision) as bytes from candidates
        )
        select e.revision, e.id, e.patch from budget b
        join vf_cloud.event e on e.owner = ${owner} and e.revision = b.revision
        where b.bytes <= ${PAGE_BYTES} or b.revision = ${after + 1}
        order by b.revision`;
      const changes = rows.map(({ revision, id, patch }) => ({ revision: Number(revision), id, patch }));
      return { owner, epoch, after, until, changes, serverTime: Date.now() };
    });
  }

  return { push, pull };
}
