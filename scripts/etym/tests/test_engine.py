import csv,hashlib,json,sys,unittest,tempfile,subprocess
from collections import defaultdict
from pathlib import Path
E=Path(__file__).resolve().parents[1];sys.path.insert(0,str(E))
from etymlib.engine import Engine,parts,family,ROLES
from etymlib.output import encode
from lexicon import policy,prefix,roots,history
D=Path(__file__).resolve().parents[3]/'public/static/data'
def load(p):return json.loads(p.read_text(encoding='utf8'))
def word(term):return dict(term=term,id='test-'+term)
def card(cid,head,category='root',examples=()):
    return dict(id=cid,headword=head,category=category,examples=[dict(word=t) for t in examples])

class Synthetic(unittest.TestCase):
    def test_parts(self):
        self.assertEqual(parts('Afterward(s) / three-part test'),['afterward','three','part','test'])
        self.assertEqual(parts(''),[])
    def test_invalid(self):
        for ws,cs in [([word('')],[]),([word('x')]*2,[]),([],[card('a','a','wrong')]),([{}],[]),([], [card('x','x')]*2)]:
            with self.subTest(ws=ws,cs=cs),self.assertRaises(ValueError):Engine(ws,cs)
    def check(self,cs,positive,negative,terms=()):
        eng=Engine(list(map(word,terms)),cs)
        for t,expected in positive.items():
            with self.subTest(t=t):self.assertEqual([x['card'] for x in eng.analyze(word(t))[0]],expected)
        for t in negative:
            with self.subTest(t=t):self.assertFalse(eng.analyze(word(t))[0])
    def test_examples(self):
        for r in ROLES:
            self.check([card('trial','luna',r,['lunar'])],{'LUNAR':['trial']},['lunatic','l','lunar-ray'])
    def test_homonyms(self):
        a,b,c='Pref-004','Pref-005','Pref-094'
        self.check([card(i,'in-','prefix') for i in (a,b,c)],{'illogical':[a],'improbable':[a],'injection':[b],'intake':[c]},['imagery','irony','in'])
    def test_roots(self):
        a,b='Root-007','Root-061'
        self.check([card(a,'cap-'),card(b,'cap-²')],{'captivity':[a],'capitalism':[b],'receptive':[a]},['cape','caprice'])
    def test_join(self):
        self.check([card('Pref-002','re-','prefix'),card('Root-007','ceiv-')],{'receiver':['Pref-002','Root-007']},['recast','recap'])
    def test_no_substring(self):
        for cid,yes,no in [('Root-004','revision','subdivision'),('Root-091','domestic','indomitable'),('Root-101','bounty','boundary'),('Root-100','pacific','peasant'),('Add-1086','restrictive','string')]:
            self.check([card(cid,'sample')],{yes:[cid]},[no])
    def test_false_boundaries(self):
        self.check([card('Suf-013','-ive','suffix')],{'selective':['Suf-013']},['forgive'],['select','forge'])
        self.check([card('Root-141','migr-')],{'migration':['Root-141']},['migraine'])
    def test_weak_tag(self):
        e=Engine([],[card('Pref-002','re-','prefix')]);self.assertFalse(e.analyze(dict(term='republic',etym='re-'))[0])
    def test_suffix(self):
        self.check([card('Suf-002','-able','suffix'),card('Suf-004','-or','suffix')],{'washable':['Suf-002'],'usable':['Suf-002']},['honor','table','unfathomable'],['wash','use','hon'])
    def test_deriv(self):
        eng=Engine([],[card('Suf-002','-able','suffix'),card('Suf-030','-ship','suffix'),card('Suf-005','-ness','suffix'),card('Suf-011','-ical','suffix')])
        for t,pos,n in [('charitable','形容詞',1),('unstable','形容詞',0),('leadership','名詞',1),('flagship','名詞',0),('harness','名詞',0),('cervical','形容詞',0),('biological','形容詞',1)]:
            self.assertEqual(len(eng.analyze(dict(term=t,pos=pos))[0]),n)
    def test_agent(self):
        vs=[dict(word(t),pos='動詞') for t in ('teach','form','mine')]
        eng=Engine(vs,[card('Suf-004','-er / -or','suffix')])
        for t,pos,meaning,n in [('teacher','名詞','人を教える者',1),('minor','名詞','年少の人',0),('former','形容詞、名詞','前の者',0),('honor','名詞','尊敬',0)]:
            self.assertEqual(len(eng.analyze(dict(term=t,pos=pos,meaning=meaning))[0]),n)
    def test_base(self):
        self.check([card('Pref-003','un-','prefix')],{'unpainted':['Pref-003']},['unplinted','until'],['painted'])
    def test_ambiguous(self):
        cs=[card(str(i),'stem-','root',['stems']) for i in range(2)]
        self.assertEqual(len(Engine([],cs).analyze(word('stems'))[1]),2)
    def test_explain(self):
        e=Engine([],[card('Pref-005','im-','prefix')]);d=e.explain(word('imagery'))
        self.assertIn('Pref-005',d['rejected']);self.assertEqual(d['accepted'],[])
    def test_multiple_holds(self):
        from unittest.mock import patch
        rows=[('X','review',.4,'new','first'),('X','review',.4,'old','second')]
        with patch.object(policy,'HOLDS',rows):
            self.check([card('X','sample',examples=['newer','older','fresh'])],{'fresh':['X']},['newer','older'])
    def test_review(self):
        self.check([card('Root-091','dom-',examples=['indomitable'])],{'domain':['Root-091']},['indomitable'])

