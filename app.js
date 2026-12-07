// Ежедневник — этап 2: данные в localStorage, форма задачи, задачи на сегодня.
"use strict";

/* ================= Модель данных (ТЗ, раздел 3) =================
 * Task:       { id, title, repeatDays: [0..6] (0 = вс, как Date.getDay),
 *               startTime: "HH:MM", remindBefore: мин, duration: мин, goalId | null }
 * Occurrence: { id, taskId, date: "YYYY-MM-DD",
 *               status: "planned" | "started" | "done" | "skipped",
 *               startedAt, finishedAt (ISO | null), timerDuration (мин),
 *               conclusion, comment }
 * Goal:       { id, title, parentId | null, comment }
 *
 * Служебные поля: data.lastClosedDate — последний день, закрытый «в полночь»;
 * data.notified — { "дата|taskId|тип": true } — какие напоминания уже показаны.
 */

const STORAGE_KEY = "planner.v1";
const DAY_NAMES = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const DAY_NAMES_FULL = ["воскресенье", "понедельник", "вторник", "среду", "четверг", "пятницу", "субботу"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // пн…вс

/* ================= Хранилище ================= */

const Store = {
  data: null,

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      this.data = raw ? JSON.parse(raw) : null;
    } catch (e) {
      console.error("Не удалось прочитать данные", e);
      this.data = null;
    }
    if (!this.data || this.data.version !== 1) {
      this.data = { version: 1, tasks: [], occurrences: [], goals: [] };
    }
    this.data.notified ||= {};
    this.data.lastClosedDate ||= dateKey(addDays(new Date(), -1));
  },

  save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
  },

  // --- задачи ---
  getTask(id) { return this.data.tasks.find(t => t.id === id); },

  upsertTask(task) {
    const i = this.data.tasks.findIndex(t => t.id === task.id);
    if (i >= 0) this.data.tasks[i] = task; else this.data.tasks.push(task);
    this.save();
  },

  deleteTask(id) {
    this.data.tasks = this.data.tasks.filter(t => t.id !== id);
    this.data.occurrences = this.data.occurrences.filter(o => o.taskId !== id);
    this.save();
  },

  // --- выполнения за дату ---
  findOccurrence(taskId, date) {
    return this.data.occurrences.find(o => o.taskId === taskId && o.date === date);
  },

  // Возвращает выполнение за дату, создавая его при первом обращении.
  ensureOccurrence(taskId, date) {
    let o = this.findOccurrence(taskId, date);
    if (!o) {
      const task = this.getTask(taskId);
      o = {
        id: uid(), taskId, date, status: "planned",
        startedAt: null, finishedAt: null,
        timerDuration: task ? task.duration : null,
        conclusion: "", comment: "",
      };
      this.data.occurrences.push(o);
    }
    return o;
  },

  // --- цели ---
  getGoal(id) { return this.data.goals.find(g => g.id === id); },
};

/* ================= Утилиты ================= */

