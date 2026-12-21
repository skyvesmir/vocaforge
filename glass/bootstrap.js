import { mountOverlays } from './overlays.js';
import { mountMaterial } from './material.js';
import { mountControls, setChoice } from './controls.js';
import { mountMotion } from './motion.js';

// The study app has no dependency on this module. Native controls stay interactive.
const app = document.querySelector('#app');
const target = 'input.toggle[type="checkbox"]:is([data-runes-toggle],[data-karo-toggle],[data-kb-toggle],[data-set])';
const forced = matchMedia('(forced-colors: active)');
const minimal = matchMedia('(prefers-reduced-transparency: reduce)');
const pref = 'vf-glass-quality';
let quality = 'auto';
try {
  const saved = window.__vfPrefs.getItem(pref);
  if (saved === 'full' || saved === 'light') quality = saved;
} catch { /* Optional device preferences can be disabled. */ }
const supported = 'IntersectionObserver' in window && 'ResizeObserver' in window && 'inert' in HTMLElement.prototype;
let fast;
// Do not compile the large optical shader on a CPU renderer in automatic mode.
// Neither the adapter name nor any capability report is recorded or transmitted.
function accelerated() {
  let gl;
  try {
    gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    if (!gl) return false;
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    return !extension || !/swiftshader|llvmpipe|softpipe|software rasterizer|basic render driver/i.test(
      gl.getParameter(extension.UNMASKED_RENDERER_WEBGL));
  } catch { return false; }
  finally { gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
}

if (app) {
  let surfaces = false;
  let switches = false;
  const enabled = () => supported && !forced.matches && !minimal.matches && quality !== 'light';
  const full = () => enabled() && (quality === 'full' || (fast ??= accelerated()));
  const events = new EventTarget();
  function load() {
    const select = app.querySelector('#vf-glass-quality');
    if (select && select.value !== quality) setChoice(select, quality);
    if (!enabled()) return;
    if (!switches && app.querySelector(target)) {
      switches = true;
      import('./settings.jsx').then(({ enhanceSettings }) => enhanceSettings(app, target, enabled, events))
        .catch(() => console.warn('Liquid Glass settings could not load. Using native controls.'));
    }
    if (!surfaces && app.querySelector('main,nav,[data-nav]') && full()) {
      surfaces = true;
      import('./surfaces.jsx').then(({ enhanceSurfaces }) => enhanceSurfaces(app, full, events))
        .catch(() => console.warn('Liquid Glass could not load. Using native surfaces.'));
    }
  }
  function refresh() {
    load();
    events.dispatchEvent(new Event('change'));
  }
  app.addEventListener('change', e => {
    if (e.target.id !== 'vf-glass-quality') return;
    quality = e.target.value;
    try { window.__vfPrefs.setItem(pref, quality); } catch { /* Current document only. */ }
    refresh();
  });
  new MutationObserver(load).observe(app, { childList: true });
  forced.addEventListener('change', refresh);
  minimal.addEventListener('change', refresh);
  mountControls(app);
  mountOverlays(app);
  load();
  mountMotion(app, enabled, events);
  mountMaterial(app, events);
}
