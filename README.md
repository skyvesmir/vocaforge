> **Astra 共有学習基盤の隔離候補**　[クラウド版の構成・ローカル試験](docs/shared-cloud.md) と [Liquid Glass](docs/astra-glass.md) を参照してください。指定の Supabase Sandbox での合成試験を完了しました。本番適用は保留中です。以下は旧版の記録です。

# VocaForge — 英語語彙 超強化トレーナー

ズボラでも、面倒くさがりでも、ある程度続けられることを目指した英語語彙学習アプリです。学校の学習に合わせやすいよう、一部の参考書と同じ並びで学べます。さらに、英語の語彙のパーツである接頭辞・接尾辞・語根692件を、単語2,355語とリンクして学べます。将来的に、日本人の英語の実力を伸ばせるものにしたい、というのが作者の目標です。

*English: VocaForge is a browser-based English vocabulary trainer for Japanese learners. It links 692 etymology cards (prefixes, suffixes and roots) to 2,355 words and schedules reviews with a self-implemented FSRS-style spaced-repetition scheduler.*

**デモ**: https://vocaforgestudyedition.pages.dev/

![ホーム画面](docs/images/home.png)
![解答後に出る語源チップ](docs/images/etymology-chip.png)

## 特徴

- **語源でつながる**: 語源カード（接頭辞・接尾辞・語根692件）から単語へ、単語から語源へ、タップでたどれます。
- **出題形式が自動で変わる**: 未学習の単語は選択式、復習は記入式。認識から想起へ、段階的に進みます。
- **例文の穴埋め・弱点集中・フラッシュカード**: 復習の一部を例文の穴埋めにしたり、苦手なカードだけをドリルしたりできます。
- **復習の間隔は FSRS で調整**: 自前実装の FSRS-7 を使っています。個人最適化は実験的な機能です。
- **続けやすさ**: 連続学習日数と統計を表示します。ログインしなくても使え、Google ログインでクラウド同期もできます（任意）。

## 開発について

設計と方針は作者が決め、実装とデータ整備は複数のAIを使い分けて進めています。

- **Genspark**: コーディング・実装全般
- **Notion（タスクエージェント）・ClickUp AI・Google AI Studio**: データ作成
- **Claude・ChatGPT**: アイデア出し

例文はAIが生成したものです。単語・熟語の並びは一部の参考書に沿っており、その部分のデータは再利用を許諾していません（次の「データとライセンスについて」を参照）。

## データとライセンスについて

このリポジトリのライセンス（MIT）が適用されるのは、**ソースコードと語源データ（`public/static/data/etymology.json`）のみ**です。

`public/static/data/` のその他の単語・熟語データ、および `vocab_work/` のファイルは、作者の個人学習用に含まれているもので、**再利用・再配布は許諾していません**（ライセンスの対象外です）。

`public/static/fonts/runes/` の魔女文字フォントは、ファンが作ったフォント（Puella Magi Wiki で共有されているもの）で、MIT の対象外です。権利と使用条件は同じ場所の `NOTICE.md` を参照してください。非営利の範囲での利用が前提で、有償・広告つきの製品で使う場合は、権利者に確認が必要です。

権利者の方で掲載の見直しをご希望の場合は、このリポジトリの Issue でお知らせください。速やかに対応します。

*English: The MIT license covers the source code and the etymology dataset (`public/static/data/etymology.json`) only. The vocabulary and phrase datasets and the files under `vocab_work/` are included for the author's personal study and are not licensed for reuse or redistribution. The fan-made Witch Rune fonts under `public/static/fonts/runes/` are not covered by the MIT license either; see `NOTICE.md` there.*

## 使い方

1. ホームの「復習を開始 / 新規学習を開始」で今日の学習を始める。または「学習」タブからデッキ・セクションを選ぶ。
2. 出題に答える（選択 or 入力）。答えると正解・意味が表示される。
3. 手応えを「もう一度／難しい／できた／簡単」で評価（キーボード 1〜4 でも可）。これで次回の復習日が決まる。
4. 毎日続けると「連続学習日数」が伸び、忘れかけたタイミングで自動的に復習が出題される。
5. 「統計」タブで保持率や進捗、「設定」タブで学習ペースや出題形式を調整できる。
6. 機種変更や別ブラウザへの引き継ぎは、「設定」タブ →「データの管理」からエクスポート（ファイル保存）／インポート（読み込み）で行う。

