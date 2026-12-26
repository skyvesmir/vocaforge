import {createElement,Fragment,useState,useRef,useLayoutEffect,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {House,Layers,List,ChartNoAxesColumn,Settings,Search,Sun,Moon} from 'lucide-react'
import {GlassStyles,GlassButton,GlassActionButton,GlassButtonGroup,GlassButtonGroupItem,GlassTabs} from './kit'
import {GlassTabBar} from './kit/glass-tab-bar'
import {GlassInput} from './kit/glass-input'
import {GlassAccordion,GlassAccordionItem,GlassAccordionTrigger,GlassAccordionContent} from './kit/glass-accordion'
import {Panel} from './surfaces'
import {Field} from './fields'
import {installDialogs} from './dialogs'
import './quality'
import {Wallpaper} from './wallpaper'

const app=window as any
const container=document.getElementById('app')!
const root=createRoot(container)
const slots=new WeakMap<Element,(node:ReactNode)=>void>()
let sequence=0
function Outlet({initial,tag,attrs}:{initial:ReactNode,tag:string,attrs:any}){
 const ref=useRef<Element>(null)
 const [content,set]=useState(initial)
 useLayoutEffect(()=>{
  const el=ref.current!
  slots.set(el,set)
  return ()=>{slots.delete(el)}
 },[])
 return createElement(tag,{...attrs,ref},content)
}

const destinations=[
 ['home','ホーム',House],['decks','学習',Layers],['browse','一覧',List],['stats','統計',ChartNoAxesColumn],['settings','設定',Settings]
] as const
function Navigation({active}:{active:string}){
 const items=destinations.map(([value,label,Icon])=>({value,label,icon:<span className="vf-nav-icon" data-nav={value}><Icon/></span>}))
 return <nav className="vf-nav" aria-label="メインナビゲーション" onClickCapture={e=>{
  if((e.target as Element).closest('[role="tab"][aria-selected=true]')){
   if(app.VF.STATE.route!==active)app.VF.go(active,active==='browse'?{deck:app.__browseFilter.deck}:{})
   else window.scrollTo(0,0)
  }
 }}>
  <GlassTabBar<string> aria-label="画面" items={items} value={active} onValueChange={id=>{
   if(id===active)return
   const keys=document.activeElement?.matches(':focus-visible')
   app.VF.go(id,['decks','browse'].includes(id)?{deck:'words'}:{})
   if(keys)document.querySelector<HTMLElement>('.vf-nav [aria-selected=true]')?.focus({preventScroll:true})
  }}/>
 </nav>
}

function Decks({source}:{source:HTMLElement}){
 const tabs=[...source.querySelectorAll('button')]
 const kind=tabs[0].hasAttribute('data-fc-tab')?'flash':tabs[0].hasAttribute('data-browse-tab')?'browse':'decks'
 const options=tabs.map(tab=>({value:(tab.dataset.fcTab||tab.dataset.browseTab||tab.dataset.deck)!,label:tab.textContent}))
 const value=options[tabs.findIndex(t=>t.ariaPressed==='true')]?.value||options[0].value
 return <GlassTabs className={source.className+' vf-segments'} aria-label="デッキ" options={options} value={value}
 onValueChange={deck=>{
  const keyboard=document.activeElement?.matches(':focus-visible')
  if(kind==='flash')app.__openFlash(deck)
  else{
   if(kind==='browse')app.__browseFilter.q=''
   app.VF.go(kind,{deck})
  }
  if(keyboard)document.querySelector<HTMLElement>('.vf-segments :is([aria-checked=true],[aria-pressed=true],[data-checked])')?.focus({preventScroll:true})
 }}/>
}

const camel=(key:string)=>key.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())
const aliases:Record<string,string>={class:'className',for:'htmlFor',tabindex:'tabIndex',readonly:'readOnly',autocomplete:'autoComplete',autocapitalize:'autoCapitalize',autocorrect:'autoCorrect',inputmode:'inputMode',maxlength:'maxLength',spellcheck:'spellCheck',colspan:'colSpan',referrerpolicy:'referrerPolicy',allowfullscreen:'allowFullScreen',srcset:'srcSet'}
function props(el:HTMLElement){
 const res:any={}
 for(const {name,value} of el.attributes){
  if(name.startsWith('on'))continue
  if(name==='style'){
   res.style={}
   for(const key of el.style)res.style[key.startsWith('--')?key:camel(key)]=el.style.getPropertyValue(key)
  }else if(['disabled','hidden','readonly','autofocus','required','allowfullscreen','open'].includes(name)){
   res[aliases[name]||name]=true
  }else res[aliases[name]||name]=value
 }
 res.className=(res.className||'').split(/\s+/).map((c:string)=>{
  if(/^(hover:|active:)?(bg-slate-9|backdrop-blur|active:scale-|hover:bg-|hover:text-|transition)/.test(c))return ''
  if(/^text-\[(9|10|11)px\]$/.test(c))return 'text-xs'
  if(c==='bg-brand')return 'vf-btn-primary'
  if(c.startsWith('text-slate-'))return /[45]00/.test(c)?'vf-dim':'vf-ink'
  if(c.startsWith('border-slate-')||c.startsWith('divide-slate-'))return 'vf-rule'
  if(c.startsWith('bg-slate-'))return 'vf-wash'
  if(/text-(sky|cyan|blue)-/.test(c))return 'vf-blue'
  if(/text-(emerald|green)-/.test(c))return 'vf-good'
  if(/text-(red|rose)-/.test(c))return 'vf-bad'
  if(/text-(amber|orange|yellow)-/.test(c))return 'vf-ember'
  return c
 }).filter(Boolean).join(' ')
 return res
}
function Disclosure({source}:{source:HTMLElement}){
 const sec=source.dataset.sec
 const title=source.querySelector('summary')!
 return <GlassAccordion className="vf-disclosure" variant="tiles" defaultValue={source.hasAttribute('open')?['body']:[]}
   onValueChange={list=>{if(sec)app.__setSettingsOpen(sec,list.includes('body'))}}>
  <GlassAccordionItem value="body" data-sec={sec}>
   <GlassAccordionTrigger>{children(title)}</GlassAccordionTrigger>
   <GlassAccordionContent keepMounted>{children(source,title)}</GlassAccordionContent>
  </GlassAccordionItem>
 </GlassAccordion>
}

