const CACHE_NAME = "xsave-shell-v19";
const SHELL_ASSETS = [
  "/",
  "/static/app.css?v=19",
  "/static/app.js?v=19",
  "/static/icons/icon.svg",
  "/static/icons/apple-touch-icon.png",
  "/static/icons/icon-192.png",
  "/static/icons/icon-512.png",
  "/manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/cdn-cgi/")
  ) {
    return;
  }

  // 1) 页面导航请求（/）：Stale-While-Revalidate（同步调用 waitUntil，100% 兼容 iOS WebKit）
  if (req.mode === "navigate" || url.pathname === "/") {
    const updateCache = fetch(req)
      .then((resp) => {
        if (resp && resp.ok) {
          const copy = resp.clone();
          return caches.open(CACHE_NAME).then((cache) => cache.put("/", copy)).then(() => resp);
        }
        return resp;
      })
      .catch(() => null);

    // 必须在 fetch 事件同步 tick 内调用 waitUntil，避免 Safari 抛出 InvalidStateError
    event.waitUntil(updateCache);

    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = (await cache.match("/")) || (await cache.match(req));
        if (cached) {
          return cached;
        }
        const netResp = await updateCache;
        return netResp || new Response("离线且暂无缓存", { status: 503 });
      })
    );
    return;
  }

  // 2) 静态资源（CSS / JS / 图标）：Cache-First —— 直接命中手机本地缓存，0ms 响应
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) {
        return cached;
      }
      const resp = await fetch(req);
      if (resp && resp.ok) {
        cache.put(req, resp.clone());
      }
      return resp;
    })
  );
});
