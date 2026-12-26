import { palette } from './palette'
import { createRefractionMap } from './kit/refractionMap'
export const root = document.documentElement
export const get = <T extends HTMLElement = HTMLElement>(
  selector: string,
  parent: ParentNode = document,
) => parent.querySelector<T>(selector)!
export const token = (key: string) =>
  getComputedStyle(root)
    .getPropertyValue('--vf-' + key)
    .trim()
export const still = matchMedia('(prefers-reduced-motion:reduce)')
export const solid = matchMedia(
  '(prefers-reduced-transparency:reduce), (forced-colors:active), (prefers-contrast:more)',
)
export const wallpaper = get<HTMLCanvasElement>('#silk')

// Lit, translucent ribbons. Kept separate from the DOM so optics never sample text or form values.
export function drawScene() {
  const ctx = wallpaper.getContext('2d')!
  const { clientWidth: w, clientHeight: h } = wallpaper
  const dpr = Math.min(2, devicePixelRatio, Math.sqrt(3600000 / (w * h)))
  wallpaper.width = w * dpr
  wallpaper.height = h * dpr
  ctx.setTransform(wallpaper.width / 1440, 0, 0, wallpaper.height / 960, 0, 0)
  const dark = root.dataset.theme === 'dark'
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

// Bake the large, stationary bevels at half resolution. Width changes invalidate only that map.
export function refractCards(high: boolean) {
  const defs = document.querySelector('#lenses')!
  defs.replaceChildren()
  document.querySelectorAll<HTMLElement>('.vf-pane,.vf-dock').forEach((el, i) => {
    el.style.removeProperty('backdrop-filter')
    if (!high) return
    const { offsetWidth: w, offsetHeight: h } = el
    const map = createRefractionMap(
      'rounded',
      w / 2,
      h / 2,
      parseFloat(getComputedStyle(el).borderRadius) / 2,
      0.034,
      { width: w, height: h },
    )
    if (!map) return
    const id = 'vf-rim-' + i
    defs.insertAdjacentHTML(
      'beforeend',
      `<filter id="${id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feImage href="${map.href}" x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="map"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="${map.scale}" xChannelSelector="R" yChannelSelector="G"/>
    </filter>`,
    )
    // Safari still has no SVG backdrop displacement. It retains the blur and the interactive GPU lenses.
    if (/Chrome|Chromium|Edg\//.test(navigator.userAgent))
      el.style.backdropFilter = `blur(16px) saturate(1.18) url("#${id}")`
  })
}
