import { clamp, rubberBand, stepSpring, type Spring } from './kit/engine'
import { still } from './scene'
import { observeFrame, optical, type Body } from './optics'

const active = new Set<(dt: number) => boolean>()
let raf = 0,
  last = 0
function tick(now: number) {
  observeFrame(now - last)
  const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000))
  last = now
  for (const step of active) if (!step(dt)) active.delete(step)
  raf = active.size ? requestAnimationFrame(tick) : 0
}
export function drive(step: (dt: number) => boolean) {
  active.add(step)
  if (!raf) {
    last = performance.now()
    raf = requestAnimationFrame(tick)
  }
}
export const spring = (x = 0) => ({ x, v: 0 })
export function follow(state: Spring, target: number, dt: number, omega = 24, zeta = 0.67) {
  if (still.matches) {
    state.x = target
    state.v = 0
    return false
  }
  return stepSpring(state, target, { omega, zeta }, dt)
}

export function squish(el: HTMLElement) {
  const push = spring(),
    x = spring(),
    y = spring()
  let hold: { id: number; x: number; y: number; box: DOMRect } | null = null
  let outside = false
  // Cancelling a pull is based on the original target, even when the glass follows the finger.
  el.addEventListener(
    'click',
    (event) => {
      if (outside && event.detail !== 0) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    },
    true,
  )
  let aimX = 0,
    aimY = 0,
    px = 0.5,
    py = 0.5,
    key = false,
    body: Body | null = null
  const lens = el.id === 'start' ? optical(el, () => body, 32) : null
  const frame = (dt: number) => {
    const pressed = !still.matches && (!!hold || key)
    const moving = [
      follow(push, pressed ? 1 : 0, dt, 29, pressed ? 0.72 : 0.48),
      follow(x, aimX, dt, 24, pressed ? 0.83 : 0.43),
      follow(y, aimY, dt, 23, pressed ? 0.83 : 0.44),
    ]
    const w = el.offsetWidth,
      h = el.offsetHeight,
      p = push.x
    const tension = clamp((Math.abs(x.x) + Math.abs(x.v) * 0.014) / w, 0, 0.1)
    const sx = 1 + (w < 90 ? 0.09 : 0.024) * p + tension,
      sy = 1 - 0.105 * p + Math.abs(y.x) * 0.009 - tension * 0.5
    const dx = x.x + (px - 0.5) * p * 7,
      dy = y.x + (py - 0.5) * p * 6
    el.style.setProperty('--vf-force', String(clamp(p) * 0.42))
    const skew = (px - 0.5) * p
    const corners: [number, number, number, number] = [0.5, 0.5, 0.5, 0.5].map(
      (r, i) =>
        h *
        sy *
        (r - Math.max(0, (i === 0 || i === 3 ? 1 : -1) * skew) * (0.38 + (i < 2 ? py : 1 - py) * 0.34)),
    ) as [number, number, number, number]
    el.style.borderRadius = corners.map((r) => r + 'px').join(' ')

    if (lens) {
      body = {
        cx: w / 2 + dx,
        cy: h / 2 + dy,
        w: w * sx,
        h: h * sy,
        corners,
        tint: 'ember',
        frost: 0.97,
        glow: { x: (px - 0.5) * w, y: (py - 0.5) * h, r: 83, amount: clamp(p) * 0.032 },
      }
      lens.update()
    }
    el.style.setProperty('--vf-shift', `translate(${dx}px,${dy}px) scale(${sx},${sy})`)
    if (!lens) el.style.transform = 'var(--vf-shift)'
    return moving.some(Boolean)
  }
  function where(e: PointerEvent) {
    const r = el.getBoundingClientRect()
    px = clamp((e.clientX - r.left) / r.width)
    py = clamp((e.clientY - r.top) / r.height)
    el.style.setProperty('--vf-x', px * 100 + '%')
    el.style.setProperty('--vf-y', py * 100 + '%')
  }
  el.addEventListener('pointerdown', (e) => {
    if (e.button || !e.isPrimary) return
    where(e)
    outside = false
    hold = { id: e.pointerId, x: e.clientX, y: e.clientY, box: el.getBoundingClientRect() }
    push.v += 11
    drive(frame)
  })
  el.addEventListener('pointermove', (e) => {
    if (!hold) where(e)
  })
  window.addEventListener('pointermove', (e) => {
    if (hold?.id !== e.pointerId) return
    if (still.matches) return
    aimX = rubberBand(e.clientX - hold.x, 18)
    aimY = rubberBand(e.clientY - hold.y, 12)
    drive(frame)
  })
  const release = (e?: PointerEvent) => {
    if ((e && e.pointerId !== hold?.id) || (!hold && !key)) return
    if (e && hold) {
      const { left, right, top, bottom } = hold.box
      outside = e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom
    }
    hold = null
    key = false
    aimX = aimY = 0
    drive(frame)
  }
  window.addEventListener('pointerup', release)
  window.addEventListener('pointercancel', release)
  window.addEventListener('blur', () => release())
  el.addEventListener('keydown', (e) => {
    if ([' ', 'Enter'].includes(e.key)) {
      key = true
      drive(frame)
    }
  })
  el.addEventListener('keyup', () => release())
  el.addEventListener('blur', () => release())
  if (lens) new ResizeObserver(() => frame(0)).observe(el)
  frame(0)
}

export function tilt(el: HTMLElement, face: HTMLElement, depth: number) {
  const x = spring(),
    y = spring()
  let a = 0,
    b = 0
  function frame(dt: number) {
    const changed = [follow(x, a, dt, 20, 0.52), follow(y, b, dt, 22, 0.5)]
    face.style.transform = `perspective(500px) rotateY(${x.x * depth}deg) rotateX(${-y.x * depth}deg) translateZ(${Math.hypot(x.x, y.x) * 3}px)`
    return changed.some(Boolean)
  }
  function move(e: PointerEvent) {
    if (still.matches) return
    const r = el.getBoundingClientRect()
    a = (2 * (e.clientX - r.left)) / r.width - 1
    b = (2 * (e.clientY - r.top)) / r.height - 1
    drive(frame)
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerdown', move)
  for (const event of ['pointerup', 'pointerleave', 'pointercancel'])
    el.addEventListener(event, () => {
      a = b = 0
      drive(frame)
    })
}
