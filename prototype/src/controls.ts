import { createTabBarMotion } from './kit/glass-tab-bar-motion'
import { pressedLens } from './kit/physics'
import { clamp } from './kit/engine'
import { drive, spring, follow } from './motion'
import { get, still } from './scene'
import { optical, type Body } from './optics'

// Same physics for both tracks. The DOM hit area stays still while the lens travels.
export function selector(el: HTMLElement, initial: number, commit: (i: number) => void) {
  const buttons = [...el.querySelectorAll('button')]
  const radio = el.getAttribute('role') === 'radiogroup'
  const pill = get('.vf-lens', el)
  let index = initial,
    held: number | null = null,
    origin: DOMRect
  const measure = () => ({
    w: el.offsetWidth,
    h: el.offsetHeight,
    slots: buttons.map((b) => ({ x: b.offsetLeft + b.offsetWidth / 2, w: b.offsetWidth })),
  })
  const motion = createTabBarMotion(measure(), index)
  let shape: Body | null = null
  const surface = optical(pill, () => shape)
  const frame = (dt: number) => {
    const f = motion.step(dt),
      { lens, bar } = f
    const noMotion = still.matches
    const b = buttons[held === null ? index : motion.over]
    const w = noMotion ? b.offsetWidth : lens.w
    const h = noMotion ? b.offsetHeight : (b.offsetHeight + lens.grow * 0.72) * lens.sy
    const x = noMotion ? b.offsetLeft : lens.x - w / 2
    Object.assign(pill.style, {
      left: x + 'px',
      top: (el.offsetHeight - h) / 2 + 'px',
      width: w + 'px',
      height: h + 'px',
    })
    el.style.transform = noMotion ? '' : `translate(${bar.x}px,${bar.y}px) scale(${bar.sx},${bar.sy})`
    shape = {
      w,
      h,
      cx: w / 2,
      cy: h / 2,
      tint: 'warm',
      frost: 0.89 - (noMotion ? 0 : f.up) * 0.5,
      lift: f.up,
    }
    surface.update()
    return f.moving && !noMotion
  }
  function choose(i: number, announce = true) {
    index = i
    buttons.forEach((b, j) => {
      if (radio) {
        b.setAttribute('aria-checked', String(i === j))
        b.tabIndex = i === j ? 0 : -1
      } else if (i === j) b.setAttribute('aria-current', 'location')
      else b.removeAttribute('aria-current')
    })
    motion.select(i)
    drive(frame)
    if (announce) commit(i)
  }
  buttons.forEach((b, i) => {
    b.onclick = (e) => {
      if (e.detail === 0) choose(i)
    }
    b.onkeydown = (e) => {
      const delta = (
        { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 } as Record<string, number>
      )[e.key]
      if (!delta && !['Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const next = delta
        ? (i + delta + buttons.length) % buttons.length
        : e.key === 'Home'
          ? 0
          : buttons.length - 1
      buttons[next].focus({ preventScroll: true })
      if (radio) choose(next)
    }
  })
  function point(e: PointerEvent) {
    return { x: e.clientX - origin.left, y: e.clientY - origin.top }
  }
  el.onpointerdown = (e) => {
    if (e.button || !e.isPrimary || held !== null) return
    origin = el.getBoundingClientRect()
    if (!motion.press(point(e))) return
    held = e.pointerId
    el.setPointerCapture(held)
    drive(frame)
  }
  el.onpointermove = (e) => {
    if (e.pointerId === held) {
      motion.move(point(e))
      drive(frame)
    }
  }
  el.onpointerup = (e) => {
    if (e.pointerId !== held) return
    const p = point(e)
    motion.move(p)
    held = null
    const select = p.y >= -32 && p.y <= origin.height + 32
    choose(motion.release(select), select)
  }
  el.addEventListener('repaint', surface.update)
  const cancel = () => {
    if (held !== null) {
      held = null
      motion.release(false)
      drive(frame)
    }
  }
  el.onpointercancel = el.onlostpointercapture = cancel
  const ro = new ResizeObserver(() => {
    motion.layout(measure())
    if (held === null) motion.rest(index)
    frame(0)
  })
  ro.observe(el)
  choose(index, false)
  frame(0)
  return {
    choose,
    dispose() {
      cancel()
      ro.disconnect()
      surface.dispose()
    },
  }
}

export function sliding(el: HTMLElement, range?: HTMLInputElement) {
  const rail = get('.vf-rail', el)
  const knob = get('.vf-thumb', el)
  const target = () =>
    range ? (+range.value - +range.min) / (+range.max - +range.min) : Number(el.ariaChecked === 'true')
  const at = spring(target()),
    press = spring()
  let drag: { id: number; x: number; start: number; goal: number } | null = null
  let body: Body | null = null
  const surface = optical(knob, () => body)
  const frame = (dt: number) => {
    const goal = range ? target() : (drag?.goal ?? target())
    const moving = [
      follow(at, goal, dt, drag ? 46 : 29, drag ? 0.87 : 0.59),
      follow(press, drag && !still.matches ? 1 : 0, dt, 27, 0.55),
    ]
    const t = clamp(at.x, -0.055, 1.055)
    const u = clamp(press.x + Math.abs(at.v) * 0.043)
    const lens = pressedLens(
      u,
      { w: range ? 32 : 26, h: 26 },
      { w: range ? 53 : 39, h: range ? 36 : 35 },
      0.98,
    )
    const stretch = Math.min(0.2, Math.abs(at.v) * 0.018)
    const w = lens.hx * 2 * (1 + stretch),
      h = lens.hy * 2 * (1 - stretch * 0.55)
    const railWidth = rail.offsetWidth
    const position = range ? railWidth * t : 16 + t * (railWidth - 32)
    Object.assign(knob.style, {
      width: w + 'px',
      height: h + 'px',
      left: position + 'px',
      backgroundColor:
        !knob.hasAttribute('data-optical') && u > 0.01
          ? `color-mix(in srgb,var(--vf-pearl) ${100 - u * 60}%,transparent)`
          : '',
    })
    if (range) get('.vf-fill', rail).style.width = clamp(t) * 100 + '%'
    else rail.style.background = `color-mix(in srgb,var(--vf-track) ${clamp(t) * 100}%,var(--vf-groove))`
    body = {
      w,
      h,
      cx: w / 2,
      cy: h / 2,
      tint: 'pearl',
      frost: 0.22 + 0.77 * lens.frost,
      bend: lens.refract,
      lift: u,
      track: {
        x: w / 2 - position,
        y: h / 2 - rail.offsetHeight / 2,
        w: railWidth,
        h: rail.offsetHeight,
        fraction: clamp(t),
      },
    }
    surface.update()
    return moving.some(Boolean)
  }
  if (range) {
    range.oninput = () => {
      get('#amount').textContent = range.value
      range.ariaValueText = range.value + ' 枚'
      drive(frame)
    }
    range.dispatchEvent(new Event('input'))
  } else {
    el.onclick = (e) => {
      if (e.detail === 0) {
        el.ariaChecked = String(!target())
        drive(frame)
      }
    }
  }
  el.onpointerdown = (e) => {
    if (!e.isPrimary || e.button || drag) return
    if (!range) el.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, start: target(), goal: target(), id: e.pointerId }
    drive(frame)
  }
  el.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId || range) return
    drag.goal = clamp(drag.start + (e.clientX - drag.x) / 24)
    drive(frame)
  }
  const end = (e: PointerEvent) => {
    if (e.pointerId !== drag?.id) return
    const rect = el.getBoundingClientRect()
    if (!range && e.type === 'pointerup' && e.clientY >= rect.top - 8 && e.clientY <= rect.bottom + 8)
      el.ariaChecked = String(Math.abs(e.clientX - drag.x) < 4 ? !target() : drag.goal >= 0.5)
    drag = null
    drive(frame)
  }
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
  el.onlostpointercapture = end
  new ResizeObserver(() => frame(0)).observe(rail)
  frame(0)
}
