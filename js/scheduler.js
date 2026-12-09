import { DayStack } from "./daystack.js";
import { checkReminders, closePastDays } from "./reminders.js";
import { tickTimers } from "./run.js";
import { Store } from "./store.js";
import { getOpenRow } from "./swipes.js";
import { render } from "./tasks.js";
import { dateKey } from "./utils.js";

let lastDay = dateKey();
// Перерисовка «извне» (таймер, синхронизация): не посреди анимации стопки, а сразу после неё.
export function safeRender() {
  const wait = DayStack.busyUntil - performance.now();
  clearTimeout(safeRender.t);
  if (wait > 0) { safeRender.t = setTimeout(safeRender, wait + 50); return false; }
  if (!getOpenRow() && !document.querySelector("dialog[open]")) render();
  return true;
}

function minuteTick() {
  if (!Store.data) return;
  if (dateKey() !== lastDay) { lastDay = dateKey(); closePastDays(); }
  // Не перерисовываем, пока открыта кнопка свайпа или окно — иначе всё закроется само.
  safeRender();
  checkReminders();
}

// Таймеры — каждую секунду (только текст), экран и напоминания — раз в 20 секунд
// и при возвращении во вкладку.
setInterval(tickTimers, 1000);
setInterval(minuteTick, 20 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { minuteTick(); tickTimers(); } });