function uid() {
  return (crypto.randomUUID && crypto.randomUUID()) ||
    Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function dateKey(d = new Date()) {
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Время начала задачи сегодня как Date.
function startDate(task, base = new Date()) {
  const [h, m] = task.startTime.split(":").map(Number);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m);
}

// 01:05 / 1:02:03
function formatClock(ms) {
  const total = Math.floor(Math.abs(ms) / 1000);
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), sec = total % 60;
  const p = n => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function formatDays(days) {
  if (days.length === 7) return "каждый день";
  const weekdays = [1, 2, 3, 4, 5];
  if (days.length === 5 && weekdays.every(d => days.includes(d))) return "по будням";
  if (days.length === 2 && days.includes(6) && days.includes(0)) return "по выходным";
  return WEEK_ORDER.filter(d => days.includes(d)).map(d => DAY_NAMES[d]).join(", ");
}

function formatReminder(min) {
  return min > 0 ? `🔔 за ${min} мин` : "без напоминания";
}

function formatDuration(min) {
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

// Ближайший день недели (начиная с завтра), когда задача повторяется.
function nextDayName(task) {
  const today = new Date().getDay();
  for (let i = 1; i <= 7; i++) {
    const d = (today + i) % 7;
    if (task.repeatDays.includes(d)) return i === 1 ? "завтра" : `в ${DAY_NAMES_FULL[d]}`;
  }
  return "";
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* ================= Экран задач ================= */

function todayTasks() {
  const day = new Date().getDay();
  return Store.data.tasks
    .filter(t => t.repeatDays.includes(day))
    .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
}

function otherTasks() {
  const day = new Date().getDay();
  return Store.data.tasks
    .filter(t => !t.repeatDays.includes(day))
    .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
}

function isDone(task, date) {
  const o = Store.findOccurrence(task.id, date);
  return !!o && o.status === "done";
}

// Правая часть строки: «Начать» → таймер + «Завершить» → галочка.
function taskActions(t, date, li) {
  const o = Store.findOccurrence(t.id, date);
  const status = o ? o.status : "planned";
  const box = el("div", "task-actions");

  if (status === "started") {
    li.classList.add("is-running");
    const timer = el("span", "timer");
    timer.dataset.started = o.startedAt;
    timer.dataset.duration = String(o.timerDuration);
    timer.append(el("span", "timer-dot"), el("span", "timer-digits"));
    updateTimerNode(timer);
    const finish = el("button", "btn small primary finish");
    finish.type = "button";
    finish.setAttribute("aria-label", "Завершить");
    // Буквы по отдельности — чтобы слово «вырисовывалось» при старте.
    [..."Завершить"].forEach((ch, i) => {
      const l = el("span", "letter", ch);
      l.style.setProperty("--i", i);
      l.setAttribute("aria-hidden", "true");
      finish.append(l);
    });
    finish.addEventListener("click", () => finishTask(t.id, finish));
    box.append(timer, finish);
  } else if (status === "done") {
    const btn = el("button", "check");
    btn.type = "button";
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.5 4.5 8.5-9.5" pathLength="20"/></svg>';
    if (flash.fromW) btn.style.setProperty("--from-w", flash.fromW + "px");
    btn.setAttribute("aria-pressed", "true");
    btn.setAttribute("aria-label", `Выполнено: ${t.title}. Нажмите дважды, чтобы вернуть в план`);
    btn.addEventListener("click", () => {
      // Отмена отметки в два нажатия, чтобы не снять галочку случайно.
      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        toast("Нажмите ещё раз, чтобы вернуть задачу в план.");
        setTimeout(() => { btn.dataset.armed = ""; }, 3000);
        return;
      }
      Object.assign(o, { status: "planned", startedAt: null, finishedAt: null });
      Store.save();
      render();
    });
    box.append(btn);
  } else {
    const start = el("button", "btn small", "Начать");
    start.type = "button";
    start.addEventListener("click", () => openStartDialog(t.id));
    box.append(start);
  }
  return box;
}

// Одноразовые анимации: какую строку подсветить при следующей отрисовке.
const flash = { added: null, done: null, started: null, fromW: null };

// FLIP: запоминаем положение строк до перерисовки…
function snapshotRows(list) {
  const map = new Map();
  list.querySelectorAll(".task[data-id]").forEach(r => map.set(r.dataset.id, r.getBoundingClientRect()));
  return map;
}

// …и после перерисовки плавно переводим их из старого положения в новое.
// Новая задача появляется у верхнего края списка и «спускается» на своё место.
function playFlip(list, before, addedId) {
  const listTop = list.getBoundingClientRect().top;
  const easing = "cubic-bezier(.3, .8, .3, 1)";
  let addedRow = null, travel = 0;
  if (addedId) {
    addedRow = list.querySelector(`.task[data-id="${CSS.escape(addedId)}"]`);
    if (addedRow) travel = addedRow.getBoundingClientRect().top - listTop;
  }
  const duration = Math.min(900, 450 + travel * 0.6);

  list.querySelectorAll(".task[data-id]").forEach(row => {
    if (row === addedRow) return;
    const old = before.get(row.dataset.id);
    if (!old) return;
    const now = row.getBoundingClientRect();
    const dy = old.top - now.top;
    const frames = [];
    if (dy) frames.push({ transform: `translateY(${dy}px)` }, { transform: "none" });
    if (frames.length) row.animate(frames, { duration, easing });
    if (Math.abs(old.height - now.height) > 1) {
      row.animate([{ height: old.height + "px", overflow: "hidden" }, { height: now.height + "px", overflow: "hidden" }],
        { duration: 350, easing });
    }
  });

  if (addedRow) {
    addedRow.classList.add("is-flying");
    const a = addedRow.animate([
      { transform: `translateY(${-travel - 12}px) scale(.97)`, opacity: 0, offset: 0 },
      { transform: `translateY(${-travel}px) scale(1)`, opacity: 1, offset: travel ? .25 : 1 },
      { transform: "none", opacity: 1, offset: 1 },
    ], { duration: travel ? duration + 150 : 350, easing });
    a.onfinish = a.oncancel = () => addedRow.classList.remove("is-flying");
  }
}

function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function taskRow(t, { date, isNext, withCheck }) {
  const li = el("li", "task");
  li.dataset.id = t.id;
  if (withCheck && flash.done === t.id) li.classList.add("anim-done");
  if (withCheck && flash.started === t.id) li.classList.add("anim-start");
  const done = withCheck && isDone(t, date);
  if (done) li.classList.add("is-done");
  if (isNext) li.classList.add("is-next");

  const open = el("button", "task-open");
  open.type = "button";
  open.setAttribute("aria-label", `Изменить задачу: ${t.title}`);
  open.addEventListener("click", () => openTaskForm(t.id));

  open.append(el("span", "task-time", t.startTime));
  const body = el("div", "task-body");
  const title = el("p", "task-title");
  title.append(el("span", null, t.title));
  body.append(title);
  const meta = el("p", "task-meta");
  meta.append(
    el("span", null, formatDays(t.repeatDays)),
    el("span", null, formatDuration(t.duration)),
    el("span", null, formatReminder(t.remindBefore)),
  );
  const goal = t.goalId && Store.getGoal(t.goalId);
  if (goal) meta.append(el("span", "task-goal", goal.title));
  body.append(meta);
  open.append(body);
  li.append(open);

  if (withCheck) li.append(taskActions(t, date, li));
  return li;
}

function render() {
  const date = dateKey();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  document.getElementById("today-date").textContent =
    now.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });

  const list = document.getElementById("task-list");
  const animate = (flash.added || flash.done || flash.started) && !prefersReducedMotion();
  const before = animate ? snapshotRows(list) : null;
  const tasks = todayTasks();
  const statusOf = t => (Store.findOccurrence(t.id, date) || { status: "planned" }).status;
  const next = tasks.find(t => statusOf(t) === "planned" && toMinutes(t.startTime) >= nowMin);

  list.replaceChildren();
  if (tasks.length === 0) {
    const empty = el("li", "empty");
    empty.append(el("p", null, Store.data.tasks.length
      ? "На сегодня задач нет."
      : "Задач пока нет. Добавьте первую."));
    if (!Store.data.tasks.length) {
      const demo = el("button", "link-btn", "Добавить примеры задач");
      demo.type = "button";
      demo.addEventListener("click", addDemoData);
      empty.append(demo);
    }
    list.append(empty);
  }
  for (const t of tasks) {
    list.append(taskRow(t, { date, isNext: next && next.id === t.id, withCheck: true }));
  }


  const doneCount = tasks.filter(t => isDone(t, date)).length;
  document.getElementById("progress").textContent =
    tasks.length ? `${doneCount} из ${tasks.length} выполнено` : "";

  // Задачи других дней — свёрнутым блоком, чтобы их можно было найти и изменить.
  const others = otherTasks();
  const section = document.getElementById("other-days");
  section.hidden = others.length === 0;
  document.getElementById("other-count").textContent = others.length;
  const otherList = document.getElementById("other-list");
  otherList.replaceChildren(...others.map(t => taskRow(t, { date, isNext: false, withCheck: false })));
  if (before) playFlip(list, before, flash.added);
  flash.added = flash.done = flash.started = flash.fromW = null;
}

