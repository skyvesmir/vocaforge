import {
  createElement,
  Flame,
  Moon,
  Sun,
  CalendarDays,
  Play,
  LockKeyhole,
  ChevronRight,
  ChevronsUpDown,
  SlidersHorizontal,
  House,
  Layers,
  List,
  ChartNoAxesCombined,
  Settings,
  Check,
  X,
  WholeWord,
  Link,
  Dna,
} from 'lucide'
import { clamp, smooth } from './kit/engine'
import { drawScene, get, root, still } from './scene'
import { configure, requested, refresh, type Quality } from './optics'
import { selector, sliding } from './controls'
import { squish, tilt, drive, spring, follow } from './motion'
import { picker } from './picker'

const icons: Record<string, typeof Play> = {
  flame: Flame,
  moon: Moon,
  sun: Sun,
  calendar: CalendarDays,
  play: Play,
  lock: LockKeyhole,
  right: ChevronRight,
  chevrons: ChevronsUpDown,
  sliders: SlidersHorizontal,
  home: House,
  layers: Layers,
  list: List,
  chart: ChartNoAxesCombined,
  cog: Settings,
  check: Check,
  close: X,
  word: WholeWord,
  link: Link,
  dna: Dna,
}
function decorate(node: ParentNode) {
  node.querySelectorAll<HTMLElement>('[data-i]').forEach((i) => {
    const icon = createElement(icons[i.dataset.i!])
    icon.setAttribute('aria-hidden', 'true')
    i.replaceWith(icon)
  })
}

// Isolated fixtures, never imported from the vocabulary store or written to an account.
const decks = [
  {
    label: '英単語',
    icon: 'word',
    due: 24,
    done: 762,
    total: 1900,
    word: 'luminous',
    meaning: '光を放つ',
  },
  {
    label: '英熟語',
    icon: 'link',
    due: 10,
    done: 326,
    total: 1000,
    word: 'take shape',
    meaning: '形になる',
  },
  { label: '語源', icon: 'dna', due: 6, done: 160, total: 692, word: 'port', meaning: '運ぶ' },
]
const labels = ['すべてのデッキ', ...decks.map((d) => d.label)]
const fmt = (n: number) => n.toLocaleString('ja-JP')
const theme = get('#theme')
const system = matchMedia('(prefers-color-scheme:dark)')
let manual = false
function setTheme(dark: boolean) {
  root.dataset.theme = dark ? 'dark' : 'light'
  theme.ariaPressed = String(dark)
  drawScene()
  refresh()
}
theme.onclick = () => {
  manual = true
  setTheme(root.dataset.theme !== 'dark')
}
system.onchange = () => {
  if (!manual) setTheme(system.matches)
}
get('#date').textContent = new Intl.DateTimeFormat('ja-JP', {
  month: 'long',
  day: 'numeric',
  weekday: 'short',
}).format(new Date())
decks.forEach((d, i) => {
  const p = Math.round((d.done / d.total) * 100)
  get('.vt-key').insertAdjacentHTML('beforeend', `<li data-deck="${i}">${d.label}<b>${d.due}</b></li>`)
  get('#deckRows').insertAdjacentHTML(
    'beforeend',
    `<button class="vt-deck" data-open="deck" data-deck="${i}">
    <span class="vf-deck-icon"><i data-i="${d.icon}"></i></span>
    <span class="vt-meta">
      <span class="vf-row"><strong>${d.label}${i === 2 ? '（接辞・語根）' : ''}</strong><span>${p}%</span></span>
      <span class="vf-track"><span style="--vf-width:${p}%"></span></span>
      <small>${fmt(d.done)} / ${fmt(d.total)} 語 鍛錬済み</small>
    </span><i data-i="right"></i>
  </button>`,
  )
})

let scope = 0
picker(labels, (i) => {
  scope = i
})
decorate(document)
setTheme(system.matches)
document.querySelectorAll<HTMLElement>('[data-squish]').forEach(squish)
document
  .querySelectorAll<HTMLElement>('.vt-deck')
  .forEach((el) => tilt(el, get('.vf-deck-icon', el), 24))
