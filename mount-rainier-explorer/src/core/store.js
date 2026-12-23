/* The page's side of sw.js: later visits from the browser's own store, and shared memory where the host doesn't allow it by itself. */
const can = 'serviceWorker' in navigator && globalThis.isSecureContext && window.top === window;
const here = can ? navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url) + (new URLSearchParams(location.search).has('store') ? '?store' : '')).catch(() => null) : null;

/** Threads need a page that is cut off from others; sw.js sees to that, from the first reload on. True: reloading. */
export async function isolate() {
  if (!can || globalThis.crossOriginIsolated || typeof SharedArrayBuffer !== 'undefined') return false;
  let n = 1; try { n = +(sessionStorage.getItem('isolate') || 0); if (n < 1) sessionStorage.setItem('isolate', n + 1); } catch { return false; }
  if (n >= 1 || !(await here)) return false;
  const c = navigator.serviceWorker;
  if (!c.controller) await Promise.race([new Promise((r) => c.addEventListener('controllerchange', r, { once: true })), new Promise((r) => setTimeout(r, 2500))]);
  if (!c.controller) return false;
  location.reload(); return true;
}

/** Once the game runs: store what it took to get here, and see quietly whether there is anything newer. */
export async function keep(more = []) {
  if (!(await here)) return;
  const sw = (await navigator.serviceWorker.ready).active, urls = [location.href, ...performance.getEntriesByType('resource').map((r) => r.name), ...more.map((u) => new URL(u, location.href).href)];
  sw?.postMessage({ do: 'look', urls });
}