## プロジェクト概要

- **名称**: VocaForge
- **目的**: 英語語彙力の超強化（特定大学対策ではなく、汎用的な語彙力底上げ）
- **対象データ**:
  - 英単語 **1900語**（ターゲット1900 / 100語ごと全19セクション）、**全部バージョン 6560語**（意味カテゴリ別 全53セクション：「#01 重要な・ささいな」〜「#46 接続詞・副詞・前置詞」。語源ヒント・類義語グループ付き）、**Leap 2297語**（全23セクション）の3データセットを設定で切替可能。同一単語の学習進捗は全データセットで共有
  - 英熟語 **1000語**（英熟語ターゲット1000 5訂版の公式パート構成に準拠：Part1 絶対覚えておきたい180 / Part2 グルーピングで覚える240 / Part3 形で覚える240 / Part4 文法・構文で覚える170 / Part5 ここで差がつく難熟語170）、**全部バージョン 2850熟語**（意味カテゴリ別全47セクション・補足/例文/例文訳付き）の2データセットを設定で切替可能。どちらも新DB由来の補足・例文・例文訳付き。同一熟語の学習進捗は両データセットで共有（共通1000熟語は `p-N` IDを共用、新規熟語は `pf-N`）
  - 語源 **692件**（接頭辞159・接尾辞160・語根373。**全件が学習カード**）。接頭辞・接尾辞・語根それぞれを**意味（テーマ大分類：方向・位置／時間／数量・程度…）でグルーピング**し、単語のSection・熟語のPartと同じ選択単位として学習・フラッシュカードで扱える（全39グループ）
  - 語源の出題は**コア意味に派生的な意味を併記**（例「場所（位置、地方）」「場所（地形、論題）」）して識別性を確保。同じコア意味の接辞・語根（loc-とtop-など）が区別できるようにし、入力形式では語源言語をヒント表示（例「ラテン語 locus」）。これにより692カード全ての意味ラベルが一意になる
  - 2026-08-11 に **v2 データセットへ更新**（+149件の新規語源、旧「参照ノート」51件は本体エントリへ統合して削除）。旧データで学習カードだった539件のIDは**全て維持**しているため、既存の学習進捗（`card_states`）は引き継がれる。詳細は [`docs/etymology-v2-update.md`](docs/etymology-v2-update.md)
  - 2026-08-14 に **ゲーム版の整備結果を取り込み 688→692件**（新規 `Root-901`/`Root-902`/`Root-903`/`Suf-901`）。例単語の和訳に「語源の理屈」の補足が383件追記された。既存688件のIDは全て保全。なお取り込み時に `origin` の表記規約（生産性キーワードのバッククォート囲み・言語名の「〜語」表記）が巻き戻っていたため補正済み（囲みが外れると `productive` などの内部情報が学習ヒントに露出する）
- **設計根拠**: 学習科学の知見（能動的想起・分散学習・インターリービングなど）に基づく設計

## 完成した機能

- **例文穴埋めクイズ（cloze）**: 復習カードの40%で例文中の出題語をブランク化して出題（活用形・不規則変化対応、単語99%/熟語74%カバー、対象外は記入式にフォールバック）。設定でON/OFF可
- **弱点集中モード**: リーチ語だけを、安定度が低い順に最大15語/回でドリル（英→日の選択式固定。ホーム・統計画面から起動）。ドリルの解答はFSRSの復習スケジュールに反映せず、回数（reps / lapses）だけ記録する（採点画面にも次回間隔は出さない）。「もう一度」にした語は、数枚あとに同じドリル内で再出題する（最後の1枚のときだけ、そのまま続く）。リーチから外れるのは通常の復習で安定度が伸びたとき
- **語源ヒント連携**: 単語カードの語源欄と関連する語源カード（接辞・語根692枚）を自動リンク（2,355語・etym_links.json）。解答後フィードバックと単語詳細モーダルにチップ表示、タップで語源詳細を開く
- **3つの出題形式**（学習科学の「能動的想起の強制」に対応）
  - 選択：英→日（英語を見て意味を選ぶ）
  - 選択：日→英（日本語を見て英語を選ぶ）
  - 記入：日→英（日本語を見て英語をタイプ。最も強力な想起）
  - **出題形式の自動制御**：未学習カードは必ず選択式（記入以外）、復習カードは必ず記入式で出題（認識→想起の段階的学習）
  - **混同検出**：記入式で不正解のとき、入力がDB内の別の単語・熟語と一致していたら「混同しているかも？」と警告し、その語の詳細（発音・品詞・意味・例文）をその場で確認できる
