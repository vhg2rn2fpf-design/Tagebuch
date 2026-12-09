import { formatDateHuman } from "./finish-dialog.js";
import { prefersReducedMotion } from "./motion.js";
import { Store } from "./store.js";
import { F, form, openTaskForm } from "./task-form.js";
import { openDoneView } from "./tasks.js";
import { toast } from "./toast.js";
import { addDays, dateKey, el, emo, occursOn, parseDateKey, toMinutes } from "./utils.js";

function renderHistoryIfOpen() {
  if (!document.getElementById("view-history").hidden) renderHistory();
}

/* ================= История =================
 * Сегодня → ближайшие 7 дней (активным цветом) → прошедшие дни (серым).
 * Прошлое берётся из выполнений (done / skipped), будущее — из расписания задач. */
const HISTORY_FUTURE_DAYS = 7;
const HISTORY_PAGE = 14;           // сколько прошедших дней показывать за раз
let historyLimit = HISTORY_PAGE;
let historyObserver = null;
let historyKeys = new Set();       // дни, в которых есть записи (для полосы дат)
let historyLoadUntil = null;       // дорисовать прошедшие дни вплоть до даты

export function dayTitle(key) {
  const d = parseDateKey(key);
  const diff = Math.round((d - parseDateKey(dateKey())) / 86400000);
  const rel = { 0: "Сегодня", 1: "Завтра", [-1]: "Вчера" }[diff];
  const full = d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long",
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  const f = full.replace(" г.", "");
  return rel ? [rel, f] : [f.charAt(0).toUpperCase() + f.slice(1), ""];
}

export function tasksOn(d) {
  return Store.data.tasks
    .filter(t => occursOn(t, d))
    .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
}

// Одна строка: время · название · отметка справа; под ней — максимум одна строка (вывод или комментарий).
function historyItem(t, o, kind) {
  const status = o ? o.status : "planned";
  const li = el("li", `h-item is-${status}`);
  li.dataset.id = t.id;
  li.append(el("span", "h-time", t.startTime));
  const body = el("div", "h-body");
  body.append(el("p", "h-title", t.title));
  const note = status === "done" ? o.conclusion : o && o.comment ? emo("💬", o.comment) : "";
  if (note) body.append(el("p", "h-note", note));
  li.append(body);
  const mark = el("span", "h-mark", status === "done" ? "✓" : status === "skipped" ? "пропущено" : status === "started" ? "идёт" : "");
  li.append(mark);

  if (status === "done" || (kind === "past" && status === "skipped")) {
    li.classList.add("is-tappable");
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.addEventListener("click", () => openDoneView(t.id, o.date, true));
    li.addEventListener("keydown", e => { if (e.key === "Enter") openDoneView(t.id, o.date, true); });
  } else if (kind !== "past") {
    // Будущее и сегодняшнее — открыть задачу с комментарием на эту дату.
    li.classList.add("is-tappable");
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    const open = () => openTaskWithComment(t.id, o ? o.date : li.closest(".h-day").dataset.date);
    li.addEventListener("click", open);
    li.addEventListener("keydown", e => { if (e.key === "Enter") open(); });
  }
  return li;
}

function historyDay(key, kind, rows) {
  const sec = el("section", `h-day is-${kind}`);
  sec.dataset.date = key;
  const head = el("header", "h-head");
  const [title, sub] = dayTitle(key);
  const h = el("h2", null, title);
  if (sub) h.append(el("span", "h-sub", ` ${sub.replace(/^[а-яё]+, /, "")}`));
  head.append(h);
  if (kind !== "future") {
    const done = rows.filter(([, o]) => o && o.status === "done").length;
    head.append(el("span", "h-count", `${done} из ${rows.length}`));
  }
  const ul = el("ul", "h-list");
  for (const [t, o] of rows) { const it = historyItem(t, o, kind); it.dataset.date = key; ul.append(it); }
  sec.append(head, ul);
  return sec;
}

