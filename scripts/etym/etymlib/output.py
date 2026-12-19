import csv,io,json,os,tempfile
from pathlib import Path

def encode(obj):return json.dumps(obj,ensure_ascii=False,separators=(',',':'))+'\n'

def save(path,text):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as tmp:
        try:
            tmp.write(text.encode('utf8'));tmp.flush();os.fsync(tmp.fileno())
            tmp.close();os.replace(tmp.name,path)
        finally:Path(tmp.name).unlink(missing_ok=True)

def removed_rule(engine,word,card,selected,issues):
    from .engine import family
    if card in issues:return 'D-HOLD',issues[card]
    c=engine.cards[card];term=word['term'].lower().replace('-','')
    if any(family(c)==family(engine.cards[other]) for other in selected):
        return 'D-SENSE','同形・類似形は別の語義または由来のカードを選択'
    if not any(f in term for f in engine.shapes[card]):
        return 'D-FORM','見出し・異形の表記がなく歴史的異形も未確認'
    if c['category']=='prefix':return 'D-PRE','語頭と後続語幹の組み合わせが未確認'
    if c['category']=='suffix':return 'D-END','語末の機能・品詞・基体の裏付けが不足'
    return 'D-STEM','語根の両側の境界または語義が裏付けられない'

def reviews(engine,links,issues,current):
    def number(v,default):return int(v) if str(v).isdecimal() else default
    rows=[]
    for idx,w in enumerate(engine.words):
        k=w['id']; suspects=issues.get(k,{})
        removed=sorted(set(current.get(k,()))-set(links.get(k,())))
        if not suspects and not removed:continue
        ids=sorted(suspects) or [c for c in removed if c in engine.cards]
        if not ids:continue
        reasons=list(dict.fromkeys(removed_rule(engine,w,c,links.get(k,[]),suspects)[1] for c in ids))
        reason='／'.join(reasons).replace('。','、')
        p=1 if len(suspects)>1 else 2 if suspects and '裏付け' not in reason else 3 if suspects else 4
        labels='; '.join(i+' '+engine.cards[i]['headword'] for i in ids if i in engine.cards)
        if not labels:continue
        row=dict(priority=p,word_id=k,term=w['term'],candidates=labels,why=reason.rstrip('。')+'。',meaning_head=w.get('meaning','')[:30])
        rows.append(((p,not bool(removed),number(w.get('section'),idx),number(w.get('no'),idx),idx),row))
    return [x[1] for x in sorted(rows)[:400]]

def csv_text(rows):
    buf=io.StringIO(newline='');writer=csv.DictWriter(buf,fieldnames='priority word_id term candidates why meaning_head'.split())
    writer.writeheader();writer.writerows(rows);return buf.getvalue()
