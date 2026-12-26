import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import {GlassStyles,GlassButton,GlassCard} from './kit'
import {Switch} from './kit/controls/Switch'
import {RangeSlider} from './kit/controls/RangeSlider'
import {GlassSelect} from './kit/glass-select'
import {applyQuality} from './quality'
const startLite=location.search==='?lite';applyQuality(startLite?'light':'full',false)
function Gate(){
 const [on,change]=useState(false),[deck,set]=useState('words'),[n,amount]=useState(30),[lite,toggle]=useState(startLite),[count,add]=useState(0)
 return <><GlassStyles/><div className="vf-wall"/><main className="vf-probe" key={String(lite)}>
 <GlassCard surface="hybrid" className="p-6 grid gap-6">
 <h1>VocaForge · 学習設定</h1>
 <div className="flex justify-center gap-[2px]"><GlassButton id="left" onClick={()=>add(x=>x+1)}>英単語</GlassButton><GlassButton id="right">英熟語</GlassButton></div>
 <Switch label="混合出題" checked={on} onChange={change}/>
 <RangeSlider label="1日の新規カード" value={n} onChange={amount} min={5} max={80} step={5}/>
 <GlassSelect label="学習デッキ" value={deck} onValueChange={v=>v&&set(v)} options={[{value:'words',label:'英単語'},{value:'phrases',label:'英熟語'},{value:'roots',label:'語源'}]}/>
 <GlassButton id="quality" onClick={()=>{applyQuality(lite?'full':'light',false);toggle(!lite)}}>{lite?'高精細':'軽量'}</GlassButton>
 <output>{[on,deck,n,count].join('/')}</output></GlassCard></main></>
}
createRoot(document.getElementById('app')!).render(<Gate/>)
