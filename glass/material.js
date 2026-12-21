// A single rounded normal map for the moving selection and short-lived lens.
// Only the backdrop bends. No text, study content or form values are sampled.
function bevel() {
  const map = document.createElement('canvas');
  const w = map.width = 192, h = map.height = 96;
  const ctx = map.getContext('2d');
  if (!ctx) return;
  const pixels = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y*w+x)*4;
      const nx = x - Math.max(28, Math.min(w-28, x));
      const ny = y - Math.max(28, Math.min(h-28, y));
      const d = Math.hypot(nx, ny);
      // Circular bevel. Displacement rolls off again at grazing incidence
      // to keep the sample inside the silhouette instead of clipping it.
      const k = d > 16 && d < 28 ? Math.sin((d-16)*Math.PI/12) / d : 0;
      pixels.data[i] = 128 - nx*k*124;
      pixels.data[i+1] = 128 - ny*k*124;
      pixels.data[i+3] = 255;
    }
  }
  ctx.putImageData(pixels,0,0);
  const base = document.getElementById('lg-refract');
  if (!base) return;
  const filter = base.cloneNode(true);
  filter.id = 'vf-bevel';
  filter.querySelector('feImage').setAttribute('href', map.toDataURL());
  filter.querySelector('feDisplacementMap').setAttribute('yChannelSelector','G');
  filter.querySelector('feDisplacementMap').setAttribute('scale','19');
  base.after(filter);
}

export function mountMaterial(app, events) {
  const motion = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  const targets = 'button:enabled:not([role=switch],.kb-key,.vf-karo-btn,.vf-karo-close),summary,#fc-card,' +
    '.vt-today,.vf-sess-stage,.vs-stat-summary,.vs-chart-panel,.vf-dialog-panel,.vf-options';
  let node, sample, frame;
  function release() {
    if (frame) cancelAnimationFrame(frame);
    sample = null;
    frame = 0;
    if (node) {
      node.removeAttribute('data-vf-light');
      node.style.removeProperty('--vf-x');
      node.style.removeProperty('--vf-y');
      node.style.removeProperty('--vf-pull');
      node = null;
    }
  }
  function draw() {
    frame = 0;
    const { target: element, clientX, clientY } = sample;
    sample = null;
    const target = element.closest?.(targets);
    if (target !== node) release();
    if (!target?.isConnected || target.closest('[inert]')) return;
    const r = target.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const ratio = (v, start, length) => Math.max(0,Math.min(1,(v-start)/length));
    const x = ratio(clientX,r.left,r.width), y = ratio(clientY,r.top,r.height);
    node = target;
    node.style.setProperty('--vf-x', Math.round(x*100)+'%');
    node.style.setProperty('--vf-y', Math.round(y*100)+'%');
    node.style.setProperty('--vf-pull', (x*6-3).toFixed(1)+'px');
    node.setAttribute('data-vf-light','');
  }
  function samplePointer(e) {
    if (!e.isPrimary || motion.matches || app.hasAttribute('data-vf-lite')) return;
    sample = e;
    if (!frame) frame = requestAnimationFrame(draw);
  }
  for (const name of ['pointermove','pointerdown']) document.addEventListener(name, samplePointer, {passive:true});
  for (const name of ['pointerup','pointercancel','pointerleave','visibilitychange']) document.addEventListener(name, release);
  new MutationObserver(() => {
    if (node && !node.isConnected) release();
  }).observe(app, { childList:true });
  window.addEventListener('blur', release);
  window.addEventListener('scroll', release, { passive:true });
  motion.addEventListener('change', release);
  function quality() {
    release();
    const lite = app.hasAttribute('data-vf-lite');
    document.documentElement.toggleAttribute('data-vf-simple', lite);
    if (!lite && !document.getElementById('vf-bevel') && CSS.supports('backdrop-filter','url(#vf-bevel)')) bevel();
  }
  events.addEventListener('change', quality);
  quality();
}