// Данные истории: дни по порядку (прошлое по возрастанию → сегодня → будущее).
function historyDays() {
  const today = new Date(), todayKey = dateKey(today);
  const byDate = new Map();
  for (const o of Store.data.occurrences) {
    if (o.date >= todayKey || (o.status !== "done" && o.status !== "skipped")) continue;
    const t = Store.getTask(o.taskId);
    if (!t) continue;
    if (!byDate.has(o.date)) byDate.set(o.date, []);
    byDate.get(o.date).push([t, o]);
  }
  const pastAll = [...byDate.keys()].sort().map(key => ({
    key, kind: "past",
    rows: byDate.get(key).sort(([a], [b]) => toMinutes(a.startTime) - toMinutes(b.startTime)),
  }));
  const todayRows = tasksOn(today).map(t => [t, Store.findOccurrence(t.id, todayKey)]);
  // Будущее — до конца текущего месяца или до конца месяца, открытого в полосе дат (если он позже).
  const horizon = new Date(today.getFullYear(), today.getMonth() + 1 + Math.max(0, stripMonth), 0);
  const futureCount = Math.round((parseDateKey(dateKey(horizon)) - parseDateKey(todayKey)) / 86400000);
  const future = [];
  for (let i = 1; i <= futureCount; i++) {
    const d = addDays(today, i), key = dateKey(d);
    const rows = tasksOn(d).map(t => [t, Store.findOccurrence(t.id, key)]);
    if (rows.length) future.push({ key, kind: "future", rows });
  }
  return { pastAll, today: todayRows.length ? { key: todayKey, kind: "today", rows: todayRows } : null, future, horizon };
}

export function renderHistory() {
  const root = document.getElementById("history");
  const { pastAll, today, future, horizon } = historyDays();
  // Прошедшие дни — частями: последние N дней, а при листании полосы дат назад — начиная с открытого месяца.
  // Более старые дни дорисовываются сами, когда прокрутка подходит к концу списка.
  if (stripMonth < 0) {
    const from = dateKey(stripMonthDate());
    historyLimit = Math.max(historyLimit, pastAll.filter(d => d.key >= from).length);
  }
  let shown = Math.min(historyLimit, pastAll.length);

  // Телефон — лента; Mac / ПК — те же карточки дней сеткой (CSS .h-grid).
  const upcoming = el("div", "h-grid");
  if (future.length) upcoming.append(...future.map(d => historyDay(d.key, d.kind, d.rows)));
  const pastGrid = el("div", "h-grid");
  const addOlder = n => {
    const to = pastAll.length - shown, fromIdx = Math.max(0, to - n);
    for (let i = to - 1; i >= fromIdx; i--) pastGrid.append(historyDay(pastAll[i].key, pastAll[i].kind, pastAll[i].rows));
    shown += to - fromIdx;
  };
  shown = 0; addOlder(Math.min(historyLimit, pastAll.length));
  const parts = [upcoming, el("h3", "group-title h-group", "Прошедшие")];
  parts.push(pastAll.length ? pastGrid : el("p", "empty", "Здесь появятся выполненные задачи прошлых дней."));
  if (historyObserver) historyObserver.disconnect();
  if (shown < pastAll.length) {
    const more = el("button", "link-btn h-more", `Показать ещё (${pastAll.length - shown} дн.)`);
    more.type = "button";
    const load = () => {
      addOlder(HISTORY_PAGE);
      historyLimit = shown;
      if (shown >= pastAll.length) { more.remove(); historyObserver.disconnect(); }
      else more.textContent = `Показать ещё (${pastAll.length - shown} дн.)`;
    };
    more.addEventListener("click", load);
    parts.push(more);
    // Кнопка — запасной вариант: обычно дни подгружаются сами, когда до конца списка остаётся ~экран.
    historyObserver = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) load(); }, { rootMargin: "0px 0px 800px 0px" });
    requestAnimationFrame(() => more.isConnected && historyObserver.observe(more));
  }
  root.replaceChildren(...parts);
  historyKeys = new Set([...pastAll.map(d => d.key), ...future.map(d => d.key)]);
  historyLoadUntil = key => {
    const i = pastAll.findIndex(d => d.key === key);
    if (i < 0 || i >= pastAll.length - shown) return;
    addOlder(pastAll.length - shown - i);
    historyLimit = shown;
    const m = root.querySelector(".h-more");
    if (m) { if (shown >= pastAll.length) { m.remove(); historyObserver.disconnect(); } else m.textContent = `Показать ещё (${pastAll.length - shown} дн.)`; }
  };
  renderDateStrip(pastAll.length ? pastAll[0].key : dateKey());
}

// Полоса с датами: дни одного месяца (1…31), листается внутри месяца.
// Стрелки ‹ › — предыдущий / следующий месяц. Нажатие на число — прокрутка к дню.
let stripMonth = 0;
export function setStripMonth(v) { stripMonth = v; }              // смещение в месяцах от текущего
let stripFirstKey = null;        // первый день истории — левая граница стрелок

function stripMonthDate() {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth() + stripMonth, 1);
}