tilt(get('#ring'), get('#ring img'), 21)
document.querySelectorAll<HTMLElement>('.vf-pane').forEach((panel) => {
  panel.onpointermove = (e) => {
    const r = panel.getBoundingClientRect()
    panel.style.setProperty('--vf-x', e.clientX - r.left + 'px')
    panel.style.setProperty('--vf-y', e.clientY - r.top + 'px')
    panel.style.setProperty('--vf-force', '.46')
  }
  panel.onpointerleave = () => panel.style.removeProperty('--vf-force')
})
sliding(get('#mix'))
sliding(get('.vf-slider'), get<HTMLInputElement>('#limit'))
const quality: Quality[] = ['auto', 'high', 'lite']
const initial = new URL(location.href).searchParams.get('quality') as Quality
configure(quality.includes(initial) ? initial : 'auto')
let resize = 0
window.addEventListener('resize', () => {
  clearTimeout(resize)
  resize = window.setTimeout(() => {
    drawScene()
    refresh()
  }, 90)
})
window.addEventListener(
  'scroll',
  () => {
    if (root.dataset.quality === 'high') get('.vf-dock').dispatchEvent(new Event('repaint'))
  },
  { passive: true },
)

const dialog = get<HTMLDialogElement>('dialog')
const sheet = get('.vf-sheet')
const content = get('#content')
const opening = spring(),
  breadth = spring()
let showing = false,
  lastPage = 0,
  backdropPress = false
let from: HTMLElement,
  dx = 0,
  dy = 0,
  sw = 1,
  sh = 1
