/* M90 · The Broken Vale offline cache (docs/m90-plan.md §2.2, P1-09). Static file; no telemetry; it fetches only same-scope files the game
 * itself uses. Cache name = 'bv90:' + scope path + ':' + build tag (sw.js?b=<main chunk name>), so production, every /test/mXX/ build and every
 * build version get separate caches; activate deletes only this scope's other builds. Requests outside the scope, cross-origin, non-GET,
 * Range, or under scope + 'test/' or 'diag/' are never answered here (they go to the network untouched).
 * M97 · SW97 (docs/m97-plan.md §2.1), only when registered with &v=97 (?old97pkg registers the plain M90 URL → the M90 path below, unchanged):
 *  - cache 'bv97:' + scope + ':' + build; activate also purges this scope's legacy 'bv90:' caches;
 *  - network-first / cache-fallback for navigations and every non-hashed file; content-hashed assets/<name>-<hash>.<ext> stay cache-first (immutable);
 *  - any URL with a 'diag' query parameter is never answered or cached (plus test/ and diag/ paths, cross-origin, non-GET, Range, as M90);
 *  - on a loopback host (localhost, *.localhost, 127.x, ::1, 0.0.0.0) the worker answers nothing unless registered with &qa=1 (QA ?sw90).
 * M192 · v97 only (the M90 path is unchanged): install also reads the build's precache-manifest.json (tools/m192-sw-precache.mjs, written by every
 *  non-diag vite build) and precaches every runtime file it lists into this build's cache, so a hosted PWA plays offline after one online install,
 *  including areas never visited. "required" files go in with cache.addAll (falling back to one-by-one if that rejects); "optional" files are
 *  fetched one by one, 6 at a time; any missing / failed file is skipped and install never fails. A manifest that is absent, invalid, or written
 *  for a different build tag is ignored (old behaviour: index + runtime caching). In-scope only, never cross-origin, test/ or diag/.
 *  Versioned cleanup: cache name carries the build tag; activate still deletes this scope's other builds (and legacy bv90 caches). */
