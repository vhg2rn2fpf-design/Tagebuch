import { Settings } from "./settings.js";
import { Store } from "./store.js";
import { todayTasks } from "./tasks.js";
import { addDays, dateKey, hasTimer, occursOn, parseDateKey, startDate } from "./utils.js";

/* ================= Полночь: незавершённое → «пропущено» ================= */

// Закрывает все дни после lastClosedDate до вчера включительно.
// Задачи, которые в тот день не были выполнены (не начаты или не завершены), — «пропущено».
export function closePastDays() {
  const today = dateKey();
  let day = addDays(parseDateKey(Store.data.lastClosedDate), 1);
  let changed = false;
  for (let i = 0; i < 366 && dateKey(day) < today; i++, day = addDays(day, 1)) {
    const key = dateKey(day);
    for (const t of Store.data.tasks) {
      if (!occursOn(t, day)) continue;
      const o = Store.ensureOccurrence(t.id, key);
      if (o.status !== "done" && o.status !== "skipped") o.status = "skipped";
      changed = true;
    }
    Store.data.lastClosedDate = key;
  }
  // Подчищаем отметки о показанных напоминаниях за прошлые дни.
  for (const k of Object.keys(Store.data.notified)) {
    if (k.slice(0, 10) < today) { delete Store.data.notified[k]; changed = true; }
  }
  if (changed || Store.data.lastClosedDate !== dateKey(addDays(new Date(), -1))) {
    Store.data.lastClosedDate = dateKey(addDays(new Date(), -1));
    Store.save();
  }
}

/* ================= Напоминания (пока приложение открыто) ================= */


// Показывает напоминание один раз за ключ: системное уведомление, если разрешено,
// и всегда — баннер внутри приложения.
export function notifyOnce(key, title, body) {
  if (Store.data.notified[key]) return;
  Store.data.notified[key] = true;
  Store.save();

  if (Settings.data.notifications && "Notification" in window && Notification.permission === "granted") {
    // Через service worker — так уведомления работают и в установленном приложении на iPhone.
    const opts = { body, tag: key, icon: "icons/icon-192.png", badge: "icons/icon-192.png" };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then(r => r.showNotification(title, opts)).catch(() => {});
    } else {
      try { new Notification(title, opts); } catch (e) { /* iOS вне PWA */ }
    }
  }
  showBanner(title, body);
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}

function showBanner(title, body) {
  const banner = document.getElementById("banner");
  banner.querySelector(".banner-title").textContent = title;
  banner.querySelector(".banner-body").textContent = body;
  banner.hidden = false;
}

export function checkReminders() {
  const now = Date.now();
  const date = dateKey();
  for (const t of todayTasks()) {
    const o = Store.findOccurrence(t.id, date);
    if (o && o.status !== "planned") continue;
    const start = startDate(t).getTime();
    // Не напоминаем о задачах, чьё начало прошло больше 30 минут назад (например, открыли приложение поздно).
    if (now > start + 30 * 60000) continue;
    if (t.remindBefore > 0 && now >= start - t.remindBefore * 60000 && now < start) {
      const left = Math.max(1, Math.ceil((start - now) / 60000));
      notifyOnce(`${date}|${t.id}|before`, `Через ${left} мин: ${t.title}`, `Начало в ${t.startTime}.`);
    }
    if (now >= start) {
      if (hasTimer(t)) notifyOnce(`${date}|${t.id}|start`, `Пора начинать: ${t.title}`, "Откройте задачу и нажмите «Начать».");
      else notifyOnce(`${date}|${t.id}|start`, `Пора: ${t.title}`, "Сделали? Свайп вправо — отметить выполненным.");
    }
  }
}

