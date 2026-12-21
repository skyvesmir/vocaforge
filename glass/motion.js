// The router owns DOM, focus and input. Only geometry survives a view replacement.
// Never retain a screenshot or copy text, input values or controls into an effect.
const groups = ['[data-nav]', '.vf-tab', '[data-browse-tab]', '[data-fc-tab]', '[data-theme]', '[data-kb-align]', '[data-dataset]', '[data-phrase-dataset]'];
const selected = ':is([aria-current="page"],[aria-pressed="true"])';
const ease = 'cubic-bezier(.24,.4,.29,1)';
const px = value => value + 'px';
const center = (a, b) => [a.left - b.left + (a.width - b.width) / 2,
  a.top - b.top + (a.height - b.height) / 2];
const transform = (x, y, sx, sy) => 'translate(' + px(x) + ',' + px(y) + ') scale(' + sx + ',' + sy + ')';

function lens(kind, parent, rect, x, y) {
  const el = document.createElement('span');
  el.className = 'vf-' + kind;
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-glass-skip', '');
  Object.assign(el.style, { left: px(x), top: px(y), width: px(rect.width), height: px(rect.height) });
  parent.append(el);
  return el;
}

export function mountMotion(app, enabled, events) {
  if (!Element.prototype.animate) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const forced = matchMedia('(forced-colors: active)');
  const low = navigator.hardwareConcurrency <= 2 || navigator.deviceMemory <= 2;
  const lite = () => !enabled() || low;
  const allowed = () => !document.hidden && !reduce.matches && !forced.matches;
  const running = new Map();
  function play(el, frames, duration, cleanup) {
    running.get(el)?.();
    let animation;
    const stop = () => {
      if (running.get(el) !== stop) return;
      running.delete(el);
      animation?.cancel();
      cleanup?.();
    };
    running.set(el, stop);
    try {
      animation = el.animate(frames, { duration, fill: 'both', easing: ease });
      animation.onfinish = animation.oncancel = stop;
    } catch { stop(); } // Unsupported keyframes must leave the native view intact.
  }
  // Safari may not expose :active throughout a touch. Never capture the
  // pointer or prevent scrolling. The browser still determines click vs pan.
  let held;
  function release() {
    held?.removeAttribute('data-vf-held');
    held = null;
  }
  app.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.pointerType === 'mouse' || !allowed()) return;
    release();
    held = e.target.closest('button:enabled');
    held?.setAttribute('data-vf-held', '');
  }, { passive: true });
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);
  window.addEventListener('blur', release);
  function reset() {
    release();
    for (const stop of running.values()) stop();
    app.toggleAttribute('data-vf-lite', lite());
  }
  events.addEventListener('change', reset);
  reduce.addEventListener('change', reset);
  document.addEventListener('visibilitychange', reset);
  window.addEventListener('pagehide', reset);
  reset();

  // Read the outgoing selection in capture, then the new one after the app's
  // synchronous click handler. A second tap starts at the moving lens itself.
  const origins = new WeakMap();
  let opener;
  document.addEventListener('click', e => {
    if (!allowed()) return;
    const button = e.target.closest('button,[data-detail]');
    if (!button) return;
    opener = button;
    requestAnimationFrame(() => { if (opener === button) opener = null; });
    const group = groups.find(s => button.matches(s));
    if (!group) return;
    const current = app.querySelector(group + selected);
    const moving = current?.closest('[data-vf-glide]')?.querySelector('.vf-glide');
    if (current) origins.set(e, { group, rect: (moving || current).getBoundingClientRect() });
  }, true);
  document.addEventListener('click', e => {
    const origin = origins.get(e);
    if (!origin || !allowed()) return;
    const next = app.querySelector(origin.group + selected);
    if (!next) return;
    const rail = next.closest('.vb-assembly') || next.parentElement;
    const to = next.getBoundingClientRect();
    const from = origin.rect;
    const [dx, dy] = center(from, to);
    if (!to.width || !from.width || Math.hypot(dx, dy) < 1) return;
    const box = rail.getBoundingClientRect();
    const radius = getComputedStyle(next).borderRadius;
    running.get(rail.querySelector('.vf-glide'))?.();
    rail.setAttribute('data-vf-glide', '');
    const pane = lens('glide', rail, to, to.left - box.left - rail.clientLeft, to.top - box.top - rail.clientTop);
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const strain = Math.min(.29, Math.hypot(dx, dy) / to.width * .17);
    const frame = (offset, lag, sx, sy, opacity, borderRadius) => ({
      offset, transform: transform(dx * lag, dy * lag, sx, sy), opacity, borderRadius,
    });
    const first = frame(0, 1, from.width / to.width, from.height / to.height, 1, '24px');
    const last = frame(1, 0, 1, 1, 1, radius);
    const bend = horizontal ? [1 + strain, .91] : [.91, 1 + strain];
    const rebound = Math.min(.045, 4 / Math.hypot(dx, dy));
    play(pane, lite() ? [first, last] : [
      first, frame(.4, .59, ...bend, .78, '36px'),
      frame(.84, -rebound, .965, 1.035, 1, '20px'), last,
    ], lite() ? 155 : 345, () => {
      pane.remove();
      rail.removeAttribute('data-vf-glide');
    });
  });

  // Keep the native summary action, toggle notifications and saved open state
  // synchronous. Measure again after cancellation for interruption in either direction.
  const heights = new WeakMap();
  app.addEventListener('click', e => {
    const section = e.target.closest('summary.set-sec-sum')?.parentElement;
    if (section && allowed() && !lite()) {
      const css = getComputedStyle(section);
      heights.set(section, {
        height: section.getBoundingClientRect().height,
        collapsed: section.querySelector('summary').offsetHeight +
          parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth),
      });
    }
  }, true);
  new MutationObserver(records => {
    for (const { target } of records) {
      const before = heights.get(target);
      heights.delete(target);
      if (!before || !allowed() || lite() || !target.isConnected) continue;
      running.get(target)?.();
      const start = before.height;
      const end = target.open ? target.getBoundingClientRect().height : before.collapsed;
      if (Math.abs(start - end) < 1) continue;
      target.setAttribute('data-vf-fold', '');
      const body = target.querySelector('summary + div');
      const lock = !target.open && body && !body.inert;
      if (lock) body.inert = true;
      play(target, [
        { height: px(start), borderRadius: '22px' },
        { height: px(start + (end - start) * .59), borderRadius: '30px', boxShadow: 'var(--vf-motion-rim)' },
        { height: px(end), borderRadius: '22px' },
      ], target.open ? 285 : 195, () => {
        target.removeAttribute('data-vf-fold');
        if (lock) body.inert = false;
      });
    }
  }).observe(app, { subtree: true, attributes: true, attributeFilter: ['open'] });

  const dialogs = new WeakMap();
  document.addEventListener('focusin', e => {
    const section = e.target.closest('[data-vf-fold]');
    if (section && !e.target.closest('summary')) running.get(section)?.();
    const modal = e.target;
    if (!allowed() || !modal.matches('[role="dialog"][aria-modal="true"]') || dialogs.has(modal)) return;
    const panel = modal.firstElementChild;
    if (!panel) return;
    const exiting = document.querySelector('.vf-dismiss');
    const box = panel.getBoundingClientRect();
    const source = opener?.isConnected ? opener.getBoundingClientRect() : null;
    dialogs.set(modal, source);
    const from = exiting?.getBoundingClientRect() || source;
    running.get(exiting)?.();
    const [x, y] = from ? center(from, box) : [0, box.height * .25];
    const sx = from ? Math.min(1, Math.max(.27, from.width / box.width)) : .79;
    const sy = from ? Math.min(1, Math.max(.14, from.height / box.height)) : .6;
    const last = { transform: 'none', opacity: 1 };
    play(panel, lite() ? [{ transform: transform(x * .12, y * .12, .96, .91) }, last] : [
      { transform: transform(x, y, sx, sy), opacity: .25, borderRadius: '48px', boxShadow: 'var(--vf-motion-rim)' },
      { transform: transform(x * .23, y * .23, .91, .77), opacity: .94, borderRadius: '34px', offset: .51 },
      { transform: transform(-x * .009, -y * .009, .998, 1.013), opacity: 1, offset: .86 },
      last,
    ], lite() ? 135 : 340);
  });
  document.addEventListener('vf-before-dismiss', e => {
    const panel = e.target.firstElementChild;
    if (!panel || !allowed() || lite()) return;
    const from = panel.getBoundingClientRect();
    const source = dialogs.get(e.target);
    const [x, y] = source ? center(source, from) : [0, from.height * .29];
    const radius = getComputedStyle(panel).borderRadius;
    running.get(panel)?.();
    running.get(document.querySelector('.vf-dismiss'))?.();
    // The dialog disappears synchronously. Only an empty shell travels back.
    const shell = lens('dismiss', document.body, from, from.left, from.top);
    play(shell, [
      { transform: 'none', borderRadius: radius, opacity: .88 },
      { transform: transform(x * .51, y * .51, .86, .61), borderRadius: '36px', opacity: .52 },
      { transform: transform(x, y, .36, .18), borderRadius: '60px', opacity: 0 },
    ], 185, () => shell.remove());
  });
}