- **フラッシュカードモード**（「一覧」タブから起動）
  - デッキ（単語/熟語/語源）とセクションを選んでカードをめくる自由閲覧モード
  - 表⇄裏のタップ/キーでフリップ、英→日／日→英の向き切替、シャッフル、「あとで」マーク
  - キーボード操作（← →で移動、Space/Enterでめくる、Escで終了）
  - めくり終わったらそのままテスト出題へ移行可能（定着）
  - 熟語のセクションは英熟語ターゲット1000の公式パート構成で選択
- **FSRS-7 スケジューラ**（自前実装。srs-benchmark の35パラメータ草案版由来で、2026年8月以降の確定版ではありません）：デュアル忘却曲線・短期/長期2系統の安定度更新・小数日間隔対応。Again/Hard/Good/Easy の4段階自己評価。各評価で次回間隔をプレビュー表示。
- **オンデバイス個人最適化（optimizer.js・実験的）**：復習履歴300件以上で、FSRS-7のパラメータを自分の記憶パターンに座標降下法でフィッティング。時系列ホールドアウト検証で過学習を防止し、改善しない場合は適用しない。処理は全て端末内で完結。※このアプリでの効果は未検証です。
- **スマートfuzz**：間隔±5%のランダム化（Anki本体と同方式）で復習日の集中と「並びで覚える」癖を防止。
- **Retrievability降順の復習並び**：1日の復習上限があるとき、想起確率が高い期限カードから今日の枠に入れます（Anki フォーラムでの提案と、このアプリの理想化シミュレーションに基づく暫定方針。公式の結論ではなく、期限の古い順より最古のカードの放置が長くなる弱点もあります）。
- **復習の期限は日単位**：保存している期日（ミリ秒）は変えず、判定だけを「期日の日付 ≦ 今日」にそろえています（前日の夜に解いたカードが、翌朝まだ期限前になって1日遅れるのを防ぐ。シミュレーションでは、期限超過が減り、想起確率は1〜2pt上がり、復習は1日あたり2〜3%増える）。ホームの件数・復習キュー・日次の総数は同じ判定です。
- **復習キューの自動生成**：復習期限カードを優先し、1日の新規カード上限と復習上限（設定で変更可）を尊重。上限に入らなかった期限カードは消さず、期限のまま明日以降に回します。上限に達した日は、どの入口からでも同じ案内を出します。もっとやりたい日は「あと20件続ける」で、その日だけ復習枠を足せます（押すたびに+20。並び順・期限・新規カードの解禁条件は変わらず、日付が変わると元の上限に戻ります。この枠は端末ローカルのみで同期しません）。設定で「1日の復習上限を使う」をOFFにすると、期限が来たカードを全部出します（長く休んだあとは1日目に大量に出ます。既定はON）。
- **インターリービング**：カテゴリを混ぜて出題（交互練習）。設定でON/OFF。
- **魔女文字表示（見た目だけ）**：設定の「外観」で、英字を『魔法少女まどか☆マギカ』の魔女文字で表示（古代／現代／音楽／ラテンから選択）。出題・採点・入力・学習データは変わらず、数字・記号・日本語はそのまま。端末ごとの設定で、クラウドには同期しない。フォントは非営利の範囲で使えるファンメイドのもの（`public/static/fonts/runes/NOTICE.md`）。
- **画面キーボード**：スマホ・タブレットの記入式（日本語→英語／例文穴埋め）では、OSのキーボードを出さず、アプリ内のキーボード（画面下に固定）で入力。出し入れによる画面の上下の動きがなく、解答後は同じ場所が採点ボタンに入れ替わる。物理キーボードも併用可。PC（マウス操作の端末）では通常の入力欄。設定の「画面キーボードで入力」でON/OFF（既定ON）。
- **記入の柔軟採点**：大小文字・記号・空白の差を許容。見出し語の「…」「+」「人」「比較級」は打たなくてよく、é は e で通ります。熟語の `of/about` 等のスラッシュ表記両対応。5文字以上で1文字違い（隣り合う入れ替えを含む）の入力は「おしい」と表示（推奨は「もう一度」のまま。打ち間違いなら自分で「できた」を選べます）。
- **成長するカロ**：ホームのカード。学習済みの語数で姿が5段階に変わります（0 / 150 / 600 / 1500 / 2800語）。カードを押すと、大きな絵・ひとこと・進み具合が見られます。段階が上がったあとにホームを開くと、「カロが成長しました！」の画面を1回だけ出します（進んだ段階は端末ごとの `localStorage` の `vf-karo-stage`。同期しません）。最終段階で正体を明かします。絵は `public/static/karo/stage1〜5.webp`（白地のまま、紙色の面に重ねて表示）。段階の語数・名前・ひとことは `karo.js` の `STAGES` で変えられます。
- **案内役（ヒント）**：画面の隅に小さなアイコンが出て、タップすると吹き出しでその画面（ホーム・採点・統計・設定）の使い方を伝えます。各ヒントは最初に見た1回だけ自動で開きます。設定の「ヒント」でオフにできます（この端末だけの設定。同期しません）。画像は `public/static/karo/`、本体は `karo.js`。
- **リーチ（苦手カード）検出**：FSRSの記憶状態で判定（復習5回以上 かつ 安定度1日未満）。一時的なミスではなく「何回復習しても定着しない」カードだけを統計で警告し、弱点集中モードの対象にする。閾値は `fsrs.js` の `LEECH`。新規カードを初日に何度やり直しても、リーチにはならない（最後の復習の日が、最初に解いた日 `first_day` より後になってから判定。`first_day` が無い既存カードは従来どおり。同期では手元の値を引き継ぐ）。
- **完全な復習ログ保存**：card_id・日時・評価・経過日数・所要時間・S/D前後値（将来のFSRSパラメータ最適化に対応）。
- **学習統計**：連続学習日数、直近保持率、総復習回数、記憶ステージ別件数、直近14日の学習量グラフ。
- **語彙一覧・検索・詳細**：全語彙をブラウズ・検索。語源カードは派生語・イメージ・覚え方・混同注意まで詳細表示。
- **設定**：目標保持率、1日の新規上限、セクション学習の新規カード数（10〜100・既定50）、出題形式のON/OFF、インターリービング、1日の復習上限（ON/OFFと上限数）、データリセット。
- **データのエクスポート/インポート**：学習進捗・記憶状態・統計をJSONファイルに書き出し（エクスポート）、別端末・別ブラウザへ引き継ぎ可能（インポート）。インポートは「統合（足し合わせ）」「置換（上書き）」を選択でき、不正ファイルは自動で拒否する。
- **データは既定でローカル完結**：学習進捗・FSRS状態・ログは localStorage に保存（ログインしなければ、サーバーには送られません）。バックアップはエクスポート機能で取得。
- **Supabase 認証（Googleログイン）**：「設定」タブの「アカウント」からGoogleアカウントでログイン／ログアウト可能。Supabase JS SDK v2（esm.sh CDN、ESモジュール）を `supabase-auth.js` で初期化し、`signInWithOAuth({provider:'google'})`（リダイレクト方式）を使用。ログイン状態は `persistSession` で永続化し、`window.VFAuth` 経由で非moduleのアプリ本体と橋渡しする。
- **クラウド同期（Supabase Database）**：ログインすると学習データ（カード記憶状態・ログ・設定・日次・既出）を Supabase の `user_data` テーブル（`user_id` 1行・`jsonb`）に自動同期。ローカル更新をデバウンス（約1.5秒）して `upsert` で保存し、複数端末間で進捗を共有できる。設定画面に同期ステータス（同期中／保存済み／エラー）を表示。
- **ゲストデータの引き継ぎと競合解決**：ログイン前（未ログイン=localStorage）に進めた学習データは、初回ログイン時に Supabase へ引き継ぐ。クラウド側にも既にデータがある場合は、**最終更新時刻が新しい方を自動採用**する（newest-wins、確認ダイアログなし・全置換）。注意: 2端末で同日に並行学習した場合、古い方の端末の当日分は上書きされる（フィールド単位のマージは行わない）。ログアウト時は未同期分をクラウドへ保存してからローカルデータを消去し、保存に失敗した場合は警告を表示して確認を求める。

