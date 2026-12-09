import { animRate } from "./anim.js";
import { DayStack } from "./daystack.js";
import { addDemoData } from "./demo.js";
import { goalPath } from "./goals.js";
import { dayTitle, renderHistory, tasksOn } from "./history.js";
import { flash, playBelow, playFlip, prefersReducedMotion, snapshotBelow, snapshotRows } from "./motion.js";
import { updateTimerNode } from "./run.js";
import { Settings } from "./settings.js";
import { Store } from "./store.js";
import { ACTION_LOOK, SWIPE_ACTIONS, attachSwipe, closeSwipe, openSwipe, runSwipeAction } from "./swipes.js";
import { deleteDayWithUndo, openTaskForm } from "./task-form.js";
import { toast } from "./toast.js";
import { activeTasks, addDays, dateKey, el, formatDuration, formatRepeat, hasTimer, toMinutes } from "./utils.js";

/* ================= Экран задач ================= */

const UPCOMING_DAYS = 7;   // сколько следующих дней показывать под сегодняшними задачами

export function todayTasks() {
  return tasksOn(new Date());
}


export function isDone(task, date) {
  const o = Store.findOccurrence(task.id, date);
  return !!o && o.status === "done";
}



function statusOf(t, date) {
  const o = Store.findOccurrence(t.id, date);
  return o ? o.status : "planned";
}

const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.5 4.5 8.5-9.5" pathLength="20"/></svg>';

// Карточка задачи. withSwipe = false для блока «Другие дни» (там только правка).
function taskRow(t, { date, isNext, withSwipe, past = false }) {
  const li = el("li", "task");
  li.dataset.id = t.id;
  li.dataset.date = date;
  const status = withSwipe || past ? statusOf(t, date) : "planned";
  // Завтрашняя карточка: свайп влево — только «Удалить» (этот день).
  const skey = withSwipe && date > dateKey() && status === "planned" ? "future"
    : status === "planned" && !hasTimer(t) ? "reminder" : status;
  if (past) li.classList.add("is-past");
  li.dataset.status = status;
  if (status === "done") li.classList.add("is-done");
  if (status === "started") li.classList.add("is-running");
  if (isNext) li.classList.add("is-next");
  if (withSwipe && flash.done === t.id) li.classList.add("anim-done");
  if (withSwipe && flash.started === t.id) li.classList.add("anim-start");

  // Подложки под карточкой — открываются свайпом.
  if (withSwipe) {
    const action = (cls, ico, label) => {
      const a = el("div", `swipe-action ${cls}`);
      const b = el("button");
      b.type = "button";
      b.tabIndex = -1;
      b.append(el("span", "ico", ico), el("span", null, label));
      b.addEventListener("click", e => { e.stopPropagation(); runSwipeAction(li, cls.split(" ")[1]); });
      a.append(b);
      return a;
    };
    // lead — слева (открывается свайпом вправо), trail — справа (свайпом влево).
    const acts = SWIPE_ACTIONS[skey] || {};
    if (acts.lead) li.append(action(`lead ${acts.lead}`, ...ACTION_LOOK[acts.lead]));
    if (acts.trail) li.append(action(`trail ${acts.trail}`, ...ACTION_LOOK[acts.trail]));
  }

  const card = el("div", "task-card");
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label",
    `${t.title}, ${t.startTime}. ` +
    (status === "planned" ? (hasTimer(t) ? "Стрелка вправо — начать, Delete — удалить. " : "Стрелка вправо — отметить выполненной, Delete — удалить. ") : status === "started" ? "Стрелка влево — завершить. " : "Выполнено. ") +
    (status === "done" ? "Enter — посмотреть вывод." : "Enter — изменить."));

  const statusNode = el("span", "status");
  if (status === "done") statusNode.innerHTML = CHECK_SVG;
  if (status === "started") statusNode.append(el("span", "status-dot"));
  card.append(statusNode);

  const body = el("div", "task-body");
  const title = el("p", "task-title");
  title.append(el("span", null, t.title));
  body.append(title);
  const meta = el("p", "task-meta");
  meta.append(el("span", null, formatRepeat(t)));
  if (hasTimer(t)) meta.append(el("span", null, formatDuration(t.duration)));
  if (t.remindBefore) meta.append(el("span", null, Settings.data.emoji ? `🔔 ${t.remindBefore} мин` : `напомнит за ${t.remindBefore} мин`));
  const goals = (t.goalIds || []).map(id => Store.getGoal(id)).filter(Boolean);
  if (goals.length) {
    const gs = el("span", "task-goal", goals[0].title + (goals.length > 1 ? ` +${goals.length - 1}` : ""));
    gs.title = goals.map(g => goalPath(g.id)).join("\n");
    meta.append(gs);
  }
  body.append(meta);
  {
    const o = Store.findOccurrence(t.id, date);
    // Вывод на главном экране не показываем (карточка меняла высоту и дёргалась) — он есть в истории и по нажатию.
    const note = status !== "done" && o && o.comment ? [Settings.data.emoji ? "💬 " : "Заметка: ", o.comment] : null;
    if (note) {
      const p = el("p", "task-note");
      p.append(el("span", "lbl", note[0]), document.createTextNode(note[1]));
      body.append(p);
    }
  }
  if (past && status === "skipped") body.append(el("p", "task-meta", "пропущено"));
  card.append(body);

  const side = el("div", "task-side");
  if (status === "started") {
    const o = Store.findOccurrence(t.id, date);
    const timer = el("span", "timer");
    timer.dataset.started = o.startedAt;
    timer.dataset.duration = String(o.timerDuration);
    timer.append(el("span", "timer-digits"));
    updateTimerNode(timer);
    side.append(timer, el("span", "timer-sub", `с ${new Date(o.startedAt).toTimeString().slice(0, 5)}`));
  } else {
    side.append(el("span", "task-time", t.startTime));
  }
  card.append(side);
  li.append(card);

  card.addEventListener("click", () => {
    if (li.dataset.justSwiped) return;            // клик после свайпа не открывает форму
    if (li.classList.contains("is-open")) { closeSwipe(li); return; }
    if (status === "done") openDoneView(t.id, date);
    else if (!past) openTaskForm(t.id);
  });
  card.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (status === "done") openDoneView(t.id, date); else if (!past) openTaskForm(t.id); }
    if (!withSwipe) return;
    const acts = SWIPE_ACTIONS[skey] || {};
    if (e.key === "ArrowRight" && acts.lead) openSwipe(li, "right");
    if (e.key === "ArrowLeft" && acts.trail) openSwipe(li, "left");
    if (e.key === "Escape") closeSwipe(li);
    if ((e.key === "Delete" || e.key === "Backspace") && status === "planned") deleteDayWithUndo(t.id, date);
  });
  if (withSwipe) attachSwipe(li, card, skey);
  return li;
}



