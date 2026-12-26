import { getGlassEngine, type GlassLens, type GlassView, type Rgb } from './kit/engine'
import { root, wallpaper, solid, token, refractCards } from './scene'

export type Quality = 'auto' | 'high' | 'lite'
export type Body = {
  cx: number
  cy: number
  w: number
  h: number
  radius?: number
  corners?: GlassLens['corners']
  blob?: GlassLens['blob']
  tint: string
  frost: number
  bend?: number
  lift?: number
  glow?: GlassLens['glow']
  track?: { x: number; y: number; w: number; h: number; fraction: number }
}
type Surface = { host: HTMLElement; view: GlassView; update: () => void }
const surfaces = new Set<Surface>()
let engine: ReturnType<typeof getGlassEngine> = null
export let requested: Quality = 'auto'
let failed = false
let gpu: boolean | undefined
function accelerated() {
  if (gpu !== undefined) return gpu
  const probe = document
    .createElement('canvas')
    .getContext('webgl2', { failIfMajorPerformanceCaveat: true })
  const ext = probe?.getExtension('WEBGL_debug_renderer_info')
  const software =
    ext && /swiftshader|llvmpipe|software/i.test(probe!.getParameter(ext.UNMASKED_RENDERER_WEBGL))
  gpu = !!probe && !software && (navigator.hardwareConcurrency || 4) > 2
  probe?.getExtension('WEBGL_lose_context')?.loseContext()
  return gpu
}

let missed = 0
let constrained = false
// Only adapt under sustained load during active input. Explicit High stays available.
export function observeFrame(ms: number) {
  if (!engine || requested !== 'auto' || document.hidden) {
    missed = 0
    return
  }
  missed = ms > 52 ? missed + 1 : 0
  if (missed >= 8) {
    constrained = true
    configure('auto')
  }
}
export function configure(q: Quality) {
  requested = q
  const high =
    !solid.matches && !failed && (q === 'high' || (q === 'auto' && !constrained && accelerated()))
  const next = high ? getGlassEngine() : null
  if (engine !== next) {
    for (const { host, view } of surfaces) {
      engine?.remove(view)
      delete host.dataset.optical
      view.canvas.hidden = true
      view.dirty = true
      next?.add(view)
    }
    engine = next
  }
  root.dataset.quality = engine ? 'high' : 'lite'
  refresh()
}
export function refresh() {
  refractCards(!!engine)
  surfaces.forEach((s) => s.update())
}
solid.addEventListener('change', () => configure(requested))

function rgb(name: string): Rgb {
  const [r, g, b] = engine!.resolveColor(token(name))
  return [r, g, b]
}

// Backdrop and the moving rail are painted in lens coordinates. No DOM capture or user data.
function geometry(surface: Surface, b: Body, pad: number): GlassLens {
  const { host } = surface
  const rect = host.getBoundingClientRect()
  const width = host.offsetWidth + pad * 2,
    height = host.offsetHeight + pad * 2
  const paint = (ctx: CanvasRenderingContext2D) => {
    ctx.drawImage(wallpaper, pad - rect.left, pad - rect.top, root.clientWidth, root.clientHeight)
    if (!b.track) return
    const t = b.track
    const bar = (w: number, color: string) => {
      if (!w) return
      ctx.fillStyle = token(color)
      ctx.beginPath()
      ctx.roundRect(pad + t.x, pad + t.y, w, t.h, t.h / 2)
      ctx.fill()
    }
    bar(t.w, 'groove')
    bar(t.w * t.fraction, 'track')
  }
  const lift = b.lift ?? 0
  return {
    left: -pad,
    top: -pad,
    width,
    height,
    cx: b.cx + pad,
    cy: b.cy + pad,
    hx: b.w / 2,
    hy: b.h / 2,
    radius: b.radius ?? Math.min(b.h, b.w) / 2,
    corners: b.corners,
    blob: b.blob,
    bodyX: 0,
    unit: b.h / 120,
    bevel: 52,
    strength: 1,
    edgeClear: 0.19,
    shadow: 0.19,
    shadowOffset: 11,
    shadowSoftness: 23,
    color: rgb(b.tint),
    surface: rgb('base'),
    border: rgb('pearl'),
    borderAlpha: 0.52,
    borderWidth: 0.95,
    cursorLight: true,
    pointerLight: !b.glow,
    glow: b.glow,
    screenX: rect.left + b.cx,
    screenY: rect.top + b.cy,
    tune: { rim: 1.25, reflection: 1.1, caustic: 1.25, saturation: 1.15 },
    refraction: {
      paint,
      front: false,
      refract: b.bend ?? 38,
      magnify: lift * 0.16,
      dispersion: 0.15,
      blurCenter: 0.25,
      blurEdge: 1.6,
      frost: b.frost,
    },
    reflection: { paint, height: b.h },
  }
}

export function optical(host: HTMLElement, body: () => Body | null, pad = 18) {
  const canvas = document.createElement('canvas')
  canvas.className = 'vf-optic'
  canvas.ariaHidden = 'true'
  canvas.hidden = true
  host.prepend(canvas)
  const surface: Surface = {
    host,
    view: {
      ctx: canvas.getContext('2d')!,
      canvas,
      dirty: true,
      visible: true,
      parts: host.id === 'pour' ? ['blob'] : [],
      step: () => false,
      lens: () => {
        const b = body()
        return b ? geometry(surface, b, pad) : null
      },
      drawn: () => {
        if (engine && view.visible) {
          host.dataset.optical = ''
          canvas.hidden = false
        }
      },
      lost: () => {
        failed = true
        queueMicrotask(() => configure(requested))
      },
    },
    update() {
      view.visible = !!body() && host.isConnected
      if (!view.visible) {
        canvas.hidden = true
        delete host.dataset.optical
      }
      view.dirty = true
      if (view.visible) engine?.wake()
    },
  }
  const { view } = surface
  surfaces.add(surface)
  surface.update()
  engine?.add(view)
  return {
    update: surface.update,
    dispose() {
      surfaces.delete(surface)
      engine?.remove(view)
      canvas.remove()
      delete host.dataset.optical
    },
  }
}
