const CACHE_NAME = "monk-shell-v2";
const OFFLINE_URL = "/offline.html";
const APP_SHELL = ["/", OFFLINE_URL];

// Only public, query-free pages may be cached as navigations. Authentication,
// invitation, support-reference and other parameterized URLs are always network-only.
const CACHEABLE_NAVIGATION_PATHS = new Set([
  "/",
  "/about",
  "/documentation",
  "/updates",
  "/faq",
  "/campus",
  "/business",
  "/directory",
  "/contact",
  "/privacy",
  "/terms",
  "/cookies",
  "/refunds",
  "/disclaimer",
  "/security",
  "/accessibility",
]);

function normalizedPath(pathname) {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "");
  return pathname || "/";
}

function isCacheableNavigation(url) {
  return url.origin === self.location.origin &&
    url.search === "" &&
    CACHEABLE_NAVIGATION_PATHS.has(normalizedPath(url.pathname));
}

function responseMayBeCached(response) {
  const directives = (response.headers.get("cache-control") || "").toLowerCase();
  const forbidden = directives.split(",").some(directive => {
    const value = directive.trim();
    return /^(?:no-store|private|no-cache)(?:\s*=|$)/.test(value) || /^(?:s-maxage|max-age)\s*=\s*["']?0+["']?$/.test(value);
  });
  return !forbidden && (response.headers.get("vary") || "").trim() !== "*";
}

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  // Bumping the cache name removes old navigation entries, including any auth
  // callback/reset URLs accidentally stored by the previous service worker.
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith("monk-shell-") && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;

  const url = new URL(request.url);
  if (request.mode === "navigate") {
    const cacheable = isCacheableNavigation(url);
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response?.ok && cacheable && responseMayBeCached(response)) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        // Never look up a parameterized URL in Cache Storage: auth codes and
        // invitation tokens must not be replayed from an old navigation entry.
        if (cacheable) {
          const cachedPage = await caches.match(request);
          if (cachedPage) return cachedPage;
          const appShell = await caches.match("/");
          if (appShell) return appShell;
        }
        return (await caches.match(OFFLINE_URL)) || new Response("You are offline.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
    })());
    return;
  }

  // Query-bearing asset URLs are not part of the immutable public asset graph;
  // never cache them because query strings may carry temporary signed values.
  if (url.search === "" && (url.pathname.startsWith("/assets/") || url.pathname === "/favicon.svg" || url.pathname === "/manifest.webmanifest")) {
    event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response?.ok && responseMayBeCached(response)) {
        const copy = response.clone();
        void caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    })));
  }
});
