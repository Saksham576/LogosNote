const { buildId, assets } = self.__LOGOSNOTE_BUILD__ || { buildId: "dev", assets: [] };
const CACHE_NAME = `logosnote-${buildId}`;
const STATIC_ASSETS = ["/", "/manifest.json", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/new-note.png", ...assets];

self.addEventListener("install", event => {
    event.waitUntil(caches.open(CACHE_NAME)
        .then(cache => cache.addAll(STATIC_ASSETS))
        .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
    event.waitUntil(caches.keys()
        .then(names => Promise.all(names
            .filter(name => name.startsWith("logosnote-") && name !== CACHE_NAME)
            .map(name => caches.delete(name))))
        .then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== "GET" || !["http:", "https:"].includes(url.protocol) ||
        url.origin !== self.location.origin || /\/(api|v1)(\/|$)/.test(url.pathname) ||
        request.headers.has("range") || request.headers.has("authorization")) return;

    event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
    let response;
    try {
        response = await fetch(request);
    } catch {
        try {
            const cache = await caches.open(CACHE_NAME);
            const cached = await cache.match(request);
            if (cached) return cached;
            if (request.mode === "navigate") {
                const home = await cache.match("/");
                if (home) return home;
            }
        } catch {
            // Cache Storage can be unavailable in private browsing.
        }
        return new Response("Offline", { status: 503 });
    }

    if (response.ok && response.status === 200 && response.type === "basic" &&
        !response.redirected && !/no-store/i.test(response.headers.get("cache-control") || "")) {
        try {
            const cache = await caches.open(CACHE_NAME);
            await cache.put(request, response.clone());
        } catch {
            // A cache write failure must not hide a successful network response.
        }
    }
    return response;
}