## 技術構成

- **バックエンド**: Hono（Cloudflare Pages / Workers）— 静的データ配信＋SPA配信
- **フロントエンド**: Vanilla JS（依存最小）＋ TailwindCSS（CDN）＋ Font Awesome
- **アルゴリズム**: FSRS-7（35パラメータの草案版由来の自前実装）。srs-benchmarkのmulti-user最適化デフォルト重み＋オンデバイス座標降下法による個人パラメータ最適化（optimizer.js）
- **永続化**: ブラウザ localStorage
- **認証**: Supabase Auth（Google OAuth、JS SDK v2）
- **クラウド同期**: Supabase Database（`public.user_data` に学習データを1行=jsonbで保存、デバウンス自動同期）

## ローカルで動かす

Node.js 20.3 以上が必要です（Node.js 22 で動作確認しています）。

```bash
git clone https://github.com/skyvesmir/vocaforge.git
cd vocaforge
npm install
npm run dev
# 開発サーバー: http://localhost:5173
```

Cloudflare Pages に近い環境で確認するときは、ビルドしてからプレビューします。

```bash
npm run build
npm run preview
# http://localhost:8788
```

`pm2` で動かす場合は、`ecosystem.config.cjs`（ポート3000）を使います。

## デプロイ

- **プラットフォーム**: Cloudflare Pages
- **本番URL**: https://vocaforgestudyedition.pages.dev
- **プロジェクト名**: `vocaforgestudyedition`（production branch: `main`）
- **自動デプロイ**: Cloudflare Pages の GitHub 連携により、`main` への push で自動デプロイされます（ビルドコマンド `npm run build`、出力ディレクトリ `dist`）。
- **手動デプロイ**: `npx wrangler login` のあと `npm run deploy`。

