// The chart already exposes the full series as its accessible description.
// Keep one stop per chart. Touch, hover and arrow keys inspect a single day.
function charts(app) {
  let tip, plot, column;
  function hide() {
    tip?.remove();
    column?.removeAttribute('data-inspect');
    tip = plot = column = null;
  }
  function show(item) {
    if (!item || column === item) return;
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'vf-tip';
      tip.role = 'status';
      tip.setAttribute('data-glass-skip','');
      document.body.append(tip);
    }
    column?.removeAttribute('data-inspect');
    column = item;
    plot = item.parentElement;
    item.setAttribute('data-inspect','');
    tip.textContent = item.dataset.day;
    const r = item.getBoundingClientRect();
    tip.style.left = Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,r.left+(r.width-tip.offsetWidth)/2))+'px';
    tip.style.top = (r.top > tip.offsetHeight + 12 ? r.top-tip.offsetHeight-6 : r.bottom+6)+'px';
  }
  app.addEventListener('pointerover', e => show(e.target.closest('[data-day]')));
  app.addEventListener('click', e => show(e.target.closest('[data-day]')));
  app.addEventListener('pointerout', e => {
    if (plot && e.pointerType !== 'touch' && !plot.contains(e.relatedTarget)) hide();
  });
  app.addEventListener('focusin', e => {
    if (e.target.matches('.vs-plot') && e.target !== plot) show(e.target.lastElementChild);
  });
  app.addEventListener('focusout', e => { if (e.target === plot) hide(); });
  document.addEventListener('pointerdown', e => { if (plot && !plot.contains(e.target)) hide(); },true);
  window.addEventListener('scroll', hide, { passive:true });
  window.addEventListener('resize', hide);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') hide();
    if (!e.target.matches?.('.vs-plot')) return;
    const pos = column || e.target.lastElementChild;
    const next = { ArrowLeft:pos.previousElementSibling, ArrowRight:pos.nextElementSibling,
      Home:e.target.firstElementChild, End:e.target.lastElementChild };
    if (Object.hasOwn(next,e.key)) {
      e.preventDefault();
      show(next[e.key] || pos);
    }
  });
  new MutationObserver(hide).observe(app,{childList:true});
}

// Use the same modal stack as word details. It shields quiz shortcuts and
// restores the opener even if the menu was invoked with Shift+F10.
function context(app) {
  document.addEventListener('contextmenu', e => {
    const target = e.target;
    if (!target.closest?.('#app,[role=dialog]')) return;
    e.preventDefault();
    const choice = target.closest('.vf-choice');
    if (choice) { choice.click(); return; }
    if (target.closest('.vf-context,.vf-options')) return;
    const field = target.closest('input:not([readonly]):is([type=text],[type=search],:not([type]))');
    const row = target.closest('[data-detail]');
    const link = target.closest('a[href]');
    const word = target.closest('.vf-word') || row?.querySelector('.font-bold');
    const selection = field ? field.value.slice(field.selectionStart,field.selectionEnd) : String(window.getSelection());
    const copy = selection || word?.firstChild?.textContent || link?.href || field?.value;
    if (!copy && !row && !field) return;
    const opener = target.closest('button,input,a,[tabindex]') || document.activeElement;
    const shell = document.createElement('div');
    shell.className = 'vf-context-layer';
    const menu = document.createElement('div');
    menu.className = 'vf-context';
    shell.append(menu);
    function add(label, run) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = label;
      item.onclick = async () => {
        close();
        try { await run(); }
        catch { window.__VFApp.dialog('クリップボードを利用できません。端末のコピー・貼り付け操作をお試しください。'); }
      };
      menu.append(item);
    }
    if (row) add('語彙の詳細', () => row.click());
    if (copy) add(selection ? 'コピー' : word ? '見出し語をコピー' : link ? 'リンクをコピー' : 'コピー',
      () => navigator.clipboard.writeText(copy));
    if (field) {
      add('すべて選択', () => field.select());
      add('貼り付け', async () => {
        const text = await navigator.clipboard.readText();
        if (!field.isConnected || field !== document.activeElement || field.disabled || field.readOnly) return;
        field.setRangeText(text, field.selectionStart, field.selectionEnd,'end');
        field.dispatchEvent(new Event('input', { bubbles:true }));
      });
    }
    document.body.append(shell);
    const rect = target.getBoundingClientRect();
    const x = e.clientX || rect.left, y = e.clientY || rect.bottom;
    menu.style.left = Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px';
    menu.style.top = Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+'px';
    const close = window.__attachModal(shell,null,'操作',{opener});
    menu.firstElementChild.focus({ preventScroll:true });
    menu.onkeydown = event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        (event.key === 'ArrowDown' ? event.target.nextElementSibling || menu.firstElementChild :
          event.target.previousElementSibling || menu.lastElementChild).focus();
      }
    };
  });
}

export function mountOverlays(app) {
  charts(app);
  context(app);
}
