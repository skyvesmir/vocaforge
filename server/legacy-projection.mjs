// Pure transformer for a single consistent, independently reconciled source cut.
// Never opens a database, calls a provider, derives identities or mutates the input.
import '../public/static/astra-schema.js';
globalThis.window = globalThis;
await import('../public/static/store.js');
const { VFSchema, Store } = globalThis;
const requireValue = ok => { if (!ok) throw new TypeError('Unverified legacy projection'); };
const exact = (value, keys) => value && typeof value === 'object' &&
  Object.keys(value).sort().join('|') === keys.slice().sort().join('|') &&
  keys.every(key => Object.hasOwn(value, key));

export function projectLegacy(cut, binding, identities) {
  verifyBinding(binding.oldOwner, binding.owner, identities);
  const names = ['user_data', 'card_states', 'review_logs', 'daily_stats'];
  requireValue(exact(cut, ['cutId', ...names]) && exact(binding, ['cutId', 'oldOwner', 'owner', 'counts']));
  requireValue(typeof cut.cutId === 'string' && cut.cutId.length && cut.cutId === binding.cutId &&
    exact(binding.counts, names) && typeof binding.oldOwner === 'string' && binding.oldOwner.length &&
    /^(alice|bob|google:[0-9]+)$/.test(binding.owner));
  for (const table of names) {
    const rows = cut[table];
    requireValue(Array.isArray(rows) && binding.counts[table] === rows.length);
    for (const row of rows) requireValue(row.user_id === binding.oldOwner);
  }
  requireValue(cut.user_data.length <= 1);
  const initial = () => ({cards:{}, daily:{}, logs:[], seen:{}, settings:{}, reviewCount:0});
  const previous = cut.user_data[0];
  let base = initial();
  if (previous) {
    requireValue(exact(previous, ['user_id', 'data', 'updated_at_ms']));
    base = structuredClone(previous.data);
    // Scope the known historical settings.game residue to this offline
    // projection. Unknown non-empty objects require manual adjudication.
    if (Object.hasOwn(base.settings, 'game')) {
      const game = base.settings.game;
      requireValue(game === null || (typeof game === 'object' && !Array.isArray(game) &&
        Object.keys(game).length === 0));
      delete base.settings.game;
    }
    base.updatedAt = previous.updated_at_ms;
    base.reviewCount = Math.max(base.reviewCount ?? 0, base.logs.length);
    VFSchema.validate(base);
  }
  const delta = initial();
  for (const {user_id, card_id, ...fields} of cut.card_states) {
    requireValue(typeof card_id === 'string' && !(card_id in delta.cards));
    delta.cards[card_id] = fields;
  }
  for (const {user_id, ...log} of cut.review_logs) delta.logs.push(log);
  for (const row of cut.daily_stats) {
    requireValue(exact(row, ['user_id','day','stats']) && VFSchema.validDay(row.day) && !(row.day in delta.daily));
    delta.daily[row.day] = row.stats;
  }
  delta.reviewCount = delta.logs.length;
  const out = {app:'vocaforge', type:'vocaforge-backup', version:2, owner:binding.owner,
    exportedAt:new Date().toISOString(), data:VFSchema.merge(base, delta, Store.mergeDailyRecord)};
  VFSchema.readBackup(out, binding.owner);
  return structuredClone(out);
}

// Input 2 is a separately obtained, trusted projection of the identity registry,
// never a field in a user-uploaded file. Do not expose this function over HTTP.
export function verifyBinding(oldOwner, target, identities) {
  requireValue(typeof oldOwner === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(oldOwner));
  requireValue(typeof target === 'string' && /^google:[0-9]{1,64}$/.test(target));
  requireValue(Array.isArray(identities));
  const sources = new Set(), subjects = new Set();
  let match = false;
  for (const row of identities) {
    requireValue(exact(row, ['user_id','provider','provider_id']) && row.provider === 'google' &&
      typeof row.user_id === 'string' && typeof row.provider_id === 'string' &&
      /^[0-9]{1,64}$/.test(row.provider_id) &&
      !sources.has(row.user_id) && !subjects.has(row.provider_id));
    sources.add(row.user_id);
    subjects.add(row.provider_id);
    if (row.user_id === oldOwner && 'google:' + row.provider_id === target) match = true;
  }
  requireValue(match);
}

export async function projectEmergency(file, identities, target) {
  const image = structuredClone(file);
  const oldOwner = image?.data?.owner;
  verifyBinding(oldOwner, target, identities);
  const data = await VFSchema.readRecovery(image, oldOwner, Store.mergeDailyRecord);
  const out = {app:'vocaforge', type:'vocaforge-backup', version:2, owner:target,
    exportedAt:new Date().toISOString(), data};
  VFSchema.readBackup(out, target);
  return out;
}