/* ================= Форма задачи ================= */

const form = document.getElementById("task-form");
const dialog = document.getElementById("task-dialog");
const F = form.elements; // поля формы по name (form.title конфликтует с атрибутом title)

function fillSelect(select, values, format) {
  select.replaceChildren(...values.map(v => {
    const o = el("option", null, format(v));
    o.value = String(v);
    return o;
  }));
}

function setupForm() {
  // Дни недели — чекбоксы-«чипы» в порядке пн…вс.
  const daysBox = document.getElementById("days");
  for (const d of WEEK_ORDER) {
    const label = el("label", "chip");
    const input = el("input");
    input.type = "checkbox";
    input.name = "day";
    input.value = String(d);
    label.append(input, el("span", null, DAY_NAMES[d]));
    input.addEventListener("change", e => { if (e.isTrusted) input.nextElementSibling.style.removeProperty("--d"); });
    daysBox.append(label);
  }

  const step5 = (from, to) => Array.from({ length: (to - from) / 5 + 1 }, (_, i) => from + i * 5);
  fillSelect(F.remindBefore, step5(0, 120), v => (v ? `за ${v} мин` : "не напоминать"));
  fillSelect(F.duration, step5(5, 240), formatDuration);

  document.querySelectorAll("[data-preset]").forEach(btn => {
    btn.addEventListener("click", () => {
      const preset = { all: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekend: [6, 0] }[btn.dataset.preset];
      // Лёгкая «волна» от середины недели к краям.
      form.querySelectorAll("input[name=day]").forEach((i, idx) => {
        i.nextElementSibling.style.setProperty("--d", `${Math.abs(idx - 3) * 30}ms`);
        i.checked = preset.includes(Number(i.value));
      });
    });
  });

  form.addEventListener("submit", onSubmit);
  document.getElementById("cancel-btn").addEventListener("click", () => dialog.close());
  document.getElementById("delete-btn").addEventListener("click", onDelete);
  document.getElementById("add-btn").addEventListener("click", () => openTaskForm(null));
}

