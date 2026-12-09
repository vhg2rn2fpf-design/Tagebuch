import { animRate } from "./anim.js";
import { formatDateHuman, nextTaskDate } from "./finish-dialog.js";
import { renderGoals } from "./goals.js";
import { dayTitle } from "./history.js";
import { animateRowOut, animateRowsIn, flash, prefersReducedMotion } from "./motion.js";
import { Store } from "./store.js";
import { clearOpenRow, getOpenRow } from "./swipes.js";
import { render } from "./tasks.js";
import { TimePicker } from "./timepicker.js";
import { toast } from "./toast.js";
import { DAY_NAMES, WEEK_ORDER, dateKey, el, formatDuration, hasTimer, nextDayName, occursOn, parseDateKey, uid } from "./utils.js";
import { setupSmoothDetails } from "./views.js";

/* ================= Форма задачи ================= */

export const form = document.getElementById("task-form");
const dialog = document.getElementById("task-dialog");
export const F = form.elements; // поля формы по name (form.title конфликтует с атрибутом title)

export function fillSelect(select, values, format) {
  select.replaceChildren(...values.map(v => {
    const o = el("option", null, format(v));
    o.value = String(v);
    return o;
  }));
}

// Разовая задача: вместо дней недели — одна дата.
function setOnce(on) {
  form.dataset.once = on ? "1" : "";
  document.getElementById("repeat-box").hidden = on;
  document.getElementById("once-box").hidden = !on;
  document.getElementById("days-legend").textContent = on ? "Дата" : "Дни повтора";
}

