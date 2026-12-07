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

function taskRow(t, { date, isNext, withCheck }) {
  const li = el("li", "task");
  const done = withCheck && isDone(t, date);
  if (done) li.classList.add("is-done");
  if (isNext) li.classList.add("is-next");

  const open = el("button", "task-open");
  open.type = "button";
  open.setAttribute("aria-label", `Изменить задачу: ${t.title}`);
  open.addEventListener("click", () => openTaskForm(t.id));

  open.append(el("span", "task-time", t.startTime));
  const body = el("div", "task-body");
  body.append(el("p", "task-title", t.title));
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

  if (withCheck) {
    const btn = el("button", "check");
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(done));
    btn.setAttribute("aria-label", `${done ? "Снять отметку" : "Отметить выполненной"}: ${t.title}`);
    btn.addEventListener("click", () => {
      // Временно: простое переключение. На этапе 3 будет «Начать → таймер → Завершить».
      const o = Store.ensureOccurrence(t.id, date);
      if (o.status === "done") {
        o.status = "planned"; o.finishedAt = null;
      } else {
        o.status = "done"; o.finishedAt = new Date().toISOString();
      }
      Store.save();
      render();
    });
    li.append(btn);
  }
  return li;
}

function render() {
  const date = dateKey();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  document.getElementById("today-date").textContent =
    now.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });

  const list = document.getElementById("task-list");
  const tasks = todayTasks();
  const next = tasks.find(t => !isDone(t, date) && toMinutes(t.startTime) >= nowMin);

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
    daysBox.append(label);
  }

  const step5 = (from, to) => Array.from({ length: (to - from) / 5 + 1 }, (_, i) => from + i * 5);
  fillSelect(F.remindBefore, step5(0, 120), v => (v ? `за ${v} мин` : "не напоминать"));
  fillSelect(F.duration, step5(5, 240), formatDuration);

  document.querySelectorAll("[data-preset]").forEach(btn => {
    btn.addEventListener("click", () => {
      const preset = { all: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekend: [6, 0] }[btn.dataset.preset];
      form.querySelectorAll("input[name=day]").forEach(i => { i.checked = preset.includes(Number(i.value)); });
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
  Store.deleteTask(id);
  dialog.close();
  render();
  toast("Задача удалена.");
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
setupForm();
render();

// Обновляем экран раз в минуту и при возвращении во вкладку (смена «ближайшей» задачи, полночь).
setInterval(render, 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
