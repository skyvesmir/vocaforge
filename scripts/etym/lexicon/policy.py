"""例語の反証。否定情報だけを与え、代替カードは指定しない。"""
HOLDS=[]
def hold(cid,pattern,why):
    HOLDS.append((cid,'review',.45,pattern,why))

hold('Root-012','dilat','広げる dilatare と延期する differre の区別が必要')
hold('Root-054','morbid','病気 morbus と死 mors の直接の派生関係は不明')
hold('Root-055','humid|posthum','湿気 umere・最後 postumus。後代の綴りの影響は区別')
hold('Root-059','core$','果実の芯の語源には異説がある')
hold('Root-068','discord','ラテン cor の複合でギリシャの弦ではない')
hold('Root-091','.*domit','domare 飼い慣らす。domus と別')
hold('Root-115','temper','temperare と tempus の関係は不確実')
hold('Root-119','(?:be)?long$','英語の long とラテン longus は同源でも直接の部品ではない')
hold('Root-121','rapproch','prope 系の仏語、proximus の直接派生ではない')
hold('Root-145','dose|anecdot|antidot','ギリシャ語 didonai 系、ラテン donare ではない')
hold('Root-152','reminisc|comment|mention','記憶の動詞と mens の直接派生を区別')
hold('Root-157','archiv','行政庁 arkheion と古い archaios を区別')
hold('Root-196','esoph','ギリシャ語の後半の分析に異説')
hold('Root-293','edib','edere のラテン派生で英語 eat は部品でない')
hold('Root-296','night','mare は悪霊、夢は意味上の連想')
hold('Root-309','.*wise$','様態を表す接尾辞と賢い形容詞を区別')
hold('Add-1009','profound','profundus の fundus は底。注ぐ fundere とは別')
hold('Add-1010','hesit','haesitare と haerere の関係は要精査')
hold('Add-1069','relig','religare 説と relegere 説が競合')
hold('Add-1079','radi(?:an|at|us)','radius 光線と radix 根を区別')
hold('Add-1097','convey','仏語 voie・via 経由で vehere の直接派生ではない')
hold('Pref-005','in(?:put|come|take|sight)','英語基体との複合でラテン接頭辞でない')
hold('Pref-016','posthum','postumus の最上級で humus との複合ではない')
hold('Pref-047','medit','ラテン medius、英語 mid は直接の部品ではない')
hold('Pref-048','meditat','meditari 熟考する、中央とは異なる')
hold('Pref-061','ultim','ultimus は最上級で ultra は直接の接頭辞でない')
hold('Pref-101','a(?:mount|part|ppar|pert)','ad の複合または別系統、ab 同化とは断定できない')
hold('Pref-115','gigant','巨人 gigas の派生で単位接頭辞ではない')
hold('Suf-003','lonely|friendly|lovely','形容詞の -ly を優先')
hold('Suf-033','.*clast','壊す者 klastes で -ist ではない')
hold('Suf-042','polish','国籍の固有形と磨く動詞を小文字化すると衝突')
hold('Suf-057','.*cracy','kratia のまとまりを優先し重複分割を保留')
hold('Suf-084','reform','動詞 form の前に re が付く構造')
hold('Suf-091','satellit','satelles の語幹末を接尾辞としない')
hold('Suf-106','.*abilia','中性複数 -ia で -ana ではない')
hold('Suf-114','kindred','古英語 ræden 系で複数語尾ではない')
hold('Suf-136','.*ple$','-ple と -tuple は境界が異なる')
hold('Suf-139','unique|antique','ラテン unicus・antiquus でフランス語の綴りだけでは判定困難')

# 位置が同じ場合に競合するカード。見出し全体が異なるものもまとめる。
GROUPS=['Pref-003 Pref-053','Pref-004 Pref-005 Pref-094','Pref-014 Pref-015 Pref-106',
'Pref-024 Pref-108 Pref-109 Pref-123','Pref-025 Pref-110','Pref-026 Pref-027 Pref-101 Pref-011',
'Root-007 Root-061','Root-017 Root-018','Root-034 Root-035','Root-044 Root-045',
'Root-062 Root-063','Root-130 Root-131','Root-059 Root-068','Root-071 Root-072',
'Root-123 Root-124','Suf-003 Suf-020','Suf-004 Suf-049','Suf-026 Suf-027 Suf-028 Suf-113']
SUFFIX=[]
def suffix(num,forms,why):
    for form in forms.split():SUFFIX.append((f'Suf-{num:03}','accept',.94,form,why))
for num,forms,why in [(1,'ation tion sion ion','行為・結果の名詞'),(2,'able ible','可能・適性'),(5,'ness','性質の名詞'),(6,'ity','状態の名詞'),(7,'ment','結果の名詞'),(9,'ance ence ancy ency','状態・行為'),(13,'ive','性質・傾向'),(14,'ous','性質'),(15,'ful','充足'),(16,'less','欠如'),(23,'ize','動詞化'),(24,'ify','使役'),(29,'hood','状態'),(30,'ship','関係'),(32,'ism','主義'),(33,'ist','専門・支持者'),(61,'ology','学問'),(62,'graphy','記述')]:suffix(num,forms,why)
hold('Add-1120','discrimin','ラテン cernere 系でギリシャ語の直接派生ではない')
hold('Pref-101','amend','emendare の短縮で ex 由来。ab としない')
hold('Root-903','somber','仏語 sombre から先の語源が不確実')
hold('Pref-046','maxim$','maxima sententia の名詞化で独立した後続基体がない')
hold('Add-1146','famili','品詞別の -ar が同時に例示される一般カードは保留')
hold('Add-1147','necessar','形容詞専用の -ary が同時に例示される場合を優先')
hold('Root-283','standar','軍旗を指す仏語 estandart の起源には諸説')
# 長い派生語尾とその前の境界。明白な単独語・別形態素は正規表現の段階で外す。
DERIV=[]
def deriv(n,pattern,pos,why):
    DERIV.append((f'Suf-{n:03}','accept',.93,pattern,pos,why))
deriv(1,r'[a-z]{3,}(ation|ition|ution|tion|sion)','名','ラテン系の行為・結果名詞の長形')
deriv(2,r'(?!un[a-z]{1,2}able$)[a-z]{3,}(able|ible)','形','可能・適性の長形容詞')
deriv(5,r'(?:[a-z]{4,}|one)(ness)','名','状態・性質のゲルマン系名詞')
deriv(14,r'[a-z]{3,}(ious|eous|ous)','形','ラテン系性質形容詞の長形')
deriv(16,r'[a-z]{3,}(less)','形','欠如を表す形容詞、接続詞などを除外')
deriv(30,r'(?:[a-z]+(?:er|or|ist|ian|ant|ent|rn)|hard|kin)(ship)','名','関係・資格を表す名詞')
deriv(11,r'[a-z]*(?:log|graph|phys|techn|chem|crit|pol[it]+|philosoph|theor|metr|hist[o]r|econ[o]m|eth|clin|surg|mechan|electr|empir|skept)(ical)','形','学術的・関係的形容詞')
deriv(32,r'[a-z]{4,}(ism)','名','思想・過程を示す名詞形')
deriv(2,r'(?:ed|au[d]|fl[e]x|leg|vis|ris|cred)(ible)','形','ラテンの短い動詞語幹＋可能を示す -ible')
hold('Add-1039','cryptic','ギリシャ形容詞 kryptikos の派生、接頭辞付きの複合ではない')
hold('Pref-110','endeav','古仏語 en devoir の句を強意の接頭辞とみなせるか要確認')
