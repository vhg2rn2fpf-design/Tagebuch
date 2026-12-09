import { formatDateHuman } from "./finish-dialog.js";
import { Settings } from "./settings.js";
import { Store } from "./store.js";

export const STORAGE_KEY = "planner.v1";
export const DAY_NAMES = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const DAY_NAMES_FULL = ["воскресенье", "понедельник", "вторник", "среду", "четверг", "пятницу", "субботу"];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // пн…вс


/* ================= Утилиты ================= */

export function occId(taskId, date) { return `${taskId}|${date}`; }

export function uid() {
  return (crypto.randomUUID && crypto.randomUUID()) ||
    Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export function dateKey(d = new Date()) {
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Время начала задачи сегодня как Date.
export function startDate(task, base = new Date()) {
  const [h, m] = task.startTime.split(":").map(Number);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m);
}

// 01:05 / 1:02:03
export function formatClock(ms) {
  const total = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), sec = total % 60;
  const p = n => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

const _minutes = new Map();
export function toMinutes(hhmm) {
  let v = _minutes.get(hhmm);
  if (v === undefined) {
    const [h, m] = String(hhmm).split(":").map(Number);
    v = h * 60 + m;
    _minutes.set(hhmm, v);
  }
  return v;
}

export function formatRepeat(t) {
  return t.once ? `разово, ${parseDateKey(t.once).toLocaleDateString("ru-RU", { day: "numeric", month: "short" })}` : formatDays(t.repeatDays);
}

function formatDays(days) {
  if (days.length === 7) return "каждый день";
  const weekdays = [1, 2, 3, 4, 5];
  if (days.length === 5 && weekdays.every(d => days.includes(d))) return "по будням";
  if (days.length === 2 && days.includes(6) && days.includes(0)) return "по выходным";
  return WEEK_ORDER.filter(d => days.includes(d)).map(d => DAY_NAMES[d]).join(", ");
}

// Эмодзи в карточках можно выключить в настройках (💡 у фактов остаётся всегда).
export const emo = (e, text) => (Settings.data.emoji ? `${e} ${text}` : text);

function formatReminder(min) {
  return min > 0 ? emo("🔔", `за ${min} мин`) : "без напоминания";
}

// Задача с таймером — та, у которой задана длительность. Без неё задача — просто напоминание:
// свайп вправо сразу отмечает её выполненной (без таймера и без окна вывода).
export const hasTimer = t => Number(t && t.duration) > 0;

export function formatDuration(min) {
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

// Бывает ли задача в этот день: разовая — только в свою дату, остальные — по дням недели.
// skipDates — дни, убранные по одному; deletedFrom — задача удалена целиком с этой даты (прошлое остаётся в истории).
export function occursOn(task, d) {
  const key = dateKey(d);
  if (task.deletedFrom && key >= task.deletedFrom) return false;
  if (task.skipDates && task.skipDates.includes(key)) return false;
  return task.once ? task.once === key : task.repeatDays.includes(d.getDay());
}

// Задача не удалена целиком — её показываем в списках (цели, пустой экран).
export function isActive(t) { return !t.deletedFrom; }
export function activeTasks() { return Store.data.tasks.filter(isActive); }

// Ближайший день недели (начиная с завтра), когда задача повторяется.
export function nextDayName(task) {
  if (task.once) return formatDateHuman(parseDateKey(task.once));
  const today = new Date().getDay();
  for (let i = 1; i <= 7; i++) {
    const d = (today + i) % 7;
    if (task.repeatDays.includes(d)) return i === 1 ? "завтра" : `в ${DAY_NAMES_FULL[d]}`;
  }
  return "";
}

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
