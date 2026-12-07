/* AL-QAVI offline service worker — installed only on PCs set up in Trade › Offline Setup.
 * Keeps a copy of the app's pages and files so alqavitraders.com opens with no internet.
 *   /_next/static/*  (files never change — their names carry a hash): copy first
 *   pages (HTML) and other app files: the server first; its copy if it can't be reached
 * The API (/api/) and media are NOT handled here — the app's offline layer does that. */
const VERSION = 'alqavi-offline-v1';
const STATIC = VERSION + '-static';
const PAGES = VERSION + '-pages';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const k of await caches.keys()) if (!k.startsWith(VERSION)) await caches.delete(k);
        await self.clients.claim();
    })());
});

const pageKey = (url) => url.origin + url.pathname;   // a page's copy, whatever its ?query

async function fromNetworkFirst(request, cacheName, key) {
    const cache = await caches.open(cacheName);
    try {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), 8000);
        const res = await fetch(request, { signal: ctl.signal });
        clearTimeout(t);
        if (res.ok && res.type === 'basic') cache.put(key, res.clone());
        return res;
    } catch (e) {
        const hit = await cache.match(key);
        if (hit) return hit;
        throw e;
    }
}

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/media/') || url.pathname.startsWith('/django-admin')) return;

    if (url.pathname.startsWith('/_next/static/')) {
        event.respondWith((async () => {
            const cache = await caches.open(STATIC);
            const hit = await cache.match(req.url);
            if (hit) return hit;
            const res = await fetch(req);
            if (res.ok) cache.put(req.url, res.clone());
            return res;
        })());
        return;
    }

    const isPage = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
    const isRsc = req.headers.get('RSC') === '1' || url.searchParams.has('_rsc');
    if (isRsc) {
        // Next.js page data for in-app navigation: offline, fail fast so Next does a full page load (served below).
        event.respondWith(fetch(req).catch(() => Response.error()));
        return;
    }
    if (isPage) {
        event.respondWith(fromNetworkFirst(req, PAGES, pageKey(url)).catch(async () => {
            const cache = await caches.open(PAGES);
            // An offline invoice print opened under /admin/trade/invoice/off-…
            if (url.pathname.startsWith('/admin/trade/invoice/')) {
                const p = await cache.match(url.origin + '/admin/trade/offline-invoice');
                if (p) return p;
            }
            return (await cache.match(url.origin + '/admin/trade/offline')) ||
                new Response('<h2 style="font-family:sans-serif;padding:24px">No internet, and this page was not saved on this PC. Open Sale Invoice or Receipt Voucher.</h2>',
                    { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }));
        return;
    }
    // Other app files (fonts, icons, images under /images, /brand …)
    event.respondWith(fromNetworkFirst(req, STATIC, req.url));
});

// The setup page asks for the main pages to be saved now.
self.addEventListener('message', (event) => {
    const d = event.data || {};
    if (d.type !== 'warm' || !Array.isArray(d.pages)) return;
    event.waitUntil((async () => {
        const pages = await caches.open(PAGES), statics = await caches.open(STATIC);
        let done = 0;
        for (const p of d.pages) {
            try {
                const res = await fetch(p, { credentials: 'same-origin', headers: { accept: 'text/html' } });
                if (!res.ok) continue;
                const html = await res.clone().text();
                await pages.put(new URL(p, self.location.origin).origin + new URL(p, self.location.origin).pathname, res);
                const files = Array.from(new Set((html.match(/\/_next\/static\/[^"'\\)\s]+/g) || [])));
                for (const f of files) {
                    if (await statics.match(self.location.origin + f)) continue;
                    try { const r = await fetch(f); if (r.ok) await statics.put(self.location.origin + f, r); } catch (e) { /* skip */ }
                }
                done++;
            } catch (e) { /* skip */ }
        }
        for (const f of (Array.isArray(d.files) ? d.files : [])) {
            try { const r = await fetch(f); if (r.ok) await statics.put(new URL(f, self.location.origin).href, r); } catch (e) { /* skip */ }
        }
        if (event.source) event.source.postMessage({ type: 'warmed', done, total: d.pages.length });
    })());
});
