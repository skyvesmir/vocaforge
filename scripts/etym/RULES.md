# リンクを作り直す

テストは `python3 -m unittest discover -s scripts/etym/tests`。リポジトリ直下で、Python 3.11 標準ライブラリだけで、次のように生成します（元の `public/static/data/etym_links.json` は上書きしません）。

```sh
D=public/static/data
E=scripts/etym
OUT=/tmp/etym   # 出力先（リポジトリの外を推奨）
mkdir -p $OUT
python3 "$E/build_etym_links.py" --words "$D/words_full.json" --etym "$D/etymology.json" --out "$OUT/etym_links.json" --detail "$OUT/etym_links.detail.json" --review "$OUT/review.csv" --explain export image independence --write
```

`--write` を外すと書きません。`--review` は同じ幹名の CSV と JSON の両方を作ります。現行は words と同じフォルダの etym_links.json（無ければ空）。現行は差分・確認順位のみに使用し、採否に使いません。元ファイルを保護するため必ず別の出力先を指定してください。出力はファイル単位で置換し、一式の一括トランザクションではありません。

`--explain` は分割・accepted（採用した規則、根拠）・review（保留）・rejected（表記だけの主な却下候補）を返します。例：export → Pref-024, Root-003。語根は見つかっても全ての語源段階を1枚ずつ表示するわけではありません。確度は証拠の順位を表す定数で確率ではありません。

## どこを直すか

1. `--explain` で語を調べます。分解は英字を小文字化、括弧内を除去、非英字で分割。代表語は語全体の一致のみ。文字列部分一致だけで採用しません。元の etym タグも不使用です。
2. `lexicon/prefix.py` の add は番号・接頭形・後続系列・理由です。空白で系列を分け、各断片は正規表現。例：il + leg 系の否定。`roots.py` の root は番号・左境界群・語根と右文脈・理由。`_` は語頭、`$` は末尾。既定は後ろに派生が続くことを許します。新しい系列では短い断片を避け、似ただけの語を合成テストに追加します。番号1000以上は Add。`JOIN` は語根も独立に候補となるときの追加条件です。
3. 代表語でも根拠が弱ければ `policy.py` の hold にカード・先頭からの正規表現・反証を書きます。同じカードに複数行を記載でき、最初に一致した反証を採用。別カードの採用は強制しません。`history.py` は表記差を説明するだけの注記です。例：domare と domus、edere と eat、弦と心は同一視しません。全保留の語と理由は diff_vs_current.md の「代表語の不採用」を参照。
4. 例外を追加する前に採用・却下両側のテストを作り、上の手順を実行。出力は語順、各語は prefix → root → suffix、同役割では推定位置、次に ID。最大4枚。証拠順位、同点ならIDで上限処理。同族内の最高点同点は双方保留。見出しの上付き番号と全角括弧以降を除いた形に加え、GROUPS で異なる見出しの競合もまとめます。学習上の重複を避け un/uni も同群です。

## 採用規則

|ID|証拠・例|避ける例・限界|
|---|---|---|
|R-EX-PREFIX|代表語、著者の系列指定、反証照合。例 export|input は英語基体、ラテンの同形は保留|
|R-EX-ROOT|同上。音変化は注記併用。例 obey|indomitable・edible の異系統|
|R-EX-SUFFIX|同上。例 independence|lonely の副詞解釈、iconoclast の -ist|
|R-JOIN|既知の語根と直前形、許可された組。例 receive|republic の語頭だけでは不可|
|R-PRE|同化を含む形と歴史的な後続系列。例 im + balance|image、until、real。in は否定・方向・英語、pro はラテン・ギリシャ・代理。ex は外・強意・元（原則代表語）|
|R-ROOT|左境界＋語族の異形・右文脈。例 receptive|caput と capere、servire と servare、視覚と分割の区別|
|R-BASE|un + 登録基体、re は意味にも反復の手掛かり。例 reconstruct|under、uni を機械的に切らない|
|R-AGENT|人を示唆する意味・名詞・対応する動詞・語尾。例 developer|honor、形容詞兼用、比較級|
|R-SUFFIX|語末、対応基体（e 脱落、重子音、y/i、ion/ive など）、品詞があれば照合。例 washable|綴りの対応語が直接の祖形だとは限らない|
|R-DERIV|長い派生形または限定した短形と品詞。例 ruthless|flagship、unstable。借用語の再分析に注意|

単なる -s、-ed、-ing、-ly は代表語以外は原則付けません。-tion、-ity、-ous などは意味や派生機能を学べる場合に残します。ギリシャ語などは語根と複合語尾の説明が重なる場合があります。全組み合わせの総当たりではなく、語族表で事前制限した候補を列挙します。未知の借用語や未登録の系列は漏れます。逆に既知の断片で始まる未知語には誤一致し得ます。カード著者の判断と表の判断は独立の証拠ではありません。

## 確認と監査

確認順位は1 複数の未解決候補、2 代表語などの反証・競合、3 境界はあり得るが未確認、4 旧リンクの削除のみ。同順位は旧リンクへの影響、section、no、入力順。400行の打ち切りであり、全却下リストではありません。削除全件は差分の D-HOLD（保留）、D-SENSE（別義）、D-FORM（表記なし）、D-PRE（接頭系列）、D-END（接尾機能）、D-STEM（語根）を参照。

規則別の抜き取り監査の道具は、このリポジトリには同梱していません（監査の結果は PR 本文を参照）。

参照した辞書の検索結果：[indomitable](https://www.etymonline.com/word/indomitable)、[alone](https://www.etymonline.com/word/alone)、[proliferation](https://www.etymonline.com/word/proliferation)、[proliferate](https://www.merriam-webster.com/word-of-the-day/proliferate-2009-03-11)。全件の辞書照合はしていません。