// Screen modules still produce the escaped content and stable business keys.
// Parse in an inert template BEFORE committing anything to the document.
// No observer, DOM replacement pass, or secondary renderer living under a button.
function children(parent:Node,except?:Node):ReactNode{
 return Array.from(parent.childNodes,(node,i)=>node===except?null:
  node.nodeType===Node.TEXT_NODE?node.textContent:
  node instanceof HTMLElement||node instanceof SVGElement?<Fragment key={node.matches('#browse-results,.vf-karo,.relative:has(> #browse-q)')?i+':'+app.__browseFilter?.deck:i}>{component(node as HTMLElement)}</Fragment>:null)
}
function component(el:HTMLElement):ReactNode{
 const tag=el.localName
 const attrs=props(el)
 const cls=attrs.className
 if(tag==='nav')return null
 if(tag==='details')return <Disclosure source={el}/>
 if(el.matches('.vf-tab-row,.vb-rail-3'))return <Decks source={el}/>
 if(el.matches('label[for="vf-glass-quality"],label[for="runes-variant"],.fa-search:has(+ #browse-q),.set-sec-chev'))return null
 if(el instanceof HTMLLabelElement){
  const box=el.querySelector<HTMLInputElement>('input[type=checkbox]')
  if(box){
   const main=el.querySelector('span span:first-child,span.text-sm')
   const label=main?.textContent||el.textContent?.trim()||'選択'
   const description=main?.nextElementSibling?.textContent||undefined
   return <div className={cls}><Field label={label} description={description} source={box}/></div>
  }
 }
 if(el instanceof HTMLSelectElement)return <Field source={el} label={el.id==='vf-glass-quality'?'ガラス効果':'魔女文字の種類'}/>
 if(el instanceof HTMLInputElement){
  if(el.type==='range'||el.type==='checkbox')return <Field source={el} label={el.ariaLabel||'選択'}/>
  if(el.type==='file')return <input {...attrs}/>
  const {className,value,...rest}=attrs
  return <GlassInput {...rest} className="vf-field w-full!" inputClassName={className} defaultValue={value}
    clearable={false} size="lg" start={el.id==='browse-q'?<Search aria-hidden size={18}/>:undefined}/>
 }
 if(el.matches('#browse-results,#feedback,.kb-body,#kb-preview,[data-settings-guide],#sync-status'))
  return <Outlet initial={children(el)} attrs={attrs} tag={tag}/>
 if(el.matches('div:has(> button[data-kb-align])')){
  return <GlassButtonGroup aria-label="キーボードの配置" className="w-full">{Array.from(el.querySelectorAll('button'),(b,i)=>
   <GlassButtonGroupItem key={i} {...props(b)} aria-pressed={b.classList.contains('vf-badge-ember')} className="flex-1">{b.textContent}</GlassButtonGroupItem>)}</GlassButtonGroup>
 }
 if(tag==='button'){
  const primary=el.matches('.vf-cta,.vf-btn-primary,.kb-primary,.bg-brand')
  if(el.matches('[data-go=feedback]'))return <GlassActionButton size="lg" className="vf-feedback w-full mt-3" onAction={()=>undefined} sweep={{change:()=>{if(app.VF.STATE.route==='home')app.VF.go('feedback')}}}>開発者へメッセージ</GlassActionButton>
  return <GlassButton {...attrs} className={'vf-button '+cls} material={primary?'tinted':'clear'}>
   <span data-vf-label="" className="contents">{children(el)}</span>
  </GlassButton>
 }
 if(tag==='a')return <GlassButton asChild className="vf-button" material={el.matches('.vf-btn-primary')?'tinted':'clear'}><a {...attrs}>{children(el)}</a></GlassButton>
 if(tag==='img'){
  if(el.matches('.vf-brand-logo')){delete attrs.hidden;attrs.alt='VocaForge'}
  return <img {...attrs}/>
 }
 if(el.matches('img.vf-brand-logo + span'))return null
 if(tag==='svg')return <svg {...attrs} dangerouslySetInnerHTML={{__html:el.innerHTML}}/>
 if(['br','hr','wbr','source','col'].includes(tag))return createElement(tag,attrs)
 if(el.matches('div:has(> .fa-fire.vf-ember)')&&el.closest('header')){
   return <div className="vf-actions"><GlassCardSummary attrs={attrs}>{children(el)}</GlassCardSummary>
    <GlassButton className="vf-theme" aria-label="明暗を切り替える" onClick={()=>{
      app.__applyTheme(document.documentElement.classList.contains('dark')?'light':'dark')
      app.__VFApp.render(true)
    }}>{document.documentElement.classList.contains('dark')?<Sun/>:<Moon/>}</GlassButton></div>
 }
 if(el.matches('.vt-today,.vf-sess-stage,.vs-stat-summary,.vs-chart-panel,.vf-karo-bubble,#fc-card,section[aria-label="デッキ"],.bg-slate-900:not(.vb-assembly,header,.fixed,.sticky)')&&!el.matches('section[aria-label="デッキ"] > div,#browse-results > div,.vs-weak-grid > section,.vs-weak-lists')){
   if(tag==='section')attrs.role='region'
   return <Panel attrs={attrs} responsive={el.matches('.vt-today,.vf-sess-stage,#fc-card,section,.vs-chart-panel')}>{children(el)}</Panel>
 }
 return createElement(tag,attrs,children(el))
}
function GlassCardSummary({children,attrs}:{children:ReactNode,attrs:any}){
 return <Panel responsive={false} attrs={attrs}>{children}</Panel>
}
function parse(html:string){
 const template=document.createElement('template')
 template.innerHTML=html
 return children(template.content)
}
let stopped=false
// The application is inert after a fatal storage error. Keep its dialog
// host alive so an interrupted restore can still report the rollback.
function stop(message:string){
 if(stopped)return
 stopped=true
 flushSync(()=>root.unmount())
 container.remove()
 const main=document.body.appendChild(document.createElement('main'))
 main.className='mx-auto max-w-lg p-8 leading-relaxed'
 main.setAttribute('role','alert')
 const fatal=createRoot(main)
 flushSync(()=>fatal.render(<><GlassStyles/><Wallpaper/><Panel responsive={false} attrs={{className:'p-6'}}>
  <p>{message}</p>
  <GlassButton className="w-full mt-5" onClick={()=>location.reload()}>再読み込み</GlassButton>
 </Panel></>))
}
function render(host:HTMLElement,html:string){
 if(stopped)return
 const template=document.createElement('template')
 template.innerHTML=html
 const screen=template.content
 // Keep the lens mounted while the user changes a deck. The search form,
 // results and hint have their own per-deck DOM state and reset together.
 const deck=host===container&&screen.querySelector('.vf-tab-row,.vb-rail-3')
 const key=deck?app.VF.STATE.route:++sequence
 const view=<Fragment key={key}>{children(screen)}</Fragment>
 if(host===container){
  const active=screen.querySelector<HTMLElement>('nav')?.dataset.current
  flushSync(()=>root.render(<><GlassStyles/><Wallpaper/>{view}
   {active&&<Navigation key={document.documentElement.dataset.quality} active={active}/>}</>))
  return
 }
 const update=slots.get(host)
 if(!update)throw Error('Unregistered UI region: '+host.id)
 flushSync(()=>update(view))
}
app.VFUI={render,stop}
installDialogs(parse)