@unittest.skipUnless(D.exists(),'requires VocaForge data')
class Integration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.words=load(D/'words_full.json');cls.cards=load(D/'etymology.json');cls.e=Engine(cls.words,cls.cards)
        cls.links,cls.detail,cls.review=cls.e.run()
    def test_tables(self):
        for row in prefix.ROWS+roots.ROWS+policy.HOLDS+policy.SUFFIX+policy.DERIV+prefix.JOIN:
            self.assertIn(row[0],self.e.cards);self.assertTrue(row[-1].strip());self.assertTrue(0<row[2]<=1)
    def test_references(self):
        for row in prefix.JOIN:self.assertIn(row[4],self.e.cards)
        for cid,note in history.NOTES.items():
            self.assertIn(cid,self.e.cards);self.assertTrue(note.strip())
        for group in policy.GROUPS:self.assertTrue(set(group.split())<=self.e.cards.keys())
    def test_path_collision(self):
        with tempfile.TemporaryDirectory() as td:
            f=Path(td)/'words.json';f.write_text('[]',encoding='utf8')
            run=subprocess.run([sys.executable,str(E/'build_etym_links.py'),'--words',str(f),'--etym',str(D/'etymology.json'),'--out',str(f),'--write'],capture_output=True)
            self.assertNotEqual(run.returncode,0);self.assertEqual(f.read_bytes(),b'[]')
    def test_all(self):
        self.assertEqual(list(self.links),[w['id'] for w in self.words if w['id'] in self.links]);self.assertTrue(2000<len(self.links)<5500)
        for k,v in self.links.items():
            self.assertTrue(0<len(v)<=4);self.assertEqual(len(v),len({family(self.e.cards[c]) for c in v}))
            self.assertFalse({'Pref-003','Pref-053'}<=set(v));ds=self.detail[k];self.assertEqual(v,[x['card'] for x in ds])
            rank=[ROLES.index(x['role']) for x in ds];self.assertEqual(rank,sorted(rank));self.assertTrue(all(x['rule'] and x['evidence'] for x in ds))
    def test_determinism(self):
        digest=lambda x:hashlib.sha256(encode(x).encode()).hexdigest()
        self.assertEqual(digest((self.links,self.detail,self.review)),digest(Engine(self.words,self.cards[::-1]).run()))
    def test_cli(self):
        with tempfile.TemporaryDirectory() as td:
            p=Path(td)/'links.json';cmd=[sys.executable,str(E/'build_etym_links.py'),'--words',str(D/'words_full.json'),'--etym',str(D/'etymology.json'),'--out',str(p),'--review',str(p.parent/'review.csv'),'--detail',str(p.parent/'detail.json')]
            subprocess.check_output(cmd);self.assertFalse(list(p.parent.iterdir()))
            subprocess.check_output(cmd+['--write']);self.assertEqual(p.read_bytes(),encode(self.links).encode())
            hashes=lambda:{f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in p.parent.iterdir()}
            first=hashes();self.assertEqual(len(first),4)
            subprocess.check_output(cmd+['--write']);self.assertEqual(first,hashes())
            self.assertEqual(load(p.parent/'detail.json'),self.detail)
            with (p.parent/'review.csv').open(encoding='utf8') as f:rows=list(csv.DictReader(f))
            self.assertLessEqual(len(rows),400);self.assertTrue(all(len(r['meaning_head'])<=30 and r['why'] for r in rows))
    @unittest.skipUnless(Path('d1/known_cases.json').exists(),'requires design cases')
    def test_design(self):
        seen=defaultdict(int);fails=[];n=0
        for c in sorted(load(Path('d1/known_cases.json'))['cases'],key=lambda c:(c['group'],c['id'])):
            seen[c['group']]+=1
            if not seen[c['group']]%2:continue
            n+=1;got=set(self.links.get(c['word_id'],()))
            if set(c['must'])-got or set(c['must_not'])&got or any(not got.intersection(g) for g in c.get('must_any',[])):fails.append(c['id'])
        print('design',n-len(fails),'/',n);exceptions={}
        self.assertEqual(n,62);self.assertEqual(sorted(fails),sorted(exceptions))
