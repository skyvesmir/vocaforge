import {useRef,useLayoutEffect} from 'react'
import {palette} from '../prototype/src/palette'

export function Wallpaper(){
 const ref=useRef<HTMLCanvasElement>(null)
 useLayoutEffect(()=>{
  const canvas=ref.current!
  const draw=()=>drawScene(canvas)
  const theme=new MutationObserver(draw)
  const size=new ResizeObserver(draw)
  theme.observe(document.documentElement,{attributes:true,attributeFilter:['class']})
  size.observe(canvas)
  draw()
  return ()=>{theme.disconnect();size.disconnect()}
 },[])
 return <canvas aria-hidden="true" className="vf-wall" ref={ref}/>
}

// Lit, translucent ribbons. Kept separate from the DOM so optics never sample text or form values.
function drawScene(wallpaper:HTMLCanvasElement) {
  const ctx = wallpaper.getContext('2d')!
  const { clientWidth: w, clientHeight: h } = wallpaper
  const dpr = Math.min(2, devicePixelRatio, Math.sqrt(3600000 / (w * h)))
  wallpaper.width = w * dpr
  wallpaper.height = h * dpr
  ctx.setTransform(wallpaper.width / 1440, 0, 0, wallpaper.height / 960, 0, 0)
  const dark = document.documentElement.classList.contains('dark')
  const c = dark ? palette.dark : palette.light
  function ramp(colors: string[], x = 1440, y = 0) {
    const g = ctx.createLinearGradient(0, 0, x, y)
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
    return g
  }
  ctx.fillStyle = ramp(c.sky, 1410, 290)
  ctx.fillRect(0, 0, 1440, 960)
  const path = (a: number, b: number, d: number) =>
    new Path2D(`M-240 ${a} C170 ${a - 155} 210 ${b} 640 ${b} C1080 ${b} 1030 ${d + 140} 1670 ${d}`)
  function ribbon(line: Path2D, colors: string[], alpha: number, shine: number, below = false) {
    const film = new Path2D(line)
    film.lineTo(1670, below ? -50 : 1200)
    film.lineTo(-240, below ? -50 : 1200)
    film.closePath()
    ctx.globalAlpha = alpha
    ctx.fillStyle = ramp(colors)
    ctx.fill(film)
    ctx.globalAlpha = shine
    ctx.strokeStyle = c.sheen
    ctx.lineWidth = 2
    ctx.stroke(line)
  }
  ribbon(path(300, 723, 10), c.far, 0.48, 0.55)
  ribbon(path(350, 819, -35), c.near, 0.34, 0.7)
  ribbon(path(368, 850, 132), c.near, 0.48, 0.6)
  ribbon(path(648, 916, 440), [c.base, c.sheen, c.base], dark ? 0.16 : 0.42, 0.45)
  ribbon(path(714, 925, 395), [c.base, c.base], dark ? 0.62 : 0.65, 0.9)
  ribbon(path(786, 955, 580), [c.base, c.base], 0.6, 0.35)
  ribbon(path(548, 1130, 230), c.far, 0.28, 0.6, true)
  for (let i = 0; i < 54; i++) {
    const t = i / 53
    ctx.strokeStyle = c.sheen
    ctx.lineWidth = i % 17 === 0 ? 2 : 0.65
    ctx.globalAlpha = (0.07 + 0.4 * (1 - t) ** 3) * (dark ? 0.65 : 1)
    ctx.stroke(path(428 + t * 220, 829 + t * 71, 166 + t * 390))
  }
  const sheen = ctx.createRadialGradient(465, 218, 5, 465, 218, 673)
  sheen.addColorStop(0, c.sheen)
  sheen.addColorStop(1, c.sheen + '00')
  ctx.globalAlpha = dark ? 0.07 : 0.47
  ctx.fillStyle = sheen
  ctx.fillRect(0, 0, 1440, 960)
}

