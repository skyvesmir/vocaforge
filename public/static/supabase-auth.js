// Supabase 認証＋データ保存モジュール（ES module）
// 旧 Firebase 実装を置き換えたもの。非moduleのIIFEスクリプト群とは
// window.VFAuth 経由で橋渡しする（インターフェースは Firebase 版と互換）。
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// ==== 接続情報（config.js から受け取る）====
// 直書きをやめ、public/static/config.js の window.VF_CONFIG を見る。
// anon key は公開前提の値なので「隠す」ことが目的ではない。設定を1か所に
// まとめて、接続先を変えるときに本体を触らなくて済むようにするための分離。
// config.js が読めない・壊れている場合はアプリを落とさず
// 「クラウド同期は使えません（ローカルのみ）」として動く。
const VF_CFG = (typeof window !== 'undefined' && window.VF_CONFIG && typeof window.VF_CONFIG === 'object')
  ? window.VF_CONFIG
  : null;
function cfgStr(k) {
  const v = VF_CFG ? VF_CFG[k] : null;
  return (typeof v === 'string') ? v.trim() : '';
}
const SUPABASE_URL = cfgStr('SUPABASE_URL');
const SUPABASE_ANON_KEY = cfgStr('SUPABASE_ANON_KEY');

// 学習データを保存するテーブル名（下記スキーマを Supabase 側に用意しておく想定）
//   create table public.user_data (
//     user_id uuid primary key references auth.users(id) on delete cascade,
//     data jsonb,
//     updated_at timestamptz default now(),
//     updated_at_ms bigint,
//     settings_version bigint not null default 0
//   );
//   alter table public.user_data enable row level security;
//   create policy "own rows" on public.user_data
//     for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
const TABLE = 'user_data';

// 接続情報が揃っていないときは client を作らない（作ろうとすると例外で
// モジュール全体が止まり、アプリが真っ白になる）。null のまま先へ進める。
let supabase = null;
if (SUPABASE_URL && SUPABASE_ANON_KEY &&
    (!window.location || window.location.origin === 'https://vocaforgestudyedition.pages.dev')) {
  try {
    supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { 'x-vf-release': 'vf32-1' } },
      auth: {
        persistSession: true,        // ログイン状態をローカルに永続化
        autoRefreshToken: true,
        detectSessionInUrl: true     // OAuth リダイレクト復帰時にURLからセッションを検出
      }
    });
  } catch (e) {
    console.error('[VFAuth] Supabase クライアントの作成に失敗しました:', e && e.message ? e.message : e);
    supabase = null;
  }
}
// クラウド同期が使えるか。false ならローカルのみで動作する（学習は止まらない）。
const CLOUD_AVAILABLE = !!supabase;
if (!CLOUD_AVAILABLE) {
  console.warn('[VFAuth] クラウド同期は使えません（ローカルのみ）。'
    + (VF_CFG ? 'config.js の SUPABASE_URL / SUPABASE_ANON_KEY を確認してください。'
              : 'config.js が読み込まれていません（window.VF_CONFIG が未定義）。')
    + ' 学習データはこの端末に保存され続けます。');
}
// クラウドが使えないときに各APIが返す共通のエラー
const CLOUD_OFF = { ok: false, error: 'cloud-unavailable' };

// Supabase の user オブジェクトを VFAuth 用の形に整形
function toVFUser(u) {
  if (!u) return null;
  const m = u.user_metadata || {};
  return {
    uid: u.id,
    name: m.full_name || m.name || '',
    email: u.email || '',
    photo: m.avatar_url || m.picture || ''
  };
}

