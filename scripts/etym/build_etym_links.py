#!/usr/bin/env python3
import sys
sys.dont_write_bytecode=True
import argparse,json
from pathlib import Path
from etymlib.engine import Engine
from etymlib.output import encode,save,reviews,csv_text

def load(path):return json.loads(path.read_text(encoding='utf8'))
def pairs(d):return {(k,c) for k,ids in d.items() for c in ids}

def main():
    p=argparse.ArgumentParser(description='語源カードのリンクを提案。--write なしは読取専用。')
    for name in ('words','etym','out','detail','review'):
        p.add_argument('--'+name,type=Path,required=name in ('words','etym','out'))
    p.add_argument('--write',action='store_true');p.add_argument('--explain',nargs='+',action='extend',default=[])
    args=p.parse_args()
    try:
        current=args.words.with_name('etym_links.json')
        old=load(current) if current.exists() else {}
        if not isinstance(old,dict) or any(not isinstance(v,list) or not all(isinstance(c,str) for c in v) for v in old.values()):
            raise ValueError('現行リンクの形式不正')
        engine=Engine(load(args.words),load(args.etym))
        links,detail,issues=engine.run();a,b=pairs(old),pairs(links)
        print(f'{len(engine.words)}語中 {len(links)}語 / {len(b)}リンク 旧比 +{len(b-a)} -{len(a-b)}')
        for q in args.explain:
            w=next((w for w in engine.words if w['term'].lower()==q.lower()),dict(term=q))
            print(q,encode(engine.explain(w)).strip())
        if not args.write:return
        files=[(args.out,encode(links))]
        if args.detail:files.append((args.detail,encode(detail)))
        if args.review:
            rows=reviews(engine,links,issues,old)
            files.extend([(args.review.with_suffix('.json'),encode(rows)),(args.review.with_suffix('.csv'),csv_text(rows))])
        paths=[f.resolve() for f,_ in files]
        if len(set(paths))!=len(paths) or set(paths)&{args.words.resolve(),args.etym.resolve()}:
            raise ValueError('入出力パスが重複')
        for f,data in files:save(f,data)
    except (ValueError,OSError,TypeError) as exc:p.error(str(exc))
if __name__=='__main__':main()
