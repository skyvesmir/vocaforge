import {useState,useRef,useLayoutEffect} from 'react'
import {Switch} from './kit/controls/Switch'
import {Checkbox} from './kit/controls/Checkbox'
import {RangeSlider} from './kit/controls/RangeSlider'
import {GlassSelect} from './kit/glass-select'
import {applyQuality,preference} from './quality'

const app=window as any
// Only the invisible model control is bound to the original settings handler.
// Re-read the accepted value: e.g. the final quiz format cannot be unchecked.
export function Field({source,label,description}:{source:HTMLInputElement|HTMLSelectElement,label:string,description?:string}){
 const ref=useRef<HTMLInputElement>(null)
 const quality=source.id==='vf-glass-quality'
 const toggle=source instanceof HTMLInputElement&&source.type==='checkbox'
 const [checked,setChecked]=useState(source instanceof HTMLInputElement&&source.checked)
 const [value,setValue]=useState(quality?preference():source.value)
 const [version,reset]=useState(0)
 const data=Object.fromEntries([...source.attributes].filter(a=>a.name.startsWith('data-')).map(a=>[a.name,a.value]))
 const id=source.id||undefined
 const update=(next:string|null)=>{
  if(next===null||!ref.current)return
  const field=ref.current
  field.value=next
  if(quality){
   applyQuality(next)
   // Settings only. Keep any local keyboard test text and scroll position.
   const text=document.querySelector<HTMLInputElement>('#kb-preview .kb-display')?.value
   const top=window.scrollY
   requestAnimationFrame(()=>{
    if(!field.isConnected || app.VF.STATE.route!=='settings')return
    app.__VFApp.render(true)
    const preview=document.querySelector<HTMLInputElement>('#kb-preview .kb-display')
    if(preview&&text!=null)preview.value=text
    document.querySelector<HTMLElement>('.vf-quality [role=combobox]')?.focus({preventScroll:true})
    window.scrollTo(0,top)
   })
  }else field.dispatchEvent(new Event(toggle||source instanceof HTMLSelectElement?'change':'input',{bubbles:true}))
  setValue(field.value)
 }
 const [disabled,setDisabled]=useState(source.disabled)
 useLayoutEffect(()=>{
  const field=ref.current!
  // GlassSelect v4 has no triggerProps. Connect the existing help text
  // in this React lifecycle, leaving the kit's label and events intact.
  const help=source.getAttribute('aria-describedby')
  if(help)field.parentElement?.querySelector('[role="combobox"]')?.setAttribute('aria-describedby',help)
  const settle=()=>{setChecked(field.checked);setDisabled(field.disabled)}
  field.addEventListener('vf-settled',settle)
  return ()=>field.removeEventListener('vf-settled',settle)
 },[])
 const flip=(next:boolean)=>{
  if(!ref.current)return
  ref.current.checked=next
  ref.current.dispatchEvent(new Event('change',{bubbles:true}))
  if(ref.current){
   setDisabled(ref.current.disabled)
   setChecked(ref.current.checked)
   if(ref.current.checked!==next)reset(v=>v+1)
  }
 }
 const Control=id==='offline-device'?Checkbox:Switch
 const range=source instanceof HTMLInputElement&&source.type==='range'
 return <div className={'vf-control '+(range?'vf-range':'')} data-field={id||source.dataset.set||source.dataset.kb}>
  <input {...data} hidden tabIndex={-1} aria-hidden="true" id={id} ref={ref}
   type={range?'range':toggle?'checkbox':'hidden'} defaultValue={source.getAttribute('value')??value}
   defaultChecked={toggle?checked:undefined} min={source.getAttribute('min')??undefined}
   max={source.getAttribute('max')??undefined} step={source.getAttribute('step')??undefined}/>
  {toggle?<Control key={version} {...(Control===Switch?{labelSide:'left' as const}:{})} label={label} description={description} checked={checked} onChange={flip} disabled={disabled}/>:
   source instanceof HTMLSelectElement?<GlassSelect className="w-full!" label={label} value={value} onValueChange={update}
    options={[...source.options].map(o=>({value:o.value,label:o.text,disabled:o.disabled}))}/>:
   <RangeSlider label={label} value={Number(value)} min={Number(source.min)} max={Number(source.max)} step={Number(source.step||1)}
    showValue={false} onChange={n=>update(String(n))}/>}
 </div>
}
