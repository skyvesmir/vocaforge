const root=document.documentElement
const params=new URLSearchParams(location.search)
const reduce=matchMedia('(forced-colors: active), (prefers-reduced-transparency: reduce), (prefers-contrast: more)')
const prefs=(window as any).__vfPrefs
function initial(){
 const arg=params.get('quality')
 if(arg==='high')return 'full'
 if(arg==='lite')return 'light'
 try{return prefs?.getItem('vf-glass-quality')||'auto'}catch{return 'auto'}
}
let mode=initial()
let fast:boolean|undefined
function accelerated(){
 if(fast===undefined){
  const ctx=document.createElement('canvas').getContext('webgl2',{failIfMajorPerformanceCaveat:true})
  const ext=ctx?.getExtension('WEBGL_debug_renderer_info')
  fast=!!ctx && (navigator.hardwareConcurrency||4)>2 && !(ext && /swiftshader|software|llvmpipe/i.test(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL)))
  ctx?.getExtension('WEBGL_lose_context')?.loseContext()
 }
 return fast
}
export function preference(){return mode}
export function applyQuality(value:string,persist=true){
 mode=value
 if(persist)try{prefs?.setItem('vf-glass-quality',value)}catch{}
 root.dataset.quality=(!reduce.matches && (mode==='full'||(mode==='auto' && accelerated())))?'high':'lite'
}
applyQuality(mode,false)
