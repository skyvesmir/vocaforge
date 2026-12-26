/* Protocol 2. A cursor is a committed, contiguous sequence, never a local timestamp.
 * Device consent only permits offline reading. It cannot authenticate a request. */
(function (g) {
  'use strict';
  const ownerId = v => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
  const key = 'vf-astra:study:offline-owner-v2';
  function device() {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      if (ownerId(value?.owner) && ownerId(value?.nonce)) return value;
    } catch {}
    return null;
  }
  function remembered() {
    return device()?.owner ?? null;
  }
  function paired(vault,uid) {
    const current = device();
    return !!current && current.owner === uid && current.nonce === vault.deviceBinding();
  }
  function forget() {
    try { localStorage.removeItem(key); } catch { /* storage disabled */ }
  }
  async function remember(owner,vault) {
    if (!ownerId(owner)) throw new Error('アカウントを確認してください。');
    const nonce = crypto.randomUUID();
    await vault.bindDevice(nonce);
    localStorage.setItem(key,JSON.stringify({owner,nonce}));
  }
  async function offlineSession() {
    const saved = device();
    const accepted = saved && await g.VFDialogs.confirm('この端末でオフライン利用を許可したアカウントの学習記録を開きますか？ 共有端末では開かないでください。', '開く', 'オフライン学習');
    // Consent applies only to the same registration, including its nonce.
    const current = device();
    if (!accepted || !current || current.owner !== saved.owner || current.nonce !== saved.nonce || navigator.onLine)
      throw new Error('通信できません。初回利用時と共有端末ではオンライン接続が必要です。');
    return {protocol:2, user:{uid:saved.owner,name:'オフライン学習'}, enabled:true, fixture:false, offline:true};
  }
  const count = n => Number.isSafeInteger(n) && n >= 0;
  function must(value) {
    if (!value) throw Object.assign(new Error('同期結果の連続性を確認できません。'),{status:409});
  }
  function connect(vault,request) {
    const post = (path,data) => request(path,'POST',data);
    async function send() {
      await vault.settled();
      const start = await vault.cloudState();
      const {owner,epoch} = start;
      const queue = start.ops;
      let blocked = false;
      const held = new Set();
      // On a rejected atomic batch, identify the conflicting dependency before
      // sending independent work. Bound probes even against a stale generation.
      let probes = 16;
      const dependencies = op => op.kind === 'answer' ? ['card:'+op.cardId] :
        op.kind === 'settings' ? Object.keys(op.patch).map(k=>'setting:'+k) : [];
      async function deliver(group) {
        if (!group.length) return;
        const ops = group.filter(op => {
          const keys = dependencies(op);
          if (!keys.some(k=>held.has(k))) return true;
          keys.forEach(k=>held.add(k));
          return false;
        });
        if (!ops.length) return;
        let r;
        try { r = await post('push',{owner,epoch,ops}); }
        catch (e) {
          if (e.status !== 409 || ops.some(op=>op.kind==='restore') || --probes <= 0) throw e;
          if (ops.length === 1) {
            const keys = dependencies(ops[0]);
            if (!keys.length) throw e;
            blocked = true;
            keys.forEach(k=>held.add(k));
            return;
          }
          const middle = Math.ceil(ops.length / 2);
          await deliver(ops.slice(0,middle));
          await deliver(ops.slice(middle));
          return;
        }
        must(r.owner === owner && count(r.epoch) && r.epoch >= epoch && count(r.revision) &&
          Array.isArray(r.receipts) && r.receipts.length === ops.length &&
          r.receipts.every((ack,i) => ack.id === ops[i].id && count(ack.revision) &&
            ack.revision > start.revision && ack.revision <= r.revision));
        await vault.markSent(ops.map(o=>o.id));
        must(r.epoch === epoch || ops.length === 1 && ops[0].kind === 'restore' && r.epoch === epoch + 1);
      }
      for (let index = 0; index < queue.length; index += 32) await deliver(queue.slice(index,index+32));
      must(!blocked);
    }
    async function pull(discard=false) {
      await vault.settled();
      const state = await vault.cloudState();
      const {owner,revision,epoch,op} = state;
      let after = revision, until, time, nextEpoch;
      const changes = [];
      do {
        const r = await post('pull',{owner,epoch,after,until});
        must(r.owner === owner && r.after === after && count(r.until) && r.until >= after &&
          (until === undefined || until === r.until) && count(r.epoch) && r.epoch >= epoch &&
          (nextEpoch === undefined || nextEpoch === r.epoch) && count(r.serverTime) &&
          Array.isArray(r.changes) && r.changes.length <= 100 && (r.changes.length || r.until === after));
        until = r.until;
        nextEpoch = r.epoch;
        time = r.serverTime;
        for (const e of r.changes) {
          must(e.revision === after+1 && e.revision <= until && ownerId(e.id) && e.patch && typeof e.patch === 'object');
          changes.push(e);
          after++;
        }
      } while (after < until);
      if (changes.length || discard || state.pending) {
        await vault.applyCloud({epoch:nextEpoch,revision:until,changes},op,discard);
      } else must(nextEpoch === epoch);
      return time;
    }
    return {send,pull};
  }
  g.VFCloud = Object.freeze({ownerId,connect,remember,paired,remembered,forget,offlineSession});
})(window);