'use strict';
const SCOPE = new URL(self.registration.scope);
const SWQ = new URL(self.location.href).searchParams;
const BUILD = (SWQ.get('b') || 'nobuild').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64) || 'nobuild';
const V97 = SWQ.get('v') === '97'; // M97
const LEGACY90 = 'bv90:' + SCOPE.pathname + ':'; // M97 · purged on a v97 activate
const PREFIX = (V97 ? 'bv97:' : 'bv90:') + SCOPE.pathname + ':';
const CACHE = PREFIX + BUILD;
const SKIP = /^(?:test|diag)\//;
const HASHED97 = /^assets\/[^/]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/; // M97 · Vite content-hashed output
function loopback97(h) { h = String(h || '').toLowerCase().replace(/^\[|\]$/g, ''); return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '0.0.0.0' || /^127(?:\.\d{1,3}){3}$/.test(h); }
const BYPASS97 = V97 && SWQ.get('qa') !== '1' && loopback97(self.location.hostname); // M97 · dev/test ports never see a caching worker
function inScope(u) { return u.origin === SCOPE.origin && u.pathname.startsWith(SCOPE.pathname) && !SKIP.test(u.pathname.slice(SCOPE.pathname.length)) && !(V97 && u.searchParams.has('diag')); }
function cacheable(r) { return !!r && r.status === 200 && r.type === 'basic'; }
function isIndex(u) { return u.pathname === SCOPE.pathname || u.pathname === SCOPE.pathname + 'index.html'; }
function hashed97(u) { return HASHED97.test(u.pathname.slice(SCOPE.pathname.length)); }
const MANIFEST192 = 'precache-manifest.json'; // M192
function abs192(a) { const o = []; for (const s of (Array.isArray(a) ? a : []).slice(0, 4000)) { let u; try { u = new URL(String(s), SCOPE.href); } catch (_) { continue; } u.hash = ''; u.search = ''; if (inScope(u) && u.href !== SCOPE.href && !o.includes(u.href)) o.push(u.href); } return o; }
async function full192(c) { // M192 · install-time full precache from the build manifest; resolves (never rejects) with the number of files stored
  let m = null;
  try { const r = await fetch(new Request(new URL(MANIFEST192 + '?b=' + encodeURIComponent(BUILD), SCOPE.href).href, { cache: 'no-cache' })); if (cacheable(r)) m = await r.json(); } catch (_) { return 0; }
  if (!m || m.v !== 1 || !Array.isArray(m.required) || !Array.isArray(m.optional) || (BUILD !== 'nobuild' && m.build !== BUILD)) return 0;
  const req = abs192(m.required); const opt = abs192(m.optional).filter((h) => !req.includes(h)); let n = 0;
  const one = async (h) => { try { const r = await fetch(new Request(h, { cache: 'no-cache' })); if (cacheable(r)) { await c.put(h, r); n++; } } catch (_) { /* missing or offline: skip */ } };
  let bulk = false;
  if (req.length && typeof c.addAll === 'function') { try { await c.addAll(req.map((h) => new Request(h, { cache: 'no-cache' }))); n += req.length; bulk = true; } catch (_) { bulk = false; } }
  if (!bulk) for (let i = 0; i < req.length; i += 6) await Promise.all(req.slice(i, i + 6).map(one));
  for (let i = 0; i < opt.length; i += 6) await Promise.all(opt.slice(i, i + 6).map(one));
  return n;
}
self.addEventListener('install', (e) => {
  if (BYPASS97) { e.waitUntil(self.skipWaiting()); return; }
  e.waitUntil(caches.open(CACHE).then((c) => fetch(new Request(SCOPE.href, { cache: 'reload' })).then((r) => (cacheable(r) ? c.put(SCOPE.href, r) : undefined)).catch(() => undefined).then(() => (V97 ? full192(c) : 0))).catch(() => undefined).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => (k.startsWith(PREFIX) && k !== CACHE) || (V97 && k.startsWith(LEGACY90))).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (BYPASS97) return;
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  let u; try { u = new URL(req.url); } catch (_) { return; }
  if (!inScope(u)) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => {
      if (cacheable(r) && isIndex(u)) { const cp = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(SCOPE.href, cp)).catch(() => undefined)); }
      return r;
    }, () => caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true }).then((m) => m || c.match(SCOPE.href))).then((m) => m || Response.error())));
    return;
  }
  if (V97 && !hashed97(u)) { // M97 · network-first, cache fallback
    e.respondWith(fetch(req).then((r) => {
      if (cacheable(r)) { const cp = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(req, cp)).catch(() => undefined)); }
      return r;
    }, () => caches.open(CACHE).then((c) => c.match(req)).then((m) => m || Response.error())));
    return;
  }
  e.respondWith(caches.open(CACHE).then((c) => c.match(req).then((hit) => hit || fetch(req).then((r) => {
    if (cacheable(r)) { const cp = r.clone(); e.waitUntil(c.put(req, cp).catch(() => undefined)); }
    return r;
  }))));
});
async function precache(urls) {
  const c = await caches.open(CACHE); const list = [];
  if (BYPASS97) return 0;
  for (const s of urls.slice(0, 300)) { let u; try { u = new URL(String(s), SCOPE.href); } catch (_) { continue; } u.hash = ''; if (inScope(u) && !list.includes(u.href)) list.push(u.href); }
  for (let i = 0; i < list.length; i += 4) {
    await Promise.all(list.slice(i, i + 4).map(async (h) => { try { if (await c.match(h)) return; const r = await fetch(h, { cache: 'force-cache' }); if (cacheable(r)) await c.put(h, r); } catch (_) { /* offline or gone: skip */ } }));
  }
  return (await c.keys()).length;
}
self.addEventListener('message', (e) => {
  const d = e.data || {}; const port = e.ports && e.ports[0];
  if (d.t === 'precache' && Array.isArray(d.urls)) e.waitUntil(precache(d.urls).then((n) => { if (port) port.postMessage({ t: 'precached', n, cache: CACHE }); }));
  else if (d.t === 'status' && port) e.waitUntil(caches.open(CACHE).then((c) => c.keys()).then((ks) => port.postMessage({ t: 'status', n: ks.length, cache: CACHE })));
});
