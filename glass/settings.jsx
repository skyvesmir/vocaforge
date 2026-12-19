import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { Switch } from './vendor/components/liquid-glass/controls/Switch';

function mountSwitch(app, input, target, index, reset) {
  const label = input.closest('label');
  const labelText = label?.firstElementChild?.firstElementChild;
  if (!labelText || !labelText.nextElementSibling) return;

  const row = document.createElement('div');
  const host = document.createElement('div');
  const description = labelText.nextElementSibling;
  const hadLabelId = labelText.id;
  const hadDescriptionId = description.id;

  const wasFocused = input === document.activeElement;
  row.className = 'vf-glass-row';
  host.className = 'vf-glass-mount';
  host.inert = true;
  host.setAttribute('aria-hidden', 'true');
  label.replaceWith(row);
  row.append(label, host);
  input.classList.add('vf-glass-native');
  if (wasFocused) input.focus({ preventScroll: true });

  const root = createRoot(host);
  function emitChange(checked) {
    if (checked === input.checked) return;
    const wasFocused = host.contains(document.activeElement);
    input.click();
    // A native guard may reject a command (e.g. disabling the last format).
    // The upstream component optimistically animates before that decision.
    // Re-enter via native focus and only expose the replacement after paint.
    if (checked !== input.checked) queueMicrotask(() => {
      if (!stopped && input.isConnected) reset(input, index);
    });

    // Some settings re-render the whole screen, including the control which had focus.
    if (wasFocused && !input.isConnected && document.activeElement === document.body) {
      app.querySelectorAll(target)[index]?.focus({ preventScroll: true });
    }
  }

  function render() {
    root.render(<Switch
      label=""
      checked={input.checked}
      disabled={input.disabled}
      size="sm"
      theme={document.documentElement.classList.contains('dark') ? 'dark' : 'light'}
      color={getComputedStyle(input).getPropertyValue('--vf-accent').trim() || undefined}
      onChange={emitChange}
    />);
  }

  flushSync(render);
  const button = host.querySelector('button[role="switch"]');
  const canvas = button?.querySelector('canvas');
  let stopped = false;
  let checkFrame = 0;

  if (button) {
    labelText.id ||= 'vf-glass-label-' + index;
    description.id ||= 'vf-glass-description-' + index;
    button.setAttribute('aria-labelledby', labelText.id);
    button.setAttribute('aria-describedby', description.id);
  }

  let framesLeft = 12;
  function activate() {
    if (!canvas || !input.isConnected || stopped || !host.inert) return;
    const pixels = canvas.getContext('2d');
    const drawn = pixels && canvas.width && canvas.height &&
      pixels.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 3), 1, 1).data[3];
    if (!drawn) {
      // Resizing and painting can happen on different frames. Keep native input usable.
      if (--framesLeft > 0) checkFrame = requestAnimationFrame(activate);
      return;
    }

    const wasFocused = input === document.activeElement;
    row.classList.add('vf-glass-ready');
    host.removeAttribute('aria-hidden');
    host.inert = false;
    if (wasFocused) button.focus({ preventScroll: true });
    canvasSize.disconnect();
  }

  // The upstream canvas starts transparent. Keep the original checkbox until a first frame exists.
  const canvasSize = new MutationObserver(() => {
    framesLeft = 12;
    cancelAnimationFrame(checkFrame);
    checkFrame = requestAnimationFrame(activate);
  });
  if (canvas) {
    canvasSize.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
    checkFrame = requestAnimationFrame(activate);
  }

  input.addEventListener('change', render);

  return {
    render,
    dispose() {
      stopped = true;
      cancelAnimationFrame(checkFrame);
      canvasSize.disconnect();
      input.removeEventListener('change', render);
      const wasFocused = input === document.activeElement || host.contains(document.activeElement);
      root.unmount();
      row.replaceWith(label);
      input.classList.remove('vf-glass-native');
      if (!hadLabelId) labelText.removeAttribute('id');
      if (!hadDescriptionId) description.removeAttribute('id');
      if (wasFocused) input.focus({ preventScroll: true });
    },
  };
}

export function enhanceSettings(app, target, enabled, events) {
  const mounted = new Map();
  const observed = new Map();
  function reset(input, index) {
    mounted.get(input)?.dispose();
    mounted.delete(input);
    if (enabled() && input.closest('details[open]')) {
      const mount = mountSwitch(app, input, target, index, reset);
      if (mount) mounted.set(input, mount);
    }
  }
  const viewport = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const input = entry.target;
      if (!entry.isIntersecting || !observed.has(input) || !input.isConnected) continue;
      const mount = mountSwitch(app, input, target, observed.get(input), reset);
      if (mount) mounted.set(input, mount);
      viewport.unobserve(input);
      observed.delete(input);
    }
  });

  function scan() {
    const candidates = !enabled() ? [] : Array.from(app.querySelectorAll(target));
    const visible = new Set(candidates.filter((input) => input.closest('details[open]')));

    for (const [input, mount] of mounted) {
      if (visible.has(input)) continue;
      mount.dispose();
      mounted.delete(input);
    }
    for (const input of observed.keys()) {
      if (visible.has(input)) continue;
      viewport.unobserve(input);
      observed.delete(input);
    }
    for (const [index, input] of candidates.entries()) {
      if (!visible.has(input) || mounted.has(input) || observed.has(input)) continue;
      viewport.observe(input);
      observed.set(input, index);
    }
  }

  new MutationObserver(scan).observe(app, { childList: true });
  app.addEventListener('toggle', scan, true);
  events.addEventListener('change', scan);
  new MutationObserver(() => {
    for (const mount of mounted.values()) mount.render();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  scan();
}
