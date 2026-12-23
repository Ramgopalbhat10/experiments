/*
 * Two jobs. It answers later visits from its own store, so the game starts without waiting for the network (a new
 * release is fetched quietly while someone plays and is all there the next time). And it adds the headers that let
 * a page share memory between threads, for hosts that cannot be told to send them: the no-GPU renderer needs those.
 */
const STORE = 'rainier', NEXT = 'rainier-next', HERE = new URL('./', self.location).href;
const local = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(self.location.hostname) && !new URL(self.location).searchParams.has('store');   // while working on it, always the latest
const safari = /^((?!chrome|chromium|android|firefox).)*safari/i.test(self.navigator.userAgent);
addEventListener('install', () => skipWaiting());
addEventListener('activate', (e) => e.waitUntil(clients.claim()));

const key = (url) => { const u = new URL(url); u.search = ''; u.hash = ''; return u.href; };
const ours = (url) => url.startsWith(HERE) || /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url);
const name = (url) => (url.startsWith(HERE) ? key(url) : url);
function isolated(r) {
  if (!r || r.type === 'opaque' || r.type === 'opaqueredirect' || r.status === 0) return r;
  const h = new Headers(r.headers);
  h.set('cross-origin-opener-policy', 'same-origin'); h.set('cross-origin-embedder-policy', safari ? 'require-corp' : 'credentialless'); h.set('cross-origin-resource-policy', 'cross-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
addEventListener('fetch', (e) => {
  const q = e.request; if (q.method !== 'GET' || (q.cache === 'only-if-cached' && q.mode !== 'same-origin') || q.headers.has('range') || !ours(q.url)) return;
  e.respondWith((async () => {
    if (!local) { const hit = await (await caches.open(STORE)).match(name(q.url)); if (hit) return isolated(hit); }
    const r = await fetch(q);
    if (!local && r.ok && r.status === 200) { const c = r.clone(); e.waitUntil(caches.open(STORE).then((s) => s.put(name(q.url), c)).catch(() => {})); }   // (a full disk is no reason to fail)
    return isolated(r);
  })());
});

const mark = (r) => [r.headers.get('etag'), r.headers.get('last-modified'), r.headers.get('content-length')].join('|');
/** What was loaded before we were here is stored too; then everything is compared with the server's, and swapped all at once if anything is new. */
async function look(urls) {
  const s = await caches.open(STORE), have = new Set((await s.keys()).map((q) => q.url));
  for (const u of new Set(urls.filter(ours).map(name))) if (!have.has(u)) { const r = await fetch(u).catch(() => null); if (r?.ok) await s.put(u, r); }
  await caches.delete(NEXT); const n = await caches.open(NEXT), fresh = [];
  for (const q of await s.keys()) {
    if (!q.url.startsWith(HERE)) continue;
    const r = await fetch(q.url, { cache: 'no-cache' }).catch(() => null); if (!r) return;             // offline: another time
    if (r.status === 404) { fresh.push([q.url, false]); continue; }
    if (!r.ok) return;
    if (mark(r) !== mark(await s.match(q.url))) { await n.put(q.url, r); fresh.push([q.url, true]); } else r.body?.cancel();
  }
  for (const [u, there] of fresh) { if (there) await s.put(u, await n.match(u)); else await s.delete(u); }
  await caches.delete(NEXT);
}
let looking = null;
addEventListener('message', (e) => { if (e.data?.do === 'look' && !local) e.waitUntil((looking ||= look(e.data.urls).catch(() => {}).finally(() => { looking = null; }))); });