function openTaskForm(taskId) {
  const t = taskId ? Store.getTask(taskId) : null;
  form.reset();
  document.getElementById("form-error").textContent = "";
  document.getElementById("dialog-title").textContent = t ? "Изменить задачу" : "Новая задача";
  document.getElementById("delete-btn").hidden = !t;

  F.taskId.value = t ? t.id : "";
  F.title.value = t ? t.title : "";
  F.startTime.value = t ? t.startTime : "09:00";
  F.remindBefore.value = String(t ? t.remindBefore : 10);
  F.duration.value = String(t ? t.duration : 30);
  const days = t ? t.repeatDays : [new Date().getDay()];
  form.querySelectorAll("input[name=day]").forEach(i => { i.checked = days.includes(Number(i.value)); });

  // Цели: список появится, когда будут цели (этап 6).
  const goals = Store.data.goals;
  document.getElementById("goal-field").hidden = goals.length === 0;
  fillSelect(F.goalId, ["", ...goals.map(g => g.id)], id => (id ? Store.getGoal(id).title : "без цели"));
  F.goalId.value = t && t.goalId ? t.goalId : "";

  dialog.showModal();
  TimePicker.set(F.startTime.value);
  if (!t) F.title.focus();
}

function onSubmit(e) {
  e.preventDefault();
  const error = document.getElementById("form-error");
  const title = F.title.value.trim();
  const repeatDays = [...form.querySelectorAll("input[name=day]:checked")].map(i => Number(i.value));

  if (!title) { error.textContent = "Введите название задачи."; F.title.focus(); return; }
  if (!repeatDays.length) { error.textContent = "Выберите хотя бы один день недели."; return; }
  if (!F.startTime.value) { error.textContent = "Укажите время начала."; return; }

  const existing = F.taskId.value && Store.getTask(F.taskId.value);
  const task = {
    id: existing ? existing.id : uid(),
    title,
    repeatDays: repeatDays.sort((a, b) => a - b),
    startTime: F.startTime.value,
    remindBefore: Number(F.remindBefore.value),
    duration: Number(F.duration.value),
    goalId: F.goalId.value || null,
  };
  Store.upsertTask(task);
  if (!existing) flash.added = task.id;
  dialog.close();
  render();

  if (!task.repeatDays.includes(new Date().getDay())) {
    toast(`Сохранено. Задача появится ${nextDayName(task)}.`);
  }
}

