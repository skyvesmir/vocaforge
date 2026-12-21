// The existing templates own every control, label, focus target and click handler.
// Each optical surface lives behind that DOM in an inert, disposable root.
import { createRoot } from 'react-dom/client';
import { GlassCard } from './vendor/components/liquid-glass/glass-card';
import { GlassLayer } from './vendor/components/liquid-glass/glass-layer';
import { getGlassEngine } from './vendor/components/liquid-glass/engine';

const rules = [
  ['dialog', '[role="dialog"] > div:first-child'],
  ['bar', 'nav.fixed'],
  ['current', 'nav.fixed [aria-current="page"]'],
  ['primary', '.vf-cta,.vf-btn-primary,#again-btn,#fc-next:not(:disabled)'],
  ['hero', '.vt-today,#fc-card,.vf-sess-stage,.vs-stat-summary'],
  ['answer', '#feedback > .bg-slate-900'],
  ['tab', '.vf-tab[aria-pressed="true"],.vb-seg-btn.is-active,[data-theme][aria-pressed="true"],[data-kb-align][aria-pressed="true"]'],
  ['setting', 'details.set-sec[open]'],
  ['control', '.opt:not(:disabled),.vf-btn-secondary:not(:disabled),#home-btn,#flash-entry,.vf-choice,.vf-fc-tool:not(.is-on),button[data-fc-sec="all"]'],
  ['panel', 'section.bg-slate-900,div.bg-slate-900:not(.vb-assembly),[data-karo-grow],button[data-go="feedback"],.vf-weak-strip'],
  ['summary', 'details.set-sec:not([open]) > summary'],
  ['header', 'header.sticky'],
  ['group', 'button[data-go="session"][data-group]:not([data-group="all"]),button[data-fc-sec]'],
];
const selector = rules.map(([, s]) => s).join(',');
const maxSurfaces = 8;
const maxPixels = 1600000; // CSS pixels, before the renderer's own device scaling
const clamp = { position: 'absolute', inset: 0, borderRadius: 'inherit', pointerEvents: 'none' };
const tint = { bar: .72, current: .90, tab: .86, dialog: .93, setting: .74, hero: .66, answer: .83 };
const shades = {
  light: { paper: '#fcfdff', active: '#ffe1cb', rim: .90 },
  dark: { paper: '#151f33', active: '#69392f', rim: .30 },
};

function Surface({ kind, dark }) {
  const shade = dark ? shades.dark : shades.light;
  const active = kind === 'current' || kind === 'tab';
  const optics = {
    tintColor: active ? shade.active : shade.paper,
    borderColor: '#ffffff', borderAlpha: shade.rim, borderWidth: 1,
    outlineColor: '#364868', outlineAlpha: .08, outlineWidth: .7,
    refraction: active ? 1.12 : .78, light: .68, shadow: 0,
  };
  // As in the upstream dialog, the visual pane is a GlassCard. Our modal stack
  // retains its own focus trap, inert siblings and Escape handling.
  if (['hero','answer','dialog','panel','setting'].includes(kind)) {
    return <GlassCard className="rounded-none vf-optic-card" style={clamp}
      tint={tint[kind] ?? .69} blur={kind === 'dialog' ? 8 : 4} optics={optics} />;
  }
  const press = kind !== 'bar' && kind !== 'header';
  return <span data-glass-host="" className="vf-optic-pane" style={clamp}>
    <GlassLayer material={kind === 'primary' ? 'tinted' : 'clear'} trigger="[data-vfg]"
      tint={tint[kind] ?? .72} blur={press ? 2 : 6} optics={optics}
      swell={press} pull={kind === 'primary' || kind === 'control'} live={false} except="input,textarea,[contenteditable]" />
  </span>;
}

export function enhanceSurfaces(app, enabled, events) {
  // Refract only the decorative page background. Keep questions, answers, form
  // fields and all other app content out of the vendor's DOM snapshot.
  app.setAttribute('data-glass-skip', '');
  const tracked = new Map();
  const active = new Map();
  const visible = new Set();
  const dark = () => document.documentElement.classList.contains('dark');
  let frame = 0;
  let stale = true;
  let lastDark = null;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const scan = () => { stale = true; schedule(); };
  const io = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (tracked.has(target) && isIntersecting) visible.add(target);
      else visible.delete(target);
    }
    schedule();
  });
  const ro = new ResizeObserver(schedule);

  function detach(host) {
    const mount = active.get(host);
    if (!mount) return;
    mount.root.unmount();
    mount.slot.remove();
    host.removeAttribute('data-vfg');
    active.delete(host);
  }
  function collect() {
    stale = false;
    const candidates = new Set(document.querySelectorAll(selector));
    for (const host of tracked.keys()) {
      if (candidates.has(host)) continue;
      io.unobserve(host);
      ro.unobserve(host);
      visible.delete(host);
      tracked.delete(host);
    }
    for (const host of candidates) {
      if (!tracked.has(host)) {
        io.observe(host);
        ro.observe(host);
      }
      tracked.set(host, rules.findIndex(([, match]) => host.matches(match)));
    }
  }
  function update() {
    frame = 0;
    if (stale) collect();
    const theme = dark();
    const selected = new Map();
    let area = 0;
    const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    for (const dialog of dialogs) dialog.setAttribute('data-glass-skip', '');
    const modal = [...dialogs].find(d => !d.inert);
    if (enabled() && !document.hidden && visible.size && getGlassEngine()) {
      const sorted = [...visible].sort((a,b) => tracked.get(a) - tracked.get(b));
      for (const host of sorted) {
        if (!host.isConnected || !tracked.has(host) || host.closest('[inert],[data-vf-fold]') ||
            (modal && !modal.contains(host))) continue;
        const kind = rules[tracked.get(host)][0];
        const w = host.clientWidth, h = host.clientHeight;
        if (w < 12 || h < 12 || h > 810 || w > 1300 || area + w * h > maxPixels) continue;
        if (kind === 'panel' && (host.closest('.vf-sess-stage') || host.matches('.rounded-full'))) continue;
        if (host.scrollHeight > h + 4 && kind !== 'dialog') continue;
        selected.set(host, kind);
        area += w * h;
        if (selected.size >= maxSurfaces) break;
      }
    }
    for (const [host, mount] of active) {
      if (selected.get(host) !== mount.kind || !host.contains(mount.slot)) detach(host);
    }
    for (const [host, kind] of selected) {
      let mount = active.get(host);
      if (!mount) {
        const slot = document.createElement('span');
        slot.className = 'vf-optic';
        slot.inert = true;
        slot.setAttribute('aria-hidden', 'true');
        host.setAttribute('data-vfg', kind);
        host.append(slot);
        mount = { kind, slot, root: createRoot(slot) };
        active.set(host, mount);
      } else if (theme === lastDark) continue;
      mount.root.render(<Surface kind={kind} dark={theme} />);
    }
    lastDark = theme;
  }
  // Observe route replacements, inline feedback and modal insertion. Ignore the
  // renderer's own canvases and frame-by-frame attributes.
  new MutationObserver(records => {
    for (const record of records) {
      const target = record.target;
      if (target.closest?.('.vf-optic,.vf-glass-mount')) continue;
      if (record.type === 'childList' &&
          [...record.addedNodes, ...record.removedNodes].every(n => n.nodeType !== 1 || n.matches('.vf-optic'))) continue;
      scan();
      break;
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['open','data-vf-fold','hidden','disabled','aria-current','aria-pressed','role'] });
  new MutationObserver(schedule).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', scan);
  events.addEventListener('change', scan);
  scan();
}