// 非moduleコードへ橋渡しするグローバルAPI（Firebase 版と同一インターフェース）
const VFAuth = {
  ready: false,
  user: null,
  current() {
    return VFAuth.user;
  },
  // クラウド同期が使えるか（config.js が正しく読めているか）
  cloudAvailable: CLOUD_AVAILABLE,
  // Google でログイン（Supabase OAuth・リダイレクト方式）
  async login() {
    if (!supabase) return { ok: false, error: 'クラウド同期は使えません（ローカルのみ）' };
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          // 現在のページに戻す（クエリ等は付けない）
          redirectTo: window.location.origin + window.location.pathname
        }
      });
      if (error) return { ok: false, error: error.message || String(error) };
      // 成功時はブラウザが Google 側へリダイレクトするため、ここには基本戻らない
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },
  // ログアウト
  async logout() {
    if (!supabase) return { ok: true, skipped: 'cloud-unavailable' };
    try {
      const { error } = await supabase.auth.signOut();
      if (error) return { ok: false, error: error.message || String(error) };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },
  // 状態変化時に呼ばれるコールバック登録（複数可）
  _listeners: [],
  onChange(fn) {
    if (typeof fn === 'function') {
      VFAuth._listeners.push(fn);
      // 登録時点の状態を即時通知
      if (VFAuth.ready) fn(VFAuth.user);
    }
  },

  // ---- Supabase DB 同期 ----
  // クラウドの学習データを取得（未ログイン/未保存なら null）
  // 返り値: { ok, data } | { ok:false, error }
  async loadCloud(expectedUid = VFAuth.user?.uid) {
    if (!supabase) return CLOUD_OFF;
    if (!expectedUid || VFAuth.user?.uid !== expectedUid) return { ok: false, error: 'account-changed' };
    try {
      const read = columns => supabase.from(TABLE).select(columns).eq('user_id', expectedUid).maybeSingle();
      let { data: row, error } = await read('data, updated_at_ms, settings_version');
      let settingsCasAvailable = true;
      if (error?.code === '42703' || error?.code === 'PGRST204') {
        // SQLの適用前や切り戻し後もバックアップを読み込める。設定はローカルに保留する。
        if (VFAuth.user?.uid !== expectedUid) return { ok: false, error: 'account-changed' };
        ({ data: row, error } = await read('data, updated_at_ms'));
        settingsCasAvailable = false;
      }
      if (error) return { ok: false, error: error.message || String(error) };
      return { ok: true, data: row?.data ?? null, updatedAt: row?.updated_at_ms ?? null,
        settingsVersion: settingsCasAvailable ? (row ? row.settings_version : 0) : null };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },
  // 学習バックアップはDB側で保持し、設定だけを版と内容の両方で照合して保存する。
  async saveSettings(expectedUid, expected, settings) {
    if (!supabase) return CLOUD_OFF;
    if (!expectedUid || VFAuth.user?.uid !== expectedUid) return { ok: false, error: 'account-changed' };
    try {
      const { data, error } = await supabase.rpc('vf_save_settings_v1', {
        p_expected_user: expectedUid,
        p_expected_version: expected.version,
        p_expected_settings: expected.settings,
        p_new_settings: settings
      });
      if (error?.code === 'PGRST202' || error?.code === '42883') return { ok: false, error: 'settings-cas-unavailable' };
      if (error) return { ok: false, error: error.message || String(error) };
      return { ok: true, ...data };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }
};

// 行単位同期（outbox.js）が card_states / review_logs / daily_stats を直接読み書きするため、
// クライアントをそのまま公開する。outbox.js は非module スクリプトなので import できない。
VFAuth.client = supabase;

// 状態変化を配信するヘルパ
function emit() {
  VFAuth._listeners.forEach((fn) => {
    try { fn(VFAuth.user); } catch (_) {}
  });
}

if (supabase) {
  // 認証状態の変化を購読（初回セッション復元・ログイン・ログアウトすべてここに来る）
  supabase.auth.onAuthStateChange((_event, session) => {
    VFAuth.ready = true;
    VFAuth.user = toVFUser(session && session.user ? session.user : null);
    emit();
  });

  // 起動直後に現在のセッションを一度取得しておく（購読が発火しないケースの保険）
  supabase.auth.getSession().then(({ data }) => {
    // 取得中に届いた認証通知が優先。起動時の古いセッションに戻さない。
    if (VFAuth.ready) return;
    VFAuth.ready = true;
    VFAuth.user = toVFUser(data && data.session ? data.session.user : null);
    emit();
  }).catch(() => {
    if (VFAuth.ready) return;
    VFAuth.ready = true;
    emit();
  });
} else {
  // クラウドが使えない場合も ready は立てる。これを立てないと
  // 「読み込み中」のまま止まって見える画面が出る。user は常に null。
  VFAuth.ready = true;
  VFAuth.user = null;
}

window.VFAuth = VFAuth;
// 非moduleスクリプト（cloud-sync.js など）は module より先に実行されるため、
// VFAuth が用意できたことを通知して初期化を促す。
try { window.dispatchEvent(new Event('vfauth-ready')); } catch (e) {}