function onDelete() {
  const id = F.taskId.value;
  const t = id && Store.getTask(id);
  if (!t) return;
  // Удаление в два нажатия вместо системного confirm().
  const btn = document.getElementById("delete-btn");
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1";
    btn.textContent = "Точно удалить?";
    setTimeout(() => { btn.dataset.armed = ""; btn.textContent = "Удалить"; }, 3000);
    return;
  }
  btn.dataset.armed = ""; btn.textContent = "Удалить";
  dialog.close();
  // Сначала строка плавно схлопывается, потом удаляем данные и перерисовываем.
  const row = document.querySelector(`.task[data-id="${CSS.escape(id)}"]`);
  const remove = () => { Store.deleteTask(id); render(); toast("Задача удалена."); };
  if (row && !prefersReducedMotion()) {
    row.style.height = row.offsetHeight + "px";
    row.classList.add("anim-out");
    row.addEventListener("animationend", remove, { once: true });
  } else {
    remove();
  }
}

/* ================= Барабан выбора времени ================= */

const TimePicker = {
  hours: Array.from({ length: 24 }, (_, i) => i),
  minutes: Array.from({ length: 12 }, (_, i) => i * 5),

  setup() {
    this.root = document.getElementById("time-picker");
    this.wheels = {
      h: this.build(this.root.querySelector('[data-unit="h"]'), this.hours),
      m: this.build(this.root.querySelector('[data-unit="m"]'), this.minutes),
    };
  },

  build(node, values) {
    const items = values.map(v => {
      const it = el("div", "wheel-item", String(v).padStart(2, "0"));
      it.setAttribute("role", "option");
      it.addEventListener("click", () => this.scrollTo(wheel, values.indexOf(v), true));
      node.append(it);
      return it;
    });
    const wheel = { node, values, items, index: 0 };
    const itemH = () => items[0].offsetHeight || 36;

    let raf = 0, settle = 0;
    node.addEventListener("scroll", () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => this.paint(wheel));
      clearTimeout(settle);
      settle = setTimeout(() => this.commit(wheel), 90);
    }, { passive: true });

    node.addEventListener("keydown", e => {
      const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -3, PageDown: 3 }[e.key];
      if (!step) return;
      e.preventDefault();
      this.scrollTo(wheel, Math.max(0, Math.min(values.length - 1, wheel.index + step)), true);
    });
    wheel.itemH = itemH;
    return wheel;
  },

  // Объём: элементы дальше от центра поворачиваются и бледнеют, как у барабана.
  paint(wheel) {
    const h = wheel.itemH();
    const center = wheel.node.scrollTop / h;
    wheel.items.forEach((it, i) => {
      const d = i - center;
      if (Math.abs(d) > 3) { it.style.transform = ""; return; }
      it.style.transform = `rotateX(${d * -18}deg) scale(${1 - Math.abs(d) * 0.06})`;
      it.style.opacity = String(1 - Math.min(Math.abs(d), 3) * 0.22);
    });
    const idx = Math.round(center);
    wheel.items.forEach((it, i) => it.classList.toggle("is-selected", i === idx));
  },

  commit(wheel) {
    const idx = Math.max(0, Math.min(wheel.values.length - 1, Math.round(wheel.node.scrollTop / wheel.itemH())));
    if (idx !== wheel.index && navigator.vibrate) navigator.vibrate(4);
    wheel.index = idx;
    const p = n => String(n).padStart(2, "0");
    F.startTime.value = `${p(this.hours[this.wheels.h.index])}:${p(this.minutes[this.wheels.m.index])}`;
    wheel.items.forEach((it, i) => it.setAttribute("aria-selected", String(i === idx)));
  },

  scrollTo(wheel, idx, smooth) {
    wheel.index = idx;
    wheel.node.scrollTo({ top: idx * wheel.itemH(), behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto" });
    if (!smooth) { this.paint(wheel); this.commit(wheel); }
  },

  set(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    this.scrollTo(this.wheels.h, h, false);
    // Минуты округляем до шага 5.
    this.scrollTo(this.wheels.m, Math.round(m / 5) % 12, false);
  },
};

/* ================= Выполнение: старт, таймер, завершение ================= */

const startDialog = document.getElementById("start-dialog");
const startForm = document.getElementById("start-form");

function activeOccurrence() {
  return Store.data.occurrences.find(o => o.status === "started");
}

function openStartDialog(taskId) {
  const t = Store.getTask(taskId);
  const running = activeOccurrence();
  if (running && running.taskId !== taskId) {
    const rt = Store.getTask(running.taskId);
    toast(`Сначала завершите «${rt ? rt.title : "текущую задачу"}».`);
    return;
  }
  startForm.elements.taskId.value = taskId;
  document.getElementById("start-title").textContent = `Начать «${t.title}»?`;

  const diff = Math.round((startDate(t) - new Date()) / 60000);
  document.getElementById("start-note").textContent =
    diff > 0 ? `По плану начало в ${t.startTime}, это через ${formatDuration(diff)}.`
    : diff < 0 ? `По плану начало было в ${t.startTime}.`
    : `Время начала: ${t.startTime}.`;
  startForm.elements.duration.value = String(t.duration);
  startDialog.showModal();
}

function setupStartDialog() {
  const step5 = Array.from({ length: 48 }, (_, i) => 5 + i * 5);
  fillSelect(startForm.elements.duration, step5, v => `таймер на ${formatDuration(v)}`);
  document.getElementById("start-cancel").addEventListener("click", () => startDialog.close());
  startForm.addEventListener("submit", e => {
    e.preventDefault();
    const taskId = startForm.elements.taskId.value;
    const o = Store.ensureOccurrence(taskId, dateKey());
    Object.assign(o, {
      status: "started",
      startedAt: new Date().toISOString(),   // храним момент старта, а не счётчик
      finishedAt: null,
      timerDuration: Number(startForm.elements.duration.value),
    });
    Store.save();
    flash.started = taskId;
    startDialog.close();
    render();
  });
}

function finishTask(taskId, button) {
  const o = Store.findOccurrence(taskId, dateKey());
  if (!o || o.status !== "started") return;
  if (button) flash.fromW = button.offsetWidth;
  o.status = "done";
  o.finishedAt = new Date().toISOString();
  Store.save();
  flash.done = taskId;
  render();
  // Этап 4: здесь появится запрос «вывода» и комментария на следующую дату.
}

// Обновляет текст одного таймера: обратный отсчёт, после нуля — «+mm:ss».
function updateTimerNode(node) {
  const started = new Date(node.dataset.started).getTime();
  const durationMs = Number(node.dataset.duration) * 60000;
  const left = started + durationMs - Date.now();
  const digits = node.querySelector(".timer-digits") || node;
  digits.textContent = left >= 0 ? formatClock(left) : `+${formatClock(left)}`;
  node.classList.toggle("is-over", left < 0);
}

function tickTimers() {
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

/* ================= Полночь: незавершённое → «пропущено» ================= */

// Закрывает все дни после lastClosedDate до вчера включительно.
// Задачи, которые в тот день не были выполнены (не начаты или не завершены), — «пропущено».
function closePastDays() {
  const today = dateKey();
  let day = addDays(parseDateKey(Store.data.lastClosedDate), 1);
  let changed = false;
  for (let i = 0; i < 366 && dateKey(day) < today; i++, day = addDays(day, 1)) {
    const key = dateKey(day);
    for (const t of Store.data.tasks) {
      if (!t.repeatDays.includes(day.getDay())) continue;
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
function notifyOnce(key, title, body) {
  if (Store.data.notified[key]) return;
  Store.data.notified[key] = true;
  Store.save();

  if (Settings.data.notifications && "Notification" in window && Notification.permission === "granted") {
    try { new Notification(title, { body, tag: key }); } catch (e) { /* iOS вне PWA */ }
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

function checkReminders() {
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
      notifyOnce(`${date}|${t.id}|start`, `Пора начинать: ${t.title}`, "Откройте задачу и нажмите «Начать».");
    }
  }
}

/* ================= Настройки ================= */

const LIGHT_SHADES = [
  { id: "light",  name: "Светло-серый", bg: "#f6f5f2", card: "#ffffff" },
  { id: "gray",   name: "Серый",        bg: "#e4e4e8", card: "#f4f4f6" },
  { id: "pastel", name: "Пастельный",   bg: "pastel",  card: "#ffffff" },
  { id: "white",  name: "Белый",        bg: "#ffffff", card: "#ffffff" },
];
const DARK_SHADES = [
  { id: "gray",  name: "Серый",        bg: "#2c2c30", card: "#3a3a3f" },
  { id: "dark",  name: "Тёмно-серый",  bg: "#1c1c1e", card: "#2a2a2d" },
  { id: "black", name: "Чёрный",       bg: "#000000", card: "#141416" },
];
const ACCENTS = [
  ["Синий", "#2f6fed"], ["Фиолетовый", "#7b5cf0"], ["Розовый", "#e0529c"],
  ["Красный", "#e5484d"], ["Оранжевый", "#f07c2b"], ["Жёлтый", "#e8b100"],
  ["Зелёный", "#2e9e5b"], ["Бирюзовый", "#12a5a0"], ["Графит", "#5f6b7a"],
];

const Settings = {
  KEY: "planner.settings",
  data: null,
  defaults: { mode: "auto", lightShade: "light", darkShade: "dark", accent: "#2f6fed", notifications: false },

  load() {
    try { this.data = { ...this.defaults, ...JSON.parse(localStorage.getItem(this.KEY) || "{}") }; }
    catch (e) { this.data = { ...this.defaults }; }
  },
  save() { localStorage.setItem(this.KEY, JSON.stringify(this.data)); },
  set(patch) { Object.assign(this.data, patch); this.save(); this.apply(); this.renderControls(); },

  isDark() {
    const m = this.data.mode;
    return m === "dark" || (m === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  },

  apply() {
    const h = document.documentElement;
    const dark = this.isDark();
    h.dataset.theme = dark ? "dark" : "light";
    h.dataset.shade = dark ? this.data.darkShade : this.data.lightShade;
    h.style.setProperty("--accent", this.data.accent);
    h.style.setProperty("--on-accent", isLight(this.data.accent) ? "#1c1c1e" : "#ffffff");
    // Цвет строки состояния браузера/iPhone = цвет фона.
    requestAnimationFrame(() => {
      document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
    });
  },

  setup() {
    this.load();
    this.apply();
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.apply());

    document.querySelectorAll("#mode-control [data-mode]").forEach(b =>
      b.addEventListener("click", () => this.set({ mode: b.dataset.mode })));

    const swatch = (shade, key, theme) => {
      const b = el("button", "swatch");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.key = key; b.dataset.value = shade.id;
      const preview = el("span", "swatch-preview");
      const pastel = c => `color-mix(in srgb, var(--accent) ${c}, #ffffff)`;
      preview.style.setProperty("--pv-bg", shade.bg === "pastel" ? pastel("12%") : shade.bg);
      preview.style.setProperty("--pv-card", shade.bg === "pastel" ? pastel("4%") : shade.card);
      preview.append(el("span", "swatch-card"));
      b.append(preview, el("span", "swatch-name", shade.name));
      b.addEventListener("click", () => {
        // Выбор оттенка заодно переключает режим, чтобы результат было видно сразу.
        const mode = this.data.mode === "auto" && (theme === "dark") === this.isDark() ? "auto" : theme;
        this.set({ [key]: shade.id, mode });
      });
      return b;
    };
    document.getElementById("light-shades").append(...LIGHT_SHADES.map(s => swatch(s, "lightShade", "light")));
    document.getElementById("dark-shades").append(...DARK_SHADES.map(s => swatch(s, "darkShade", "dark")));

    const accents = document.getElementById("accents");
    for (const [name, color] of ACCENTS) {
      const b = el("button", "accent-dot");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-label", name);
      b.title = name;
      b.dataset.value = color;
      b.style.setProperty("--c", color);
      b.addEventListener("click", () => this.set({ accent: color }));
      accents.append(b);
    }
    // Свой цвет
    const custom = el("label", "accent-dot custom");
    custom.title = "Свой цвет";
    const picker = el("input");
    picker.type = "color";
    picker.setAttribute("aria-label", "Свой цвет");
    picker.addEventListener("input", () => this.set({ accent: picker.value }));
    custom.append(picker);
    accents.append(custom);

    const sw = document.getElementById("notify-switch");
    sw.addEventListener("change", async () => {
      if (!sw.checked) { this.set({ notifications: false }); return; }
      if (!("Notification" in window)) { sw.checked = false; this.renderControls(); return; }
      let perm = Notification.permission;
      if (perm === "default") perm = await Notification.requestPermission();
      this.set({ notifications: perm === "granted" });
    });

    this.renderControls();
  },

  renderControls() {
    const d = this.data;
    document.querySelectorAll("#mode-control [data-mode]").forEach(b =>
      b.setAttribute("aria-checked", String(b.dataset.mode === d.mode)));
    document.querySelectorAll(".swatch").forEach(b =>
      b.setAttribute("aria-checked", String(d[b.dataset.key] === b.dataset.value)));
    let matched = false;
    document.querySelectorAll(".accent-dot[data-value]").forEach(b => {
      const on = b.dataset.value.toLowerCase() === d.accent.toLowerCase();
      matched ||= on;
      b.setAttribute("aria-checked", String(on));
    });
    const custom = document.querySelector(".accent-dot.custom");
    custom.classList.toggle("is-on", !matched);
    custom.style.setProperty("--c", matched ? "transparent" : d.accent);
    custom.querySelector("input").value = d.accent;

    const sw = document.getElementById("notify-switch");
    const hint = document.getElementById("notify-hint");
    const supported = "Notification" in window;
    const perm = supported ? Notification.permission : "unsupported";
    sw.checked = d.notifications && perm === "granted";
    sw.disabled = !supported;
    hint.textContent =
      !supported ? "Этот браузер не поддерживает уведомления. На iPhone они заработают после установки приложения на экран «Домой»."
      : perm === "denied" ? "Уведомления запрещены в браузере. Разрешите их для этого сайта в настройках браузера."
      : sw.checked ? "Придут за N минут до начала, в момент начала и когда выйдет время таймера."
      : "Сейчас напоминания видны только баннером внутри приложения.";
  },
};

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => {
    v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}

/* ================= Разделы ================= */

function setupViews() {
  document.querySelectorAll(".tab[data-view]").forEach(tab => {
    tab.addEventListener("click", () => {
      if (tab.disabled || tab.classList.contains("is-active")) return;
      document.querySelectorAll(".tab").forEach(t => t.classList.toggle("is-active", t === tab));
      document.querySelectorAll(".view").forEach(v => { v.hidden = v.id !== `view-${tab.dataset.view}`; });
      window.scrollTo(0, 0);
    });
  });
}

/* ================= Прочее ================= */

let toastTimer;
function toast(text) {
  const node = document.getElementById("toast");
  node.textContent = text;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3000);
}

function addDemoData() {
  const health = { id: uid(), title: "Здоровье", parentId: null, comment: "" };
  const german = { id: uid(), title: "Немецкий B1", parentId: null, comment: "" };
  Store.data.goals.push(health, german);
  const all = [0, 1, 2, 3, 4, 5, 6];
  const demo = [
    ["Зарядка", all, "07:30", 5, 15, health.id],
    ["Немецкий: 20 новых слов", [1, 3, 5], "09:00", 10, 30, german.id],
    ["Глубокая работа", [1, 2, 3, 4, 5], "10:00", 15, 90, null],
    ["Прогулка", all, "13:00", 0, 30, health.id],
    ["Чтение книги", all, "21:00", 10, 30, null],
    ["Дневник: итоги дня", all, "22:30", 5, 10, null],
  ];
  for (const [title, repeatDays, startTime, remindBefore, duration, goalId] of demo) {
    Store.data.tasks.push({ id: uid(), title, repeatDays, startTime, remindBefore, duration, goalId });
  }
  Store.save();
  render();
}

/* ================= Старт ================= */

Store.load();
closePastDays();
setupForm();
TimePicker.setup();
setupStartDialog();
render();
Settings.setup();
setupViews();
checkReminders();

document.getElementById("banner-close").addEventListener("click", () => { document.getElementById("banner").hidden = true; });

let lastDay = dateKey();
function minuteTick() {
  if (dateKey() !== lastDay) { lastDay = dateKey(); closePastDays(); }
  render();
  checkReminders();
}

// Таймеры — каждую секунду (только текст), экран и напоминания — раз в 20 секунд
// и при возвращении во вкладку.
setInterval(tickTimers, 1000);
setInterval(minuteTick, 20 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { minuteTick(); tickTimers(); } });