### 接続情報（Supabase）

`public/static/config.js` の `window.VF_CONFIG` に集約しています。anon key は公開前提の値なので、意図的にリポジトリへコミットしています（`.gitignore` には入れません）。実際の保護は Supabase の RLS（`auth.uid() = user_id`）が担います。`config.js` が読めない場合は、クラウド同期を諦めてローカルのみで動作します（白画面にはなりません）。

### 自分の環境で動かす場合（Supabase の設定）

`config.js` の接続先は作者の Supabase プロジェクトです。フォークして使う場合は、自分のプロジェクトを用意して `config.js` を書き換えてください。ログインしなくても、ローカルだけで学習はできます。

### テスター版（ログイン・クラウド同期なし）

同じコードから、ログインのないテスター版を別にデプロイできます。

- ビルドコマンド: `npm run build:tester`（出力先は通常と同じ `dist`）
- `vite build` のあとに `dist/static/config.js` を「接続先なし」の設定へ差し替えるだけです。ソースの `config.js` と本番ビルド（`npm run build`）は変わりません。
- ホームの下部に「開発者へメッセージ」カードが出ます。押すと、カロが「協力お願いします！」と言う画面が開き、そこの「フォームを開く」ボタンから Google フォームへ新しいタブで遷移します。送り先は `scripts/build-tester.mjs` の `FEEDBACK_URL` で、本番ビルドには入りません。
- 設定画面のログイン欄は「テスター版」の説明に置き換わります。学習データはその端末のブラウザ（localStorage）だけに保存され、本番のデータとは混ざりません。
- Cloudflare Pages では、同じリポジトリの `main` を指す別プロジェクトを作り、ビルドコマンドに `npm run build:tester`、出力ディレクトリに `dist` を指定します。