export function render() {
  const date = dateKey();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  document.getElementById("today-date").textContent =
    now.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });

  const list = document.getElementById("task-list");
  const animate = (flash.added || flash.done || flash.started || flash.undone) && !prefersReducedMotion();
  const before = animate ? snapshotRows(list) : null;
  const belowBefore = animate ? snapshotBelow() : null;
  const tasks = todayTasks();
  const next = tasks.find(t => statusOf(t, date) === "planned" && toMinutes(t.startTime) >= nowMin);

  list.replaceChildren();
  if (tasks.length === 0) {
    const empty = el("li", "empty");
    empty.append(el("p", null, activeTasks().length
      ? "На сегодня задач нет."
      : "Задач пока нет. Добавьте первую."));
    if (!activeTasks().length) {
      const demo = el("button", "link-btn", "Добавить примеры задач");
      demo.type = "button";
      demo.addEventListener("click", addDemoData);
      empty.append(demo);
    }
    list.append(empty);
  }
  // День завершён: все сегодняшние задачи выполнены — собираем их в одну стопку (если не раскрыта).
  const dayDone = tasks.length > 0 && tasks.every(t => isDone(t, date));
  const ds = DayStack.state();
  document.getElementById("view-tasks").classList.toggle("is-day-done", dayDone);
  if (dayDone && !ds.expanded && !DayStack.holdOpen) {
    const stackNode = DayStack.node(tasks, date);
    list.append(stackNode);
    DayStack.applyReveal(stackNode);
  } else {
    if (dayDone && !DayStack.holdOpen) list.append(DayStack.collapseRow());
    for (const t of tasks) {
      list.append(taskRow(t, { date, isNext: next && next.id === t.id, withSwipe: true }));
    }
  }


  const doneCount = tasks.filter(t => isDone(t, date)).length;
  document.getElementById("progress").textContent =
    tasks.length ? `${doneCount} из ${tasks.length} выполнено` : "";

  // Под сегодняшними — завтра, в самом низу — вчера.
  const upcoming = document.getElementById("upcoming");
  // Заголовок «Завтра» меняет размер/цвет, когда день закрыт или снова открыт — плавно, а не скачком.
  const oldHead = upcoming.querySelector(".is-tomorrow .up-head");
  const oldHeadStyle = oldHead ? (({ fontSize, color }) => ({ fontSize, color }))(getComputedStyle(oldHead)) : null;
  upcoming.replaceChildren();
  const daySection = (key, rows, cls) => {
    const sec = el("section", `up-day ${cls}`);
    const [title, sub] = dayTitle(key);
    const h = el("h2", "up-head", title);
    if (sub) h.append(el("span", "h-sub", ` · ${sub}`));
    const ul = el("ul", "task-list");
    ul.append(...rows);
    sec.append(h, ul);
    upcoming.append(sec);
  };
  const tomorrow = addDays(now, 1), tKey = dateKey(tomorrow);
  const tTasks = tasksOn(tomorrow);
  if (tTasks.length) daySection(tKey, tTasks.map(t => taskRow(t, { date: tKey, isNext: false, withSwipe: true })), "is-tomorrow");
  const yKey = dateKey(addDays(now, -1));
  const yRows = Store.data.occurrences
    .filter(o => o.date === yKey && (o.status === "done" || o.status === "skipped") && Store.getTask(o.taskId))
    .map(o => Store.getTask(o.taskId))
    .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  if (yRows.length) daySection(yKey, yRows.map(t => taskRow(t, { date: yKey, isNext: false, withSwipe: false, past: true })), "is-yesterday");

  if (before) { playFlip(list, before, flash.added); playBelow(belowBefore, !!flash.added); }
  const newHead = upcoming.querySelector(".is-tomorrow .up-head");
  if (oldHeadStyle && newHead && !prefersReducedMotion()) {
    const cs = getComputedStyle(newHead);
    if (cs.fontSize !== oldHeadStyle.fontSize || cs.color !== oldHeadStyle.color)
      newHead.animate([oldHeadStyle, { fontSize: cs.fontSize, color: cs.color }], { duration: 380 / animRate(), easing: "cubic-bezier(.32, .72, 0, 1)" });
  }
  if (!document.getElementById("view-history").hidden) renderHistory();
  flash.added = flash.done = flash.started = flash.undone = null;
}

