import { clamp, GOOEY, smooth } from './kit/engine'
import { spring, follow, drive } from './motion'
import { get, token, solid } from './scene'
import { optical, type Body } from './optics'

export function picker(labels: string[], onChange: (i: number) => void) {
  const button = get<HTMLButtonElement>('#picker'),
    list = get('#choices'),
    layer = get('#pour')
  const canvas = get<HTMLCanvasElement>('.vf-fluid')
  const options = labels.map((label, i) => {
    const option = document.createElement('div')
    option.role = 'option'
    option.id = 'choice-' + i
    option.textContent = label
    option.insertAdjacentHTML('beforeend', '<i data-i="check"></i>')
    option.onpointerdown = (e) => e.preventDefault()
    option.onclick = () => {
      select(i)
      button.focus({ preventScroll: true })
      toggle(false)
    }
    option.onpointermove = (e) => {
      if (e.pointerType === 'mouse') mark(i)
    }
    list.append(option)
    return option
  })
  let selected = 0,
    active = 0,
    open = false,
    dir = 1,
    w = 0,
    h = 0,
    full = 0
  const height = spring(),
    width = spring()
  let body: Body | null = null
  const surface = optical(layer, () => body, 24)
  function mark(i: number) {
    active = i
    options.forEach((o, j) => o.toggleAttribute('data-mark', j === i))
    button.setAttribute('aria-activedescendant', options[i].id)
    if (options[i].offsetTop < list.scrollTop) list.scrollTop = options[i].offsetTop
    else if (options[i].offsetTop + 44 > list.scrollTop + list.clientHeight)
      list.scrollTop = options[i].offsetTop + 44 - list.clientHeight
  }
  function select(i: number) {
    selected = i
    get('#chosen').textContent = labels[i]
    options.forEach((o, j) => (o.ariaSelected = String(i === j)))
    onChange(i)
  }
  function locate() {
    const displacement = new DOMMatrixReadOnly(
      getComputedStyle(button).transform === 'none' ? undefined : getComputedStyle(button).transform,
    ).m42
    const box = button.getBoundingClientRect()
    box.y -= displacement
    w = box.width
    h = box.height
    const below = innerHeight - box.bottom - 20,
      above = box.top - 20
    const desired = options.length * 44 + 12
    dir = below >= desired || below >= above ? 1 : -1
    full = Math.max(48, Math.min(desired, Math.max(above, below) - 8))
    Object.assign(layer.style, {
      left: box.left + 'px',
      top: box.top - (dir === 1 ? 0 : full + 14) + 'px',
      width: w + 'px',
      height: h + full + 14 + 'px',
    })
    Object.assign(list.style, {
      top: (dir === 1 ? h + 14 : 0) + 'px',
      width: w + 'px',
      height: full + 'px',
    })
    // Keep the live HTML trigger readable over the WebGL half of the neck.
    const d = Math.min(2, devicePixelRatio)
    canvas.width = (w + 48) * d
    canvas.height = (h + full + 62) * d
    Object.assign(canvas.style, {
      left: '-24px',
      top: '-24px',
      width: w + 48 + 'px',
      height: h + full + 62 + 'px',
    })
    canvas.getContext('2d')!.setTransform(d, 0, 0, d, 24, 24)
  }

  // Tangent-continuous sides join a pill and a growing bowl. At pinch-off the two menisci part.
  function drawLite(b: Body, neck: number, gap: number) {
    const ctx = canvas.getContext('2d')!,
      blob = b.blob!
    ctx.clearRect(-24, -24, w + 48, h + full + 62)
    ctx.save()
    ctx.translate(b.cx, b.cy)
    ctx.scale(1, dir)
    const top = h / 2 + gap,
      half = blob.hx,
      r = blob.r,
      bottom = top + 2 * blob.hy
    const bridge = neck > 0 && gap > 0
    const path = new Path2D()
    if (bridge) {
      const a = Math.min(w * 0.25 * neck, half - r - 3),
        s = a + Math.min(20, half - a - r)
      path.moveTo(-s, top)
      path.bezierCurveTo(-a + 4, top, -a + 3, gap * 0.58 + h / 2, -a - 17, h / 2 - 4)
      path.lineTo(a + 17, h / 2 - 4)
      path.bezierCurveTo(a - 3, gap * 0.58 + h / 2, a - 4, top, s, top)
      path.arcTo(half, top, half, bottom, r)
      path.arcTo(half, bottom, -half, bottom, r)
      path.arcTo(-half, bottom, -half, top, r)
      path.arcTo(-half, top, half, top, r)
      path.closePath()
    } else path.roundRect(-half, top, half * 2, 2 * blob.hy, r)
    ctx.shadowBlur = 18
    ctx.shadowColor = token('cast')
    ctx.shadowOffsetY = 5
    ctx.fillStyle = token('bright')
    ctx.fill(path)
    ctx.shadowColor = 'transparent'
    ctx.strokeStyle = token('edge')
    ctx.lineWidth = 1.6
    ctx.stroke(path)
    ctx.restore()
  }
  function frame(dt: number) {
    const move = [
      follow(height, +open, dt, open ? 16.8 : 22, 0.76),
      follow(width, +open, dt, open ? 15 : 25, 0.61),
    ]
    // Once the closed surface is fully transparent, don't keep drawing its invisible tail.
    if (!open && height.x <= 0.002 && height.v <= 0) {
      height.x = height.v = width.x = width.v = 0
      body = null
      surface.update()
      layer.hidden = list.hidden = true
      button.style.transform = ''
      return false
    }
    const t = clamp(height.x),
      cross = clamp(width.x, 0, 1.1)
    const gap = 14 * smooth(0.08, 0.94, t) + 8 * Math.sin(t * Math.PI)
    const neck = 1 - smooth(0.36, 0.9, t)
    const bh = h + (full - h) * Math.max(0, height.x)
    const bw = w * (1 - 0.28 * Math.sin(t * Math.PI) + 0.14 * (cross - t))
    const cy = dir === 1 ? h / 2 : full + 14 + h / 2
    const pull = GOOEY.triggerSag * neck * Math.sin(Math.PI * t)
    const delta = h / 2 + gap + bh / 2
    const cut = 24 + h + Math.max(0, gap - 4) * smooth(0.65, 0.93, t)
    get('.vf-optic', layer).style.clipPath = dir === 1 ? `inset(${cut}px 0 0)` : `inset(0 0 ${cut}px)`
    body = {
      w,
      h,
      cx: w / 2,
      cy: cy + pull * dir,
      tint: 'bright',
      frost: 0.94,
      blob: {
        x: 0,
        y: dir * (delta - pull),
        hx: bw / 2,
        hy: bh / 2,
        r: Math.min(23, bh / 2),
        k: Math.max(0.01, GOOEY.neckSoftness * neck),
        neck: { x: 0, w: w * 0.38 },
      },
    }
    button.style.transform = `translateY(${pull * dir}px)`
    layer.style.opacity = String(smooth(0, 0.23, t))
    layer.style.setProperty('--vf-phase', String(t))
    list.style.opacity = String(smooth(0.28, 0.87, t))
    list.style.transformOrigin = dir === 1 ? 'top' : 'bottom'
    list.style.transform = `translateY(${dir * (gap - 14)}px) scale(${bw / w},${bh / full})`
    list.style.pointerEvents = open ? 'auto' : 'none'
    options.forEach((o, i) => (o.style.opacity = String(smooth(0.17 + i * 0.07, 0.64 + i * 0.07, t))))
    if (!layer.hasAttribute('data-optical') && !solid.matches) drawLite(body, neck, gap)
    surface.update()
    return move.some(Boolean)
  }
  function toggle(next: boolean) {
    open = next
    if (open) button.focus({ preventScroll: true })
    button.ariaExpanded = String(open)
    list.ariaHidden = String(!open)
    if (open) {
      const fresh = layer.hidden
      layer.hidden = list.hidden = false
      if (fresh) locate()
      mark(selected)
    } else button.removeAttribute('aria-activedescendant')
    drive(frame)
  }
  button.onclick = () => toggle(!open)
  button.onkeydown = (e) => {
    if (['Tab', 'Escape'].includes(e.key)) {
      if (open) {
        toggle(false)
        if (e.key === 'Escape') e.preventDefault()
      }
      return
    }
    if (['Enter', ' '].includes(e.key)) {
      e.preventDefault()
      if (open) select(active)
      toggle(!open)
      return
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      if (!open) {
        toggle(true)
        return
      }
      mark(
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? labels.length - 1
            : (active + (e.key === 'ArrowUp' ? -1 : 1) + labels.length) % labels.length,
      )
    }
  }
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (open && !layer.contains(e.target as Node) && !button.contains(e.target as Node)) toggle(false)
    },
    true,
  )
  document.addEventListener('focusin', (e) => {
    if (open && e.target !== button && !layer.contains(e.target as Node)) toggle(false)
  })
  function reposition() {
    if (layer.hidden) return
    const box = button.getBoundingClientRect()
    if (open && (box.top < 0 || box.bottom > innerHeight)) {
      toggle(false)
      return
    }
    if (open) {
      locate()
      mark(active)
      drive(frame)
    } else {
      height.x = height.v = width.x = width.v = 0
      drive(frame)
    }
  }
  window.addEventListener('resize', reposition)
  window.addEventListener('scroll', reposition)
  select(0)
}