- Authentication → Providers で **Google を有効化**（Google Cloud の OAuth クライアントID/シークレットを登録）。
- Authentication → URL Configuration の **Redirect URLs** に、公開URLとローカルのURL（`http://localhost:5173` など）を追加。
- **`user_data` テーブルを作成**し、RLS を有効化して「本人の行のみ読み書き可」ポリシーを設定（下記SQL）。

```sql
create table public.user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb,
  updated_at timestamptz default now(),
  updated_at_ms bigint
);
alter table public.user_data enable row level security;
create policy "own rows" on public.user_data
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
```

## データ構造

- **語彙カード（単語・熟語）**: `{id, no, term(英), meaning(日), section, sectionCode, sectionTitle, sectionRange}`（熟語のsectionは公式Part番号）
- **熟語全部バージョン（phrases_full.json）**: `{id(p-N共有/pf-N新規), no, term, meaning, section(1-48), sectionTitle(意味カテゴリ名), note?, example?, exampleJa?}`。meta.json の `phrase_full_sections` に48セクションの `{section, title, count}`
- **単語全部バージョン（words_full.json）**: `{id(w-N共有/wf-N新規), no, term, ipa, pos, meaning, section(1-53), note?, example?, exampleJa?, etym?(語源ヒント), syn?(類義語グループ)}`。並びは意味カテゴリ別グルーピング済みCSVに準拠。全エントリの meaning は品詞マーカー（【名】【他】【自】【形】等）付き（2026-07-24 完全化。words_target.json も同形式に統一）。meta.json の `word_full_sections` に53セクションの `{section, title, count}`（旧CSVにのみあった6語は意味で正しい位置に挿入：dispute→#17b議論・論争のcontroversy隣、torture→#22b犯罪・法のpunitive隣、troop/shield/warrior/assault→#45b軍事・戦争のbattalion/weapon/soldier/raid隣）
- **語源カード**: `{id, category(prefix/suffix/root), headword, variants, theme, themeGroup(意味大分類), group("category:themeGroup"複合キー), core(コア意味), derived, origin, image_hint, examples[], tips, confusion, importance, learnable}`
- **語源グループ（meta.etym_groups）**: `{category, theme, key, count}` — カテゴリ×意味大分類の選択単位（39グループ）
- **記憶状態（localStorage）**: `{state, stability(S), difficulty(D), due, last_review, reps, lapses, is_leech}`（FSRS）
- **クラウド行（Supabase `public.user_data`）**: `{user_id(uuid, PK), data(jsonb):{cards, logs, settings, daily, seen}, updated_at(timestamptz), updated_at_ms(bigint)}`
- **復習ログ（localStorage）**: `{card_id, reviewed_at, grade, format, elapsed_days, duration_ms, s_before/after, d_before/after}`
- **バックアップファイル（エクスポート/インポート）**: `{app:'vocaforge', type:'vocaforge-backup', version, exportedAt, data:{cards, logs, settings, daily, seen}}`

## HTTPエンドポイント

- `GET /` — アプリ本体（SPA）
- `GET /api/health` — ヘルスチェック（`{ok:true,name:"VocaForge"}`）
- `GET /static/data/etymology.json` — 語源データ692件（MIT）

アプリは、このほかの学習データも `/static/data/` から読み込みます（「データとライセンスについて」を参照）。

## 今後の予定

- 音声読み上げ（TTS）による発音学習
- SSP-MMC型の「コスト最小化スケジューリング」（目標保持率固定の代わりに学習時間/知識量のトレードオフを直接最適化。公式検証では高い固定DRに勝てないとの結果のため現状見送り）
- コロケーション（語の典型的な組み合わせ）の追加

## コントリビュート

語源データ（`public/static/data/etymology.json`）の誤りの指摘や、補足の提案を歓迎します。[Issue（語源データの修正・追記）](https://github.com/skyvesmir/vocaforge/issues/new?template=etymology-fix.md) から送ってください。

特に助かるのは、例単語の訳の見直し、`confusion`（似た語根の区別）が空欄のカードの追記、語源欄が言語名だけのカードの補足です。
