// Select-only ARIA combobox. Focus stays on the button even in the top layer.
// Use the original preference listeners and dispatch once, only on commit.
export function setChoice(button, value) {
  const options = button.nextElementSibling.querySelectorAll('[role=option]');
  for (const option of options) {
    const chosen = option.dataset.value === value;
    option.ariaSelected = String(chosen);
    if (chosen) {
      button.value = value;
      button.firstElementChild.textContent = option.textContent;
    }
  }
}

function choices(app) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  let current;
  function open(button) {
    if (current?.button === button) return current;
    current?.dispose();
    const list = button.nextElementSibling;
    const options = Array.from(list.children);
    const topLayer = typeof list.showPopover === 'function';
    const events = new AbortController();
    const { signal } = events;
    let index = options.findIndex(o => o.ariaSelected === 'true');
    let animation, closing = false;
    let prefix = '', typedAt = 0;
    const indicator = document.createElement('span');
    indicator.ariaHidden = 'true';
    indicator.className = 'vf-option-lens';
    list.prepend(indicator);
    // Only move the menu on browsers without popover support. A marker keeps
    // its place for value updates while the popup is mounted.
    const marker = document.createComment('vf-options');
    if (topLayer) list.setAttribute('popover', 'manual');
    else { list.before(marker); document.body.append(list); }
    list.hidden = false;
    list.inert = false;
    if (topLayer) list.showPopover();
    button.focus({ preventScroll:true });

    function place() {
      const r = button.getBoundingClientRect();
      const viewport = window.visualViewport;
      const width = viewport?.width ?? innerWidth, height = viewport?.height ?? innerHeight;
      const x = viewport?.offsetLeft ?? 0, y = viewport?.offsetTop ?? 0;
      if (r.bottom < y || r.top > y + height || !r.width) return dispose();
      const w = Math.min(width - 20, Math.max(176, r.width));
      const left = Math.max(x + 10, Math.min(r.right - w, x + width - w - 10));
      list.style.width = w + 'px';
      const below = y + height - r.bottom - 16, above = r.top - y - 16;
      const up = below < list.scrollHeight + 2 && above > below;
      list.style.maxHeight = Math.max(48, up ? above : below) + 'px';
      const top = up ? r.top - list.offsetHeight - 6 : r.bottom + 6;
      list.style.left = left + 'px';
      list.style.top = top + 'px';
      list.style.transformOrigin = up ? '50% 100%' : '50% 0';
      return {
        transform: 'translate(' + (r.left - left + (r.width-w)/2) + 'px,' +
          (up ? 6 : -6) + 'px) scale(' + r.width/w + ',.06)',
        opacity:0, borderRadius:'38px',
      };
    }

    function point(i, reveal = true) {
      index = Math.max(0, Math.min(options.length - 1, i));
      const option = options[index];
      button.setAttribute('aria-activedescendant', option.id);
      for (const item of options) item.toggleAttribute('data-pointed', item === option);
      indicator.style.height = option.offsetHeight + 'px';
      indicator.style.transform = 'translateY(' + option.offsetTop + 'px)';
      if (reveal) {
        const bottom = option.offsetTop + option.offsetHeight;
        if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
      }
    }
    function dispose() {
      events.abort();
      animation?.cancel();
      if (topLayer && list.matches(':popover-open')) list.hidePopover();
      if (!topLayer) {
        if (marker.isConnected) marker.replaceWith(list);
        else list.remove();
      }
      list.hidden = true;
      button.ariaExpanded = 'false';
      button.removeAttribute('aria-activedescendant');
      indicator.remove();
      current = null;
    }
    function expand() {
      closing = false;
      list.inert = false;
      button.ariaExpanded = 'true';
      point(options.findIndex(o => o.ariaSelected === 'true'));
      if (animation) {
        animation.onfinish = null;
        animation.playbackRate = 1;
        animation.play();
      }
    }
    function close(commit = false) {
      if (closing) return;
      closing = true;
      list.inert = true;
      button.ariaExpanded = 'false';
      button.removeAttribute('aria-activedescendant');
      const value = options[index].dataset.value;
      if (!animation || reduce.matches || !topLayer) dispose();
      else {
        animation.onfinish = dispose;
        animation.playbackRate = -1.45;
        animation.play();
      }
      if (commit && button.value !== value) {
        setChoice(button, value);
        button.dispatchEvent(new Event('change', { bubbles:true }));
      }
    }
    function key(e) {
      const k = e.key;
      if (k === 'Tab') { close(); return; }
      if (closing) expand();
      if (k === 'Escape') close();
      else if (k === 'Enter' || k === ' ') close(true);
      else if (k === 'Home' || k === 'End') point(k === 'Home' ? 0 : options.length-1);
      else if (k === 'ArrowDown' || k === 'ArrowUp') point(index + (k === 'ArrowDown' ? 1 : -1));
      else if (k.length === 1 && !e.metaKey && !e.ctrlKey) {
        prefix = (performance.now() - typedAt < 650 ? prefix : '') + k.toLowerCase();
        typedAt = performance.now();
        const match = options.findIndex(o => o.textContent.toLowerCase().startsWith(prefix));
        if (match >= 0) point(match);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    }
    const start = place();
    if (!start) return;
    expand();
    if (!reduce.matches && list.animate) {
      animation = list.animate([start,
        { transform:'translate(0,0) scale(.99,1.025)', opacity:1, borderRadius:'20px', offset:.76 },
        { transform:'none', opacity:1, borderRadius:'22px' }
      ], { duration:310, easing:'cubic-bezier(.32,.42,.29,1)', fill:'both' });
    }
    list.addEventListener('pointermove', e => {
      const i = options.indexOf(e.target);
      if (i >= 0 && i !== index && e.pointerType !== 'touch') point(i, false);
    }, { signal });
    list.addEventListener('mousedown', e => e.preventDefault(), { signal });
    list.addEventListener('click', e => {
      const i = options.indexOf(e.target);
      if (i < 0) return;
      point(i);
      button.focus({ preventScroll:true });
      close(true);
    }, { signal });
    const outside = e => {
      if (!button.contains(e.target) && !list.contains(e.target)) close();
    };
    for (const name of ['pointerdown','focusin']) document.addEventListener(name, outside, { capture:true, signal });
    window.addEventListener('blur', dispose, { signal });
    for (const target of [window, window.visualViewport].filter(Boolean)) {
      for (const name of ['scroll','resize']) target.addEventListener(name, () => {
        if (!closing && place()) point(index);
      }, { passive:true, signal });
    }
    reduce.addEventListener('change', dispose, { signal });
    current = { button, dispose, key, toggle:() => closing ? expand() : close() };
    return current;
  }
  app.addEventListener('click', e => {
    const button = e.target.closest('.vf-choice');
    if (!button) return;
    if (current?.button === button) current.toggle();
    else open(button);
  });
  app.addEventListener('keydown', e => {
    const button = e.target.closest('.vf-choice');
    if (!button) return;
    if (current?.button === button) current.key(e);
    else if (['ArrowUp','ArrowDown','Home','End'].includes(e.key)) {
      e.preventDefault();
      const menu = open(button);
      if (e.key === 'Home' || e.key === 'End') menu?.key(e);
    }
  });
  new MutationObserver(() => {
    if (current && (!current.button.isConnected || current.button.closest('[inert],[hidden],details:not([open])'))) current.dispose();
  }).observe(app, { childList:true, subtree:true, attributes:true, attributeFilter:['inert','open','hidden'] });
}

export function mountControls(app) {
  choices(app);
  function paint(range) {
    const progress = (range.valueAsNumber - Number(range.min)) / (Number(range.max) - Number(range.min));
    range.style.setProperty('--vf-level', (progress * 100) + '%');
  }
  const init = () => app.querySelectorAll('input[type=range]').forEach(paint);
  init();
  new MutationObserver(init).observe(app, { childList:true });
  app.addEventListener('input', e => {
    if (e.target.matches('input[type=range]')) paint(e.target);
  });
}
