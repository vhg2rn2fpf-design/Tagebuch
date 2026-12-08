/* Service worker Tagebuch.
 * Онлайн — всегда свежая версия из сети (и она же кладётся в кэш).
 * Офлайн — берём из кэша, поэтому приложение открывается без интернета. */
const CACHE = "tagebuch-202612081046";
const SHELL = [
  "./", "index.html", "style.css", "app.js", "sync.js", "config.js", "vendor/supabase.js", "manifest.json",
  "fonts/inter-cyrillic.woff2", "fonts/inter-latin.woff2", "fonts/righteous-latin.woff2",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png", "icons/favicon-32.png",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req, { cache: "no-store" })
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then(hit => hit || (req.mode === "navigate" ? caches.match("index.html") : undefined)))
  );
});

// Нажатие на уведомление — открыть (или показать) приложение.
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const c of list) if ("focus" in c) return c.focus();
      return self.clients.openWindow("./");
    })
  );
});