// Календарь разовой задачи: своя сетка месяца в стиле приложения, раскрывается по нажатию на дату.
const OnceCal = {
  month: null,     // первое число показанного месяца
  init() {
    this.btn = document.getElementById("once-date-btn");
    this.box = document.getElementById("once-cal");
    this.btn.addEventListener("click", () => this.toggle());
    document.getElementById("cal-prev").addEventListener("click", () => this.shift(-1));
    document.getElementById("cal-next").addEventListener("click", () => this.shift(1));
  },
  reset() { this.box.getAnimations().forEach(a => a.cancel()); this.closing = false; this.box.hidden = true; this.box.style.overflow = ""; this.btn.setAttribute("aria-expanded", "false"); this.label(); },
  label() {
    const d = parseDateKey(F.onceDate.value);
    const human = formatDateHuman(d);
    const short = d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
    const wd = d.toLocaleDateString("ru-RU", { weekday: "short" });
    const rel = human === "сегодня" ? "Сегодня" : human === "завтра" ? "Завтра" : wd;
    this.btn.textContent = `${rel}, ${short}`;
  },
  toggle() {
    if (this.box.hidden) this.open(); else this.collapse();
  },
  open() {
    const d = parseDateKey(F.onceDate.value);
    this.month = new Date(d.getFullYear(), d.getMonth(), 1);
    this.draw();
    this.box.hidden = false;
    this.btn.setAttribute("aria-expanded", "true");
    if (!prefersReducedMotion()) {
      const h = this.box.offsetHeight;
      this.box.style.overflow = "hidden";
      this.box.animate([
        { height: "0px", opacity: 0, marginTop: "0px", paddingTop: "0px", paddingBottom: "0px" },
        { height: h + "px", opacity: 1 },
      ], { duration: 380 / animRate(), easing: "cubic-bezier(.16, 1, .3, 1)" }).onfinish = () => { this.box.style.overflow = ""; };
    }
    setTimeout(() => this.box.scrollIntoView({ block: "nearest", behavior: "smooth" }), 120);
  },
  // Плавно сворачиваем: высота и прозрачность уходят вместе.
  collapse() {
    if (this.box.hidden || this.closing) return;
    this.btn.setAttribute("aria-expanded", "false");
    const end = () => { this.closing = false; this.box.hidden = true; this.box.style.overflow = ""; };
    if (prefersReducedMotion()) return end();
    this.closing = true;
    this.box.style.overflow = "hidden";
    this.box.animate([
      { height: this.box.offsetHeight + "px", opacity: 1 },
      { height: "0px", opacity: 0, marginTop: "0px", paddingTop: "0px", paddingBottom: "0px" },
    ], { duration: 340 / animRate(), easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" }).onfinish = a => { end(); a.target && a.target.cancel && a.target.cancel(); };
  },
  shift(n) { this.month = new Date(this.month.getFullYear(), this.month.getMonth() + n, 1); this.draw(); },
  draw() {
    const today = dateKey(), m = this.month;
    document.getElementById("cal-title").textContent =
      m.toLocaleDateString("ru-RU", { month: "long", ...(m.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }).replace(" г.", "");
    const now = new Date();
    document.getElementById("cal-prev").disabled = m <= new Date(now.getFullYear(), now.getMonth(), 1);
    const grid = document.getElementById("cal-grid");
    grid.replaceChildren();
    const lead = (m.getDay() + 6) % 7;                         // неделя с понедельника
    for (let i = 0; i < lead; i++) grid.append(el("span"));
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    for (let n = 1; n <= days; n++) {
      const key = dateKey(new Date(m.getFullYear(), m.getMonth(), n));
      const b = el("button", "cal-day", String(n));
      b.type = "button";
      if (key < today) b.disabled = true;
      if (key === today) b.classList.add("is-today");
      if (key === F.onceDate.value) b.classList.add("is-selected");
      b.addEventListener("click", () => {
        F.onceDate.value = key;
        this.label();
        this.draw();
        setTimeout(() => this.collapse(), 280 / animRate());   // дать увидеть выбранный день
      });
      grid.append(b);
    }
  },
};

// Сводка свёрнутого «Ещё»: длительность и напоминание.
function updateMoreSummary() {
  const r = Number(F.remindBefore.value);
  const timer = F.timer.checked;
  F.duration.disabled = !timer;
  document.getElementById("duration-field").classList.toggle("is-off", !timer);
  document.getElementById("more-sum").textContent =
    `${timer ? `таймер ${formatDuration(Number(F.duration.value))}` : "без таймера"} · ${r ? `напомнить за ${r} мин` : "без напоминания"}`;
}

export function setupForm() {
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

  document.getElementById("once-btn").addEventListener("click", () => setOnce(true));
  F.duration.addEventListener("change", updateMoreSummary);
  F.timer.addEventListener("change", updateMoreSummary);
  F.remindBefore.addEventListener("change", updateMoreSummary);
  document.getElementById("repeat-btn").addEventListener("click", () => setOnce(false));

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
  document.getElementById("day-delete-btn").addEventListener("click", () => {
    const id = F.taskId.value, key = form._dayKey;
    if (!id || !key) return;
    dialog.close();
    deleteDayWithUndo(id, key);
  });
  document.getElementById("all-delete-btn").addEventListener("click", () => {
    const id = F.taskId.value;
    if (!id) return;
    dialog.close();
    deleteTaskWithUndo(id);
  });
  OnceCal.init();
  setupSmoothDetails(document.getElementById("more-box"));
  document.getElementById("add-btn").addEventListener("click", () => openTaskForm(null));
}

let pendingGoalId = null;   // новая задача создаётся из цели — сразу привязать к ней

export function openTaskForm(taskId, goalId = null) {
  pendingGoalId = goalId;
  const t = taskId ? Store.getTask(taskId) : null;
  form.reset();
  document.getElementById("form-error").textContent = "";
  document.getElementById("dialog-title").textContent = t ? "Изменить задачу" : "Новая задача";
  document.getElementById("delete-btn").hidden = !t;
  document.getElementById("del-sheet").hidden = true;
  form._dayKey = null;

  F.taskId.value = t ? t.id : "";
  F.title.value = t ? t.title : "";
  F.startTime.value = t ? t.startTime : "09:00";
  F.remindBefore.value = String(t ? t.remindBefore : 10);
  F.timer.checked = !!t && hasTimer(t);                // новая задача — напоминание без таймера
  F.duration.value = String(t && hasTimer(t) ? t.duration : 30);
  const days = t && !t.once ? t.repeatDays : [new Date().getDay()];
  form.querySelectorAll("input[name=day]").forEach(i => { i.checked = days.includes(Number(i.value)); });
  F.onceDate.min = dateKey();
  F.onceDate.value = t && t.once ? t.once : dateKey();
  OnceCal.reset();
  setOnce(!t || !!t.once);            // новая задача — по умолчанию разовая
  { const mb = document.getElementById("more-box"); mb.getAnimations({ subtree: true }).forEach(a => a.cancel()); mb.open = false; }
  updateMoreSummary();



  // Комментарий на любую из ближайших дат задачи (только для уже созданной задачи).
  form._commentDrafts = null;
  const cf = document.getElementById("comment-field");
  cf.hidden = !t;
  if (t) {
    const dates = [];
    const today = new Date();
    const todayOcc = Store.findOccurrence(t.id, dateKey(today));
    if (occursOn(t, today) && !(todayOcc && todayOcc.status === "done")) dates.push(today);
    let d = today;
    while (dates.length < 8 && (d = nextTaskDate(t, d))) dates.push(d);
    fillSelect(F.commentDate, dates.map(dateKey), key => formatDateHuman(parseDateKey(key)));
    // Черновики по датам: можно переключать дату, не теряя написанное.
    const drafts = {};
    let current = F.commentDate.value;
    const load = () => {
      const o = Store.findOccurrence(t.id, F.commentDate.value);
      F.comment.value = F.commentDate.value in drafts ? drafts[F.commentDate.value] : (o ? o.comment : "");
      current = F.commentDate.value;
    };
    F.commentDate.onchange = () => { drafts[current] = F.comment.value; load(); };
    F.comment.oninput = () => { drafts[current] = F.comment.value; };
    form._commentDrafts = drafts;
    load();
  }

  dialog.showModal();
  TimePicker.set(F.startTime.value);
  // Клавиатуру не открываем: фокус на заголовке окна, поле — по нажатию.
  document.getElementById("dialog-title").focus({ preventScroll: true });
}

function onSubmit(e) {
  e.preventDefault();
  const error = document.getElementById("form-error");
  const title = F.title.value.trim();
  const repeatDays = [...form.querySelectorAll("input[name=day]:checked")].map(i => Number(i.value));

  if (!title) { error.textContent = "Введите название задачи."; F.title.focus(); return; }
  const once = form.dataset.once === "1" ? F.onceDate.value : null;
  if (form.dataset.once === "1" && !once) { error.textContent = "Выберите дату."; return; }
  if (!once && !repeatDays.length) { error.textContent = "Выберите хотя бы один день недели."; return; }
  if (!F.startTime.value) { error.textContent = "Укажите время начала."; return; }

  const existing = F.taskId.value && Store.getTask(F.taskId.value);
  const task = {
    id: existing ? existing.id : uid(),
    title,
    repeatDays: once ? [] : repeatDays.sort((a, b) => a - b),
    once,
    startTime: F.startTime.value,
    remindBefore: Number(F.remindBefore.value),
    duration: F.timer.checked ? Number(F.duration.value) : 0,
    goalIds: existing ? existing.goalIds || [] : pendingGoalId ? [pendingGoalId] : [],
    ...(existing && existing.skipDates && existing.skipDates.length ? { skipDates: existing.skipDates } : {}),
  };
  Store.upsertTask(task);
  if (existing && form._commentDrafts) {
    for (const [key, raw] of Object.entries(form._commentDrafts)) {
      const text = raw.trim();
      const o = Store.findOccurrence(task.id, key);
      if (o) o.comment = text;
      else if (text) Store.ensureOccurrence(task.id, key).comment = text;
    }
    Store.save();
  }
  if (!existing) flash.added = task.id;
  dialog.close();
  render();
  if (pendingGoalId) { pendingGoalId = null; renderGoals(); }

  if (!occursOn(task, new Date())) {
    toast(`Сохранено. Задача появится ${nextDayName(task)}.`);
  }
}

function onDelete() {
  const id = F.taskId.value;
  const t = id && Store.getTask(id);
  if (!t) return;
  // Из истории: выбор «только этот день / все повторы».
  if (form._dayKey) {
    const sheet = document.getElementById("del-sheet");
    sheet.hidden = !sheet.hidden;
    if (!sheet.hidden) sheet.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }
  // Удаление в два нажатия вместо системного confirm().
  const btn = document.getElementById("delete-btn");
  if (btn.dataset.armed !== "1") {
    btn.dataset.armed = "1";
    btn.textContent = t.once ? "Точно удалить?" : "Удалить все повторы?";
    setTimeout(() => { btn.dataset.armed = ""; btn.textContent = "Удалить"; }, 3000);
    return;
  }
  btn.dataset.armed = ""; btn.textContent = "Удалить";
  dialog.close();
  deleteTaskWithUndo(id);
}

// Убрать задачу только в один день (свайп на главном экране, кнопка в истории), с отменой.
export function deleteDayWithUndo(id, date) {
  const task = Store.getTask(id);
  if (!task) return;
  if (task.once === date) return deleteTaskWithUndo(id, date);     // разовая — это и есть вся задача
  const before = { ...task, skipDates: [...(task.skipDates || [])] };
  const occ = Store.data.occurrences.filter(o => o.taskId === id && o.date === date).map(o => ({ ...o }));
  const sel = `[data-id="${CSS.escape(id)}"][data-date="${date}"]`;
  const row = document.querySelector(`.task${sel}`);
  clearOpenRow(row);
  const rows = [...document.querySelectorAll(`.task${sel}, .h-item${sel}`)].filter(x => x.offsetParent);
  const [day] = dayTitle(date);
  const remove = () => {
    Store.removeDay(id, date);
    render();
    toast(`«${task.title}» убрана: ${day.toLowerCase()}.`, "Отменить", () => {
      Store.restoreTask(before, occ);
      render();
      animateRowsIn(`[data-id="${CSS.escape(id)}"][data-date="${date}"]`);
    });
  };
  animateRowOut(rows, remove);
}

// Удаление задачи целиком: будущие повторы пропадают, прошлое остаётся в истории. Можно отменить.
function deleteTaskWithUndo(id, date) {
  const cur = Store.getTask(id);
  if (!cur) return;
  const task = { ...cur };
  const occ = Store.data.occurrences.filter(o => o.taskId === id).map(o => ({ ...o }));
  const today = dateKey();
  const keepPast = Store.data.occurrences.some(o => o.taskId === id && o.date < today && (o.status === "done" || o.status === "skipped"));
  // Уезжают все видимые карточки задачи: сегодня, завтра и будущие дни в истории (прошлое остаётся, если есть).
  const rows = [...document.querySelectorAll(`.task[data-id="${CSS.escape(id)}"], .h-item[data-id="${CSS.escape(id)}"]`)]
    .filter(x => x.offsetParent && (!keepPast || x.dataset.date >= today));
  if (rows.includes(getOpenRow())) clearOpenRow();
  const remove = () => {
    Store.deleteTaskKeepHistory(id);
    render();
    toast(`«${task.title}» удалена.`, "Отменить", () => {
      Store.restoreTask(task, occ);
      render();
      animateRowsIn(`[data-id="${CSS.escape(task.id)}"]`, keepPast ? today : null);
    });
  };
  animateRowOut(rows, remove);
}

