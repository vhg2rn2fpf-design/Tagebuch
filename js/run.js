import { animRate } from "./anim.js";
import { DayStack } from "./daystack.js";
import { FinishDialog } from "./finish-dialog.js";
import { flash, prefersReducedMotion } from "./motion.js";
import { notifyOnce } from "./reminders.js";
import { Store } from "./store.js";
import { EASE, clearOpenRow, closeSwipe, getOpenRow } from "./swipes.js";
import { isDone, render, todayTasks } from "./tasks.js";
import { toast } from "./toast.js";
import { dateKey, formatClock } from "./utils.js";

/* ================= Выполнение: старт, таймер, завершение ================= */

function activeOccurrence() {
  return Store.data.occurrences.find(o => o.status === "started");
}

// Свайп вправо = подтверждение старта; таймер — на длительность из задачи.
export function startTask(taskId, li) {
  const t = Store.getTask(taskId);
  const running = activeOccurrence();
  if (running && running.taskId !== taskId) {
    const rt = Store.getTask(running.taskId);
    toast(`Сначала завершите «${rt ? rt.title : "текущую задачу"}».`);
    if (li) closeSwipe(li);
    return;
  }
  const o = Store.ensureOccurrence(taskId, dateKey());
  Object.assign(o, {
    status: "started",
    startedAt: new Date().toISOString(),   // храним момент старта, а не счётчик
    finishedAt: null,
    timerDuration: t.duration,
  });
  Store.save();
  flash.started = taskId;
  render();
}

export function undoTask(taskId) {
  const o = Store.findOccurrence(taskId, dateKey());
  if (!o) return;
  Object.assign(o, { status: "planned", startedAt: null, finishedAt: null });
  Store.save();
  // Обратная анимация: зачёркивание уходит, галочка «стирается», кружок гаснет, карточка светлеет.
  const row = document.querySelector(`#task-list .task[data-id="${CSS.escape(taskId)}"]`);
  // Строка «День завершён / Свернуть» уходит плавно: гаснет и схлопывается по высоте, карточки поднимаются вместе с ней.
  const bar = document.querySelector("#task-list .day-stack-bar");
  if (bar && !prefersReducedMotion()) {
    const h = bar.offsetHeight, gap = parseFloat(getComputedStyle(bar.parentElement).rowGap) || 0;
    bar.style.overflow = "hidden";
    bar.animate([{ height: h + "px", marginBottom: "0px", opacity: 1 }, { height: "0px", marginBottom: -gap + "px", opacity: 0 }],
      { duration: 360 / animRate(), easing: "cubic-bezier(.32, .72, 0, 1)", fill: "forwards" });
  }
  const after = () => {
    flash.undone = taskId;
    render();
    toast("Задача снова в плане.");
    const nr = document.querySelector(`#task-list .task[data-id="${CSS.escape(taskId)}"] .task-card`);
    if (nr && !prefersReducedMotion()) nr.animate([{ transform: "scale(.98)" }, { transform: "scale(1.01)", offset: .5 }, { transform: "none" }],
      { duration: 320 / animRate(), easing: "ease-out" });
  };
  if (!row || prefersReducedMotion()) return after();
  clearOpenRow(row);
  const r = animRate(), d = 360 / r;
  const card = row.querySelector(".task-card");
  card.style.transition = EASE; card.style.transform = "";       // закрыть свайп
  const title = row.querySelector(".task-title span");
  const status = row.querySelector(".status");
  const path = row.querySelector(".status path");
  if (title) title.animate([{ backgroundSize: "100% 1.5px" }, { backgroundSize: "0% 1.5px" }], { duration: d * .8, easing: "ease-in", fill: "forwards" });
  if (path) path.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: 20 }], { duration: d * .6, easing: "ease-in", fill: "forwards" });
  if (status) status.animate([{ transform: "scale(1)" }, { transform: "scale(.7)", backgroundColor: "transparent", borderColor: "var(--line)" }, { transform: "scale(1)", backgroundColor: "transparent", borderColor: "var(--line)" }],
    { duration: d, delay: d * .3, easing: "ease-in-out", fill: "forwards" });
  let n = 0;
  [...card.children].forEach(x => { n++; x.animate([{ opacity: .7 }, { opacity: 1 }], { duration: d, delay: d * .3, fill: "forwards" }).onfinish = () => { if (--n === 0) after(); }; });
  if (!n) after();
}

// «Завершить»: сначала обязательный вывод, потом (если пусто) комментарий на следующую дату.
export function finishTask(taskId) {
  const o = Store.findOccurrence(taskId, dateKey());
  if (!o || o.status !== "started") return;
  if (getOpenRow()) closeSwipe(getOpenRow());
  FinishDialog.open(taskId);
}

// Напоминание: отметить выполненным одним движением, вывод можно дописать потом в Истории.
export function checkTask(taskId) {
  const o = Store.ensureOccurrence(taskId, dateKey());
  if (o.status === "done") return;
  Object.assign(o, { startedAt: null, timerDuration: null });
  completeTask(taskId, o.conclusion || "");
}

export function completeTask(taskId, conclusion) {
  const o = Store.findOccurrence(taskId, dateKey());
  if (!o) return;
  o.status = "done";
  o.finishedAt = new Date().toISOString();
  o.conclusion = conclusion;
  Store.save();
  flash.done = taskId;
  const tasks = todayTasks();
  const allDone = tasks.every(t => isDone(t, dateKey()));
  if (allDone) {
    // Сначала обычная анимация завершения, потом звезда и сборка в стопку.
    DayStack.holdOpen = true;
    DayStack.save({ expanded: false });
    render();
    DayStack.finale();
  } else render();
}



// Обновляет текст одного таймера: обратный отсчёт, после нуля — «+mm:ss».
export function updateTimerNode(node) {
  const started = new Date(node.dataset.started).getTime();
  const durationMs = Number(node.dataset.duration) * 60000;
  const left = started + durationMs - Date.now();
  const digits = node.querySelector(".timer-digits") || node;
  digits.textContent = left >= 0 ? formatClock(left) : `+${formatClock(left)}`;
  node.classList.toggle("is-over", left < 0);
}

export function tickTimers() {
  if (!Store.data) return;
  document.querySelectorAll(".timer").forEach(updateTimerNode);
  const o = activeOccurrence();
  if (o) {
    const end = new Date(o.startedAt).getTime() + o.timerDuration * 60000;
    if (Date.now() >= end) {
      const t = Store.getTask(o.taskId);
      notifyOnce(`${o.date}|${o.taskId}|timer`, "Время вышло", t ? `«${t.title}» — можно завершать.` : "");
    }
  }
}

