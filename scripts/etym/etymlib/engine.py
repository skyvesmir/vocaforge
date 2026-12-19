"""Pure deterministic candidate generation. No current links, tags or test cases."""
import re
from collections import defaultdict
from lexicon import prefix, roots, policy, history

ROLES=('prefix','root','suffix')
GROUP={key:s for s in policy.GROUPS for key in s.split()}

def parts(term):
    return re.findall('[a-z]+',re.sub(r'\([^)]*\)','',term.lower()))

def family(c):
    head=re.sub('[¹²³⁴⁵]','',c['headword'].split('（')[0]).strip().lower()
    return GROUP.get(c['id'],(c['category'],head))

def forms(c):
    plain=re.sub(r'（[^）]*）|\([^)]*\)',' ',c['headword']+' '+(c.get('variants') or ''))
    return sorted(set(re.findall('[a-z]+',plain.lower())),key=lambda x:(-len(x),x))

def validate(rows,kind):
    if not isinstance(rows,list): raise ValueError(kind+': 配列が必要')
    seen=set()
    for i,r in enumerate(rows):
        def require(field):
            if not isinstance(r.get(field),str) or not r[field].strip():raise ValueError(f'{kind}[{i}].{field} が空か不正')
        if not isinstance(r,dict): raise ValueError(f'{kind}[{i}] はオブジェクトでない')
        require('id')
        if r['id'] in seen:raise ValueError('重複ID '+r['id'])
        seen.add(r['id'])
        if kind=='words':
            require('term')
            for field in ('meaning','pos'):
                if field in r and not isinstance(r[field],str):raise ValueError(f'{kind}[{i}].{field} は文字列が必要')
        else:
            require('headword')
            if r.get('category') not in ROLES:raise ValueError('カード種別不正 '+r['id'])
            if not isinstance(r.get('variants',''),str) or not isinstance(r.get('examples',[]),list):raise ValueError('異形・代表語の型不正 '+r['id'])
            if not isinstance(r.get('core',''),str):raise ValueError('核義不正 '+r['id'])
            for e in r.get('examples',[]):
                if not isinstance(e,dict) or not isinstance(e.get('word'),str) or not e['word'].strip():raise ValueError('代表語不正 '+r['id'])

def bases(t,s):
    b=t[:-len(s)]
    if s=='ion' and not b.endswith(('t','s','x')):return
    if s in ('ence','ance','ency','ancy') and len(b)<3:return
    if s=='ize' and len(b)<3:return
    if s=='ive' and not b.endswith(('t','s','v','x')):return
    if s in ('ology','graphy'):
        yield b
        return
    yield b
    if s[0] in 'aeiou':
        yield b+'e'
        if len(b)>3 and b[-1]==b[-2]:yield b[:-1]
    if b.endswith('i') and s not in ('ion','ment','tion','sion'):yield b[:-1]+'y'
    if s=='ion':yield b+'e'
    if s=='ation':yield b+'ate'
    if s=='ity' and b.endswith('bil'):yield b[:-3]+'ble'
    if s in ('ance','ence','ancy','ency'):yield b+s[:2]+'t'
    if s=='ive':yield b+'ion'

