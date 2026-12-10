/* Service worker Tagebuch.
 * Онлайн — всегда свежая версия из сети (и она же кладётся в кэш).
 * Офлайн — берём из кэша, поэтому приложение открывается без интернета. */
const CACHE = "tagebuch-202612101400";
const SHELL = [
  "./", "index.html", "style.css", "js/account.js", "js/admin.js", "js/anim.js", "js/daystack.js", "js/demo.js", "js/dialogs.js", "js/facts.js", "js/finish-dialog.js", "js/goals.js", "js/history.js", "js/main.js", "js/motion.js", "js/page-cal.js", "js/page.js", "js/pwa.js", "js/reminders.js", "js/run.js", "js/scheduler.js", "js/search.js", "js/settings.js", "js/store.js", "js/swipes.js", "js/sync.js", "js/task-form.js", "js/tasks.js", "js/timepicker.js", "js/toast.js", "js/utils.js", "js/views.js", "config.js", "vendor/supabase.js", "manifest.json",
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

// Сеть в приоритете, но не дольше 2 секунд: при слабом сигнале открываем сохранённую копию,
// а свежая версия, когда дойдёт, всё равно попадёт в кэш и откроется в следующий раз.
const NET_TIMEOUT = 2000;
let slowUntil = 0;            // сеть только что не успела — остальные файлы этой загрузки сразу из кэша
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const fromCache = () => caches.match(req, { ignoreSearch: true })
    .then(hit => hit || (req.mode === "navigate" ? caches.match("index.html") : undefined));
  const net = fetch(req, { cache: "no-store" }).then(res => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy));
    }
    return res;
  });
  e.waitUntil(net.catch(() => {}));                 // дать догрузиться в кэш даже после ответа из кэша
  e.respondWith(new Promise(resolve => {
    let done = false;
    const give = r => { if (!done && r) { done = true; resolve(r); } };
    const wait = Date.now() < slowUntil ? 0 : NET_TIMEOUT;
    const timer = setTimeout(() => fromCache().then(hit => {
      if (hit) slowUntil = Date.now() + 10000;
      give(hit);
    }), wait);
    net.then(res => { clearTimeout(timer); give(res); })
      .catch(() => { clearTimeout(timer); fromCache().then(hit => { if (hit) give(hit); else { done = true; resolve(Response.error()); } }); });
  }));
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