// Выполненная задача: только просмотр — вывод и комментарий, без редактирования.
function finishedMeta(o) {
  if (!o.finishedAt) return "";
  if (!o.startedAt) return `отмечено в ${new Date(o.finishedAt).toTimeString().slice(0, 5)}`;
  const mins = Math.max(1, Math.round((new Date(o.finishedAt) - new Date(o.startedAt)) / 60000));
  const f = new Date(o.finishedAt);
  return `готово в ${String(f.getHours()).padStart(2, "0")}:${String(f.getMinutes()).padStart(2, "0")} · заняло ${formatDuration(mins)}`;
}

// editable: в истории вывод и комментарий можно поправить, на экране задач — только просмотр.
export function openDoneView(taskId, date, editable = false) {
  const t = Store.getTask(taskId), o = Store.findOccurrence(taskId, date);
  if (!t || !o) return;
  // editable = открыто из истории: там же можно удалить запись за этот день.
  const fromHistory = editable;
  if (o.status !== "done") editable = false;          // пропущенный день — только посмотреть или удалить
  const vd = document.getElementById("view-delete");
  vd.hidden = !fromHistory;
  vd.onclick = () => { dlg.close(); deleteDayWithUndo(taskId, date); };
  const dlg = document.getElementById("view-dialog");
  document.getElementById("view-title").textContent = t.title;
  const [day] = dayTitle(date);
  document.getElementById("view-note").textContent = `${day} · ${o.status === "done" ? finishedMeta(o) || "выполнено" : "пропущено"}`;
  const body = document.getElementById("view-body");
  body.replaceChildren();
  const fields = {};
  const block = (key, label, text) => {
    const b = el("div", "view-block");
    b.append(el("span", "view-label", label));
    if (editable) {
      const ta = el("textarea", "view-edit");
      ta.rows = key === "conclusion" ? 4 : 2;
      ta.maxLength = key === "conclusion" ? 2000 : 1000;
      ta.value = text;
      fields[key] = ta;
      b.append(ta);
    } else b.append(el("p", null, text || "—"));
    body.append(b);
  };
  if (o.status === "done") block("conclusion", "Вывод", o.conclusion);
  if (editable || o.comment) block("comment", "Комментарий на эту дату", o.comment);
  const err = el("p", "form-error");
  if (editable) body.append(err);
  document.getElementById("view-save").hidden = !editable;
  document.getElementById("view-close").textContent = editable ? "Отмена" : "Закрыть";
  document.getElementById("view-close").classList.toggle("primary", !editable);
  document.getElementById("view-save").onclick = e => {
    e.preventDefault();
    const c = fields.conclusion.value.trim();
    if (!c && o.startedAt) { err.textContent = "Вывод не может быть пустым."; fields.conclusion.focus(); return; }
    o.conclusion = c;
    o.comment = fields.comment.value.trim();
    Store.save();
    dlg.close();
    render();
    renderHistory();
    toast("Сохранено.");
  };
  dlg.showModal();
  document.getElementById("view-title").focus({ preventScroll: true });
}
