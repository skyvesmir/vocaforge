// Keep the React and WebGL code out of the home and study routes.
const app = document.querySelector('#app');
const target = 'input[type="checkbox"]:is([data-runes-toggle], [data-karo-toggle], [data-kb-toggle])';

if (app && 'IntersectionObserver' in window && 'inert' in HTMLElement.prototype) {
  function loadOnSettings() {
    if (!app.querySelector(target)) return;
    routeObserver.disconnect();
    import('./settings.jsx').then(({ enhanceSettings }) => enhanceSettings(app, target)).catch((error) => {
      console.warn('Liquid Glass settings could not load', error);
    });
  }

  const routeObserver = new MutationObserver(loadOnSettings);
  routeObserver.observe(app, { childList: true });
  loadOnSettings();
}