let dispose = () => {}
function morph(dt: number) {
  const m = [
    follow(opening, +showing, dt, showing ? 21 : 29, 0.76),
    follow(breadth, +showing, dt, showing ? 18 : 27, 0.63),
  ]
  const p = opening.x,
    t = breadth.x
  dialog.style.setProperty('--vf-open', String(clamp(p)))
  sheet.style.transform = `translate(${dx * (1 - p)}px,${dy * (1 - p)}px) scale(${sw + (1 - sw) * t},${sh + (1 - sh) * p})`
  sheet.style.borderRadius = 32 + Math.max(0, 1 - t) * 68 + 'px'
  sheet.style.opacity = String(smooth(0.01, 0.43, p))
  content.style.opacity = String(smooth(0.32, 0.86, p))
  if (!showing && p <= 0.01 && opening.v <= 0) {
    opening.x = opening.v = breadth.x = breadth.v = 0
    dispose()
    dialog.close()
    root.style.overflow = ''
    from.focus({ preventScroll: true })
    if (from.dataset.page === 'list' && navButtons[2].hasAttribute('aria-current'))
      nav.choose(lastPage, false)
    return false
  }
  return m.some(Boolean)
}
function close() {
  showing = false
  drive(morph)
}
dialog.oncancel = (e) => {
  e.preventDefault()
  close()
}
dialog.onpointerdown = (e) => {
  backdropPress = e.target === dialog
}
dialog.onclick = (e) => {
  if (!backdropPress && e.target === dialog)
    get('button[data-close]', dialog).focus({ preventScroll: true })
  if ((backdropPress && e.target === dialog) || (e.target as HTMLElement).closest('[data-close]'))
    close()
  backdropPress = false
}
dialog.onkeydown = (e) => {
  if (e.key !== 'Tab') return
  const stops = dialog.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])')
  const head = stops[0],
    tail = stops[stops.length - 1]
  if (document.activeElement === dialog) {
    e.preventDefault()
    ;(e.shiftKey ? tail : head).focus()
    return
  }
  if (e.shiftKey && document.activeElement === head) {
    e.preventDefault()
    tail.focus()
  }
  if (!e.shiftKey && document.activeElement === tail) {
    e.preventDefault()
    head.focus()
  }
}
function segment(title: string, names: string[], start: number, change: (i: number) => void) {
  const group = document.createElement('div')
  group.className = 'vf-selector'
  group.role = 'radiogroup'
  group.ariaLabel = title
  group.innerHTML =
    '<span class="vf-lens" aria-hidden="true"></span>' +
    names.map((n) => `<button role="radio">${n}</button>`).join('')
  content.prepend(group)
  dispose = selector(group, start, change).dispose
}
const done = '<button data-close class="vf-primary">閉じる</button>'
function show(kind: string, button: HTMLElement) {
  from = button
  backdropPress = false
  const id = button.dataset.deck
  let i = id === undefined ? Math.max(0, scope - 1) : +id
  const d = decks[i]
  const titles: Record<string, string> = {
    streak: '12日連続で学習中',
    summary: '今日の復習の内訳',
    study: '復習を試す',
    deck: d.label,
    list: '単語一覧',
    display: 'ガラスの描画品質',
    quick: 'クイック操作',
  }
  get('#heading').textContent = titles[kind]
  dialog.showModal()
  root.style.overflow = 'hidden'
  sheet.scrollTop = 0
  dispose = () => {}
  const row = (label: string, value: string) =>
    `<div class="vf-row"><b>${label}</b><span>${value}</span></div>`
  switch (kind) {
    case 'study':
    case 'deck': {
      const order =
        scope === 0 && id === undefined ? (get('#mix').ariaChecked === 'true' ? [0, 1, 2] : [0]) : [i]
      const reveal = () => {
        const item = decks[order[0]]
        content.innerHTML = `<p>${item.label}　·　体験用カード</p><strong lang="en">${item.word}</strong>
          <p role="status">意味を思い出してみましょう。</p>
          <button class="vf-primary" id="answer">答えを見る</button><p>試作のため、学習記録には残りません。</p>`
        const answer = get('#answer')
        answer.onclick = () => {
          get('[role=status]', content).textContent = item.meaning
          answer.textContent = order.length > 1 ? '次のカードへ' : '終了する'
          answer.onclick = () => {
            order.shift()
            if (order.length) {
              reveal()
              get('#answer').focus()
            } else close()
          }
        }
      }
      reveal()
      break
    }
    case 'quick': {
      content.innerHTML =
        `<button class="vf-chip" id="toggleTheme" data-close>${root.dataset.theme === 'light' ? 'ダーク' : 'ライト'}モードに切り替える</button>
        <button class="vf-chip" id="breakdown">復習の内訳を見る</button>` + done
      get('#toggleTheme').onclick = () => theme.click()
      get('#breakdown').onclick = () => {
        get('#heading').textContent = titles.summary
        content.innerHTML = decks.map((d) => row(d.label, d.due + ' 件')).join('') + done
        get('button', content).focus()
      }
      break
    }
    case 'list':
      content.innerHTML = decks.map((d) => row(d.word, d.meaning)).join('') + done
      break
    case 'summary':
      content.innerHTML = decks.map((d) => row(d.label, d.due + ' 件')).join('') + done
      break
    case 'streak':
      content.innerHTML = row('今日の学習時間', '24 分') + row('直近7日間', '2 時間 36 分') + done
      break
    case 'display': {
      content.innerHTML =
        '<p role="status"></p><p>自動では端末に合わせて描画を切り替えます。高精細には WebGL2 が必要です。</p><button data-close class="vf-primary">完了</button>'
      const report = () =>
        (get('[role=status]', content).textContent =
          '現在の描画　' + (root.dataset.quality === 'high' ? '高精細' : '軽量'))
      segment('ガラスの描画品質', ['自動', '高精細', '軽量'], quality.indexOf(requested), (j) => {
        configure(quality[j])
        report()
      })
      report()
      break
    }
  }
  const r = button.getBoundingClientRect()
  const end = dialog.getBoundingClientRect()
  dx = r.left + r.width / 2 - end.left - end.width / 2
  dy = r.top + r.height / 2 - end.top - end.height / 2
  sw = clamp(r.width / end.width, 0.15, 1)
  sh = clamp(r.height / end.height, 0.1, 1)
  showing = true
  drive(morph)
}
document
  .querySelectorAll<HTMLElement>('[data-open]')
  .forEach((button) => (button.onclick = () => show(button.dataset.open!, button)))
const navButtons = [...document.querySelectorAll<HTMLButtonElement>('.vf-dock button')]
const nav = selector(get('.vf-dock'), 0, (i) => {
  const button = navButtons[i]
  const page = button.dataset.page!
  if (page === 'list') {
    show('list', button)
    return
  }
  lastPage = i
  const dest = get('#' + page)
  dest.scrollIntoView({
    behavior: still.matches ? 'instant' : 'smooth',
    block: page === 'home' ? 'start' : 'center',
  })
  if (page !== 'home') {
    dest.focus({ preventScroll: true })
    if (!still.matches)
      dest.animate(
        [
          { outline: '3px solid var(--vf-track)', outlineOffset: '0px' },
          { outline: '0px solid transparent', outlineOffset: '9px' },
        ],
        { duration: 650 },
      )
  }
})

// Keyboard context-menu requests and secondary clicks share the same focus-managed action sheet.
document.addEventListener('contextmenu', (event) => {
  event.preventDefault()
  if (dialog.open) return
  const target =
    event.target instanceof Element ? event.target.closest<HTMLElement>('button,input') : null
  show('quick', target ?? theme)
})
