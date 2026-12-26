import {useEffect,useRef,type ReactNode} from 'react'
import {GlassCard} from './kit/glass-card'
import {getGlassEngine,stepSpring} from './kit/engine'
import {lightGlass,stretchGlass} from './kit/glass-layer'

// GlassCard has no button swell. The owner of a large panel can request a
// small pull with the kit's own stretch and light hooks. Layout boxes stay put.
export function Panel({children, attrs, responsive}:{children:ReactNode, attrs:any, responsive:boolean}) {
 const anchor=useRef<HTMLSpanElement>(null)
 useEffect(()=>{
  const host=anchor.current?.parentElement
  if(!responsive || !host || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const engine=getGlassEngine()
  if(!engine)return
  stretchGlass(host,1,1,.012)
  const state={x:0,v:0}
  let release:(()=>void)|undefined
  let pointer:number|undefined
  function wake(){
   if(release)return
   release=engine!.drive(dt=>{
    const moving=stepSpring(state,pointer===undefined?0:1,{omega:23,zeta:.67},dt)
    const sx=1+state.x*.006,sy=1-state.x*.005
    host!.style.scale=moving||pointer!==undefined?sx+' '+sy:''
    stretchGlass(host!,sx,sy,.012)
    if(!moving)release=undefined
    return moving
   })
  }
  const down=(e:PointerEvent)=>{
   if(!e.isPrimary||e.button!==0||!host.hasAttribute('data-glass-ready'))return
   pointer=e.pointerId
   lightGlass(host)
   wake()
  }
  const up=(e:PointerEvent|Event)=>{
   if(pointer===undefined||('pointerId' in e&&pointer!==e.pointerId))return
   pointer=undefined;wake()
  }
  host.addEventListener('pointerdown',down)
  window.addEventListener('pointerup',up,true)
  window.addEventListener('pointercancel',up,true)
  window.addEventListener('blur',up)
  return ()=>{release?.();host.removeEventListener('pointerdown',down);window.removeEventListener('pointerup',up,true);window.removeEventListener('pointercancel',up,true);window.removeEventListener('blur',up)}
 },[responsive])
 return <GlassCard surface="hybrid" tint={document.documentElement.classList.contains("dark")?.60:.49} {...attrs} className={'vf-panel '+attrs.className}>{children}{responsive&&<span ref={anchor} hidden/>}</GlassCard>
}
