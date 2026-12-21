<div align="center">
  <img src="public/static/vocaforge-logo.webp" alt="VocaForge" width="324">
  <p><strong>英単語・熟語・語源を、つなげて覚える。</strong></p>
  <p><a href="https://vocaforgestudyedition.pages.dev/"><strong>VocaForge を開く ↗</strong></a>　·　<a href="docs/guide.md">使い方と同期</a>　·　<a href="docs/README.md">開発ガイド</a>　·　<a href=".github/CONTRIBUTING.md">参加する</a></p>
</div>

VocaForge は、日本語で英語を学ぶ人のためのブラウザアプリです。単語の意味を選ぶ練習から、自分で綴りを思い出す練習へ。答え合わせの後に手応えを記録すると、FSRS がカードごとに次の復習日を計算します。

<p align="center">
  <img src="docs/images/today.png" width="31%" alt="ホーム。今日の復習状況と新規学習の開始ボタン">
  <img src="docs/images/question.png" width="31%" alt="出題。require の意味を4つの選択肢から選ぶ">
  <img src="docs/images/export.png" width="31%" alt="単語の詳細。export の動詞と名詞の意味、例文、接頭辞と語根のリンク">
</p>

<sub>左からホーム、四択問題、単語の詳細。テスター版で撮影した画面です。</sub>

## まずは1枚

1. [アプリ](https://vocaforgestudyedition.pages.dev/)を開き、**学習** からデッキと範囲を選びます。迷ったら「全体からおまかせ出題」で始められます。
2. 答えを確認し、思い出しやすさを「もう一度」「難しい」「できた」「簡単」から選びます。キーボードなら **1〜4** です。
3. 次回は **ホーム** から、復習日を迎えたカードに取り組みます。苦手なカードを集めた練習や、一覧から開くフラッシュカードも使えます。

複数の端末で続けるなら、学習を始める前に **設定 → アカウントと同期 → Googleでログイン**。ゲストの記録は端末に残り、ログインしても自動では統合されません。[機種変更・オフライン学習・バックアップの手順](docs/guide.md)

## なぜ export と import は似ている？

共通する語根 **port-** は「運ぶ」。その前に付く部分を見ると、運ぶ方向がわかります。

| 単語 | 方向の手がかり | 意味 |
| --- | --- | --- |
| **ex**port | 外へ | 輸出する |
| **im**port | 中へ | 輸入する |
| **trans**port | 向こう側へ | 輸送する |

**設定 → 単語データベース → 全部バージョン** を選び、**一覧** で `export` を検索してみてください。単語の詳細で「語源」の **port-** をタップすると、語根のカードを開けます。

英単語 **6,560語** のうち **3,295語** に、語源カードへのリンクが計 **4,927件** あります。全692枚のうち、単語から直接たどれる語源カードは523枚です。[リンクの生成規則](scripts/etym/RULES.md)

## 学ぶ範囲を選ぶ

| デッキ | 選べる範囲 |
| --- | --- |
| 英単語 | ターゲット1900 ／ Leap 2,297語 ／ 全部バージョン 6,560語 |
| 英熟語 | ターゲット1000 ／ 全部バージョン 2,606熟語 |
| 語源 | 接頭辞・語根・接尾辞の計692枚 |

各バージョンには共通の語が含まれます。同じ単語の進捗は、単語データベースを切り替えても引き継がれます。

## 保存とプライバシー

- ログイン中は端末に記録し、オンラインでクラウドに同期します。端末を替える前に「同期して再読み込み」を押し、「クラウドに保存済み」を確認してください。
- オフライン起動は自分専用の端末で許可できます。共有端末では許可しないでください。
- [同期に困ったとき](docs/guide.md#trouble)は端末のデータを消さず、記録を保全してください。バックアップJSONや認証画面のURLは公開しないでください。

## 開発・フィードバック

[ローカルで試す](docs/README.md) · [クラウドの構成](docs/shared-cloud.md) · [Liquid Glass](docs/astra-glass.md) · [更新履歴](CHANGELOG.md)

個人で設計し、AIを活用して開発しています。例文はAI生成で、語義や語源に誤りが残る可能性があります。[語源の修正案](https://github.com/skyvesmir/vocaforge/issues/new?template=etymology-fix.md)や[不具合の報告](https://github.com/skyvesmir/vocaforge/issues/new?template=bug.md)を歓迎します。脆弱性は[非公開の報告手順](.github/SECURITY.md)をご覧ください。

## データとライセンスについて

[MITライセンス](LICENSE)の対象は、独自のソースコードと[語源データ](public/static/data/etymology.json)です。教材の並びを含むその他の `public/static/data/` と `vocab_work/` は個人学習用で、再利用・再配布を許諾していません。掲載見直しのご連絡は [Issues](https://github.com/skyvesmir/vocaforge/issues) へお願いします。

第三者の画像・フォント・ライブラリには個別の条件が適用されます。[魔女文字フォントの注意事項](public/static/fonts/runes/NOTICE.md)（非営利利用を前提）と [Liquid Glass 関連のライセンス](public/static/glass-LICENSE.txt)もご確認ください。

<details>
<summary>English overview</summary>

VocaForge is a browser-based English vocabulary trainer for Japanese speakers. Practice words and phrases, study 692 etymology cards and explore links from 3,295 words, and schedule reviews with FSRS. Sign in with Google before studying to sync across devices. Guest progress stays in the current browser.

The MIT license covers the project's own source code and the etymology dataset only. Other learning datasets and the files under `vocab_work/` are not licensed for reuse or redistribution. Third-party assets have separate terms.

</details>
