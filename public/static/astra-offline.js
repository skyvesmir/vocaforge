(function () {
  'use strict';
  if (window.VF_CONFIG?.TESTER || !('serviceWorker' in navigator)) return;

  const workers = navigator.serviceWorker;
  let status, timer;
  function update(state, message) {
    document.documentElement.dataset.vfOffline = state;
    if (!message) return;
    if (!status) {
      status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.className = 'fixed top-2 right-2 z-50 max-w-xs pointer-events-none rounded-lg px-3 py-2 text-sm bg-white text-slate-900 dark:bg-slate-900 dark:text-white shadow-md';
      document.body.append(status);
    }
    status.textContent = message;
    clearTimeout(timer);
    if (state !== 'preparing') timer = setTimeout(() => {
      status.remove();
      status = null;
    }, 5000);
  }

  async function prepare() {
    const existing = await workers.getRegistration('/');
    if (existing?.active) update('ready');
    if (!navigator.onLine) return;
    // A legacy local gateway has no SW endpoint. Show status only after installation starts.
    const registration = await workers.register('/sw.js', { updateViaCache: 'none' });
    let initialWorker;
    function observe() {
      const candidate = registration.installing;
      if (registration.active || !candidate || initialWorker === candidate) return;
      initialWorker = candidate;
      update('preparing', 'オフラインで開けるよう、この端末に準備しています…');
      candidate.addEventListener('statechange', () => {
        if (candidate.state === 'activated') {
          update('ready', 'オフライン起動の準備ができました。学習記録を開くには設定でこの端末を許可してください。');
        }
        if (candidate.state === 'redundant' && !registration.active) {
          update('failed', 'オフラインの準備を完了できませんでした。接続できるときに開き直してください。');
        }
      });
    }
    registration.addEventListener('updatefound', observe);
    observe();
    if (registration.active) update('ready');
  }

  prepare().catch(() => {});
})();