// Кружок выбора плавно переезжает от прошлой выбранной даты (или от сегодня) к новой.
function movePill(strip, b) {
  const pill = strip.querySelector(".ds-pill");
  const prev = strip.querySelector(".ds-day.is-selected") || strip.querySelector(".ds-day.is-today");
  const place = x => `translate3d(${x.offsetLeft}px, ${x.offsetTop}px, 0)`;
  pill.style.width = b.offsetWidth + "px";
  pill.style.height = b.offsetHeight + "px";
  if (!pill.classList.contains("is-on") || !prev || prefersReducedMotion()) {
    pill.style.transition = "none";
    pill.style.transform = place(prev && !prefersReducedMotion() ? prev : b);
    pill.classList.add("is-on");
    void pill.offsetWidth;
  }
  pill.style.transition = "";
  pill.style.transform = place(b);
  pill.classList.toggle("on-today", b.classList.contains("is-today"));
}

function renderDateStrip(firstKey) {
  stripFirstKey = firstKey;
  const strip = document.getElementById("date-strip");
  const todayKey = dateKey();
  const m = stripMonthDate();
  const name = m.toLocaleDateString("ru-RU", { month: "long", ...(m.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  document.getElementById("ds-title").textContent = (name.charAt(0).toUpperCase() + name.slice(1)).replace(" г.", "");
  strip.replaceChildren(el("span", "ds-pill"));
  for (let d = new Date(m); d.getMonth() === m.getMonth(); d = addDays(d, 1)) {
    const key = dateKey(d);
    const kind = key < todayKey ? "past" : key === todayKey ? "today" : "future";
    const b = el("button", `ds-day is-${kind}`, String(d.getDate()));
    b.type = "button";
    b.dataset.date = key;
    b.title = d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
    if (kind !== "today" && !historyKeys.has(key)) b.classList.add("is-empty");
    b.addEventListener("click", () => {
      let t = document.querySelector(`#history .h-day[data-date="${key}"]`);
      if (!t && historyKeys.has(key) && historyLoadUntil) { historyLoadUntil(key); t = document.querySelector(`#history .h-day[data-date="${key}"]`); }
      movePill(strip, b);
      strip.querySelectorAll(".ds-day").forEach(x => x.classList.toggle("is-selected", x === b));
      if (!t) { toast(key === todayKey ? "Сегодняшние задачи — на главном экране." : "В этот день задач нет."); return; }
      t.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
      t.classList.remove("is-flash"); void t.offsetWidth; t.classList.add("is-flash");
    });
    strip.append(b);
  }
  const first = parseDateKey(firstKey);
  const minOffset = (first.getFullYear() - new Date().getFullYear()) * 12 + first.getMonth() - new Date().getMonth();
  document.querySelector('.ds-arrow[data-dir="-1"]').disabled = stripMonth <= Math.min(0, minOffset);
  document.querySelector('.ds-arrow[data-dir="1"]').disabled = stripMonth >= 12;
  // В текущем месяце сегодня — самое левое число (насколько позволяет конец месяца), в других — с начала.
  const t = strip.querySelector(`[data-date="${todayKey}"]`);
  strip.scrollLeft = t ? t.offsetLeft - parseFloat(getComputedStyle(strip).paddingLeft) : 0;
}

export function setupDateStrip() {
  const strip = document.getElementById("date-strip");
  // Колесо мыши (вертикальное) листает полосу по горизонтали.
  strip.addEventListener("wheel", e => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  document.querySelectorAll(".ds-arrow").forEach(btn => btn.addEventListener("click", () => {
    stripMonth += Number(btn.dataset.dir);
    renderHistory();
    // Прокрутить историю к первому дню этого месяца, где есть задачи.
    const prefix = dateKey(stripMonthDate()).slice(0, 7);
    const days = [...document.querySelectorAll("#history .h-day")].filter(d => d.dataset.date.startsWith(prefix));
    const target = stripMonth > 0 ? days[0] : stripMonth < 0 ? days[days.length - 1] : null;
    if (target) target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
    else if (stripMonth === 0) window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }));
}

function openTaskWithComment(taskId, key) {
  openTaskForm(taskId);
  // Открыли из истории на конкретную дату — «Удалить» предложит: только этот день или все повторы.
  const t = Store.getTask(taskId);
  if (t && !t.once) {
    form._dayKey = key;
    document.getElementById("day-delete-btn").textContent = `Удалить только ${formatDateHuman(parseDateKey(key))}`;
  }
  if ([...F.commentDate.options].some(op => op.value === key)) {
    F.commentDate.value = key;
    F.commentDate.dispatchEvent(new Event("change"));
  }
}