class Engine:
    def __init__(self,words,cards):
        validate(words,'words');validate(cards,'cards')
        self.words=words
        self.cards={c['id']:c for c in cards}
        self.terms={w['term'].strip().lower() for w in words}
        self.verbs={w["term"].lower() for w in words if "動" in w.get("pos","")}
        self.examples=defaultdict(set); self.shapes={};self.lookup=defaultdict(set)
        for cid,c in self.cards.items():
            self.shapes[cid]=forms(c)
            for f in self.shapes[cid]:self.lookup[c['category'],f].add(cid)
            for e in c.get('examples',[]):
                t=e['word'].lower().strip(); self.examples[t].add(cid); self.terms.add(t)
        self.holds=defaultdict(list)
        for cid,_,_,pattern,reason in policy.HOLDS:
            self.holds[cid].append((re.compile(pattern),reason))
        self.rules=[]
        for kind,rows in [('R-PRE',prefix.ROWS),('R-ROOT',roots.ROWS)]:
            for cid,_,score,left,right,reason in rows:
                if cid in self.cards:
                    self.rules.append((cid,kind,score,re.compile(f'({left})({right})'),reason))

    def analyze(self,w):
        term=w['term'].strip().lower(); chunks=parts(term)
        candidates={}; uncertain={}; trace=[]
        def offer(cid,rule,score,evidence,loc=0):
            if cid not in self.cards:return
            card=self.cards[cid];role=card['category']
            for pattern,reason in self.holds.get(cid,()):
                if pattern.match(term):
                    uncertain[cid]=reason
                    return
            d=dict(card=cid,role=role,score=score,rule=rule,evidence=evidence)
            if cid not in candidates or candidates[cid][0]['score']<score:
                candidates[cid]=(d,loc)
            elif rule in ('R-PRE','R-ROOT','R-JOIN'):
                # 代表語に一致しても、独立に分解できた根拠を残す。
                top,_=candidates[cid]
                top['evidence'].extend(x for x in evidence if x not in top['evidence'])
        for cid in sorted(self.examples.get(term,())):
            c=self.cards[cid];fs=[x for x in self.shapes[cid] if x in term]
            cue='綴り '+fs[0] if fs else '表記変化：'+c['headword']+' → '+term
            cue=history.NOTES.get(cid,cue) if not any(len(f)>1 for f in fs) else cue
            offer(cid,'R-EX-'+c['category'].upper(),.99,['代表語完全一致 '+term,cue,'核義 '+c.get('core','')])
        for chunk in chunks:
            if len(chunk)<3:continue
            for cid,rule,score,pat,why in self.rules:
                m=pat.match(chunk)
                if not m:continue
                a,b=m.groups(); at=len(a) if rule=='R-ROOT' else 0
                offer(cid,rule,score,[why,'境界 '+(a or '∅')+' + '+chunk[len(a):], '識別形 '+b],at)
            for cid,_,score,s,why in policy.SUFFIX:
                if cid not in self.cards or not chunk.endswith(s) or len(chunk)-len(s)<2:continue
                pos=w.get('pos','')
                target='形' if s in ('ive','ous','able','ible','ful','less') else '動' if s in ('ize','ify') else '名'
                if pos and target not in pos:continue
                if s in ('ence','ance') and len(chunk)<7:continue
                base=next((b for b in bases(chunk,s) if len(b)>=3 and b in self.terms),None)
                if base:
                    offer(cid,'R-SUFFIX',score,[why,'語末 -'+s,'綴りの対応候補（直接の祖形とは限らない） '+base],len(chunk)-len(s))
            for cid,_,score,pattern,pos,why in policy.DERIV:
                if pos not in w.get('pos','') or cid in candidates:continue
                match=re.fullmatch(pattern,chunk)
                if match:offer(cid,'R-DERIV',score,[why,'語末 '+match[1],'要求品詞 '+pos],match.start(1))
            if (chunk.endswith(('er','tor','sor')) and '名' in w.get('pos','') and '形' not in w['pos']
                    and re.search(r'者|人|員|師|家|手|官|士',w.get('meaning',''))):
                verb=next((b for b in bases(chunk,chunk[-2:]) if len(b)>=4 and b in self.verbs),None)
                if verb:offer('Suf-004','R-AGENT',.95,['人を表す名詞','動詞と対応 '+verb,'語末 -'+chunk[-2:]],len(chunk)-2)
            # 上位語をそのまま継承せず、否定・反復に限って独立基体を要求
            for p,cid in [('un','Pref-003'),('re','Pref-002')]:
                base=chunk[len(p):]
                if chunk.startswith(p) and len(base)>=4 and base in self.terms:
                    if p=='un' and not chunk.startswith(('under','uni','until')):
                        offer(cid,'R-BASE',.95,['否定・逆転の生産的接頭辞','基体 '+base])
                    elif p=='re' and re.search('再び|再度|し直|もう一度|再[編建開構]',w.get('meaning','')):
                        offer(cid,'R-BASE',.95,['反復の意味','基体 '+base])
            # 構造的な未確定候補だけをレビュー対象にする
            for i in range(2,min(7,len(chunk)-2)):
                p,stem=chunk[:i],chunk[i:]; ids=self.lookup.get(('prefix',p),())
                if ids and (stem in self.terms or any(self.lookup.get(('root',f)) for f in (stem,stem.removesuffix('e')))):
                    for cid in sorted(ids):
                        if cid not in candidates:trace.append((cid,p+' + '+stem+' は成立候補だが語族の裏付けなし'))
        # 既に見つかった語根に連続する場合だけ、語頭の曖昧な形を許す。
        for cid,_,score,left,rid,why in prefix.JOIN:
            if rid not in candidates or not term.startswith(left):continue
            match=next((f for f in self.shapes[rid] if term.startswith(f,len(left))),None)
            if match:offer(cid,'R-JOIN',score,[why,left+' + '+match,'語根 '+rid])
        ordered=sorted(candidates,key=lambda k:(-candidates[k][0]['score'],k))
        selected=[]; used=set()
        for cid in ordered:
            group=family(self.cards[cid]); d=candidates[cid][0]
            rivals=[k for k in ordered if family(self.cards[k])==group and candidates[k][0]['score']==d['score']]
            if group in used or len(rivals)>1:
                used.add(group)
                uncertain[cid]='同形候補が競合し意味・系統の照合が必要';continue
            if len(selected)>=4:
                uncertain[cid]='上限4枚、代表語・語族を優先';continue
            used.add(group);selected.append(cid)
        selected.sort(key=lambda k:(ROLES.index(candidates[k][0]['role']),candidates[k][1],k))
        if not any(self.cards[k]['category']=='prefix' for k in selected):
            for k,r in trace:
                if k not in selected:uncertain.setdefault(k,r)
        return [candidates[k][0] for k in selected],uncertain,trace

    def explain(self,w):
        selected,issues,trace=self.analyze(w)
        known={d['card'] for d in selected}|set(issues)
        discarded={}
        for t in parts(w['term']):
            for cid,shapes in sorted(self.shapes.items()):
                if cid in known or cid in discarded:continue
                role=self.cards[cid]['category']
                for f in shapes:
                    if len(f)<(3 if role=='root' else 2):continue
                    hit=t.startswith(f) if role=='prefix' else t.endswith(f) if role=='suffix' else f in t
                    if hit:
                        discarded[cid]=f+' は表記のみ一致：'+{'root':'語族・境界未確認','prefix':'同化条件・後続系列未確認','suffix':'基体・機能未確認'}[role]
                        break
        return dict(parts=parts(w['term']),accepted=selected,review=issues,rejected=discarded)

    def run(self):
        detail={};review={}
        for w in self.words:
            links,issues,_=self.analyze(w)
            if links:detail[w['id']]=links
            if issues:review[w['id']]=issues
        return {wid:[d['card'] for d in ds] for wid,ds in detail.items()},detail,review
