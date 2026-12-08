// Ежедневник — этап 2: данные в localStorage, форма задачи, задачи на сегодня.
"use strict";

/* ================= Скорость анимаций =================
 * На большом экране те же анимации проходят больший путь и кажутся быстрее,
 * поэтому на компьютере всё проигрывается медленнее (×1/0.65 ≈ в полтора раза).
 * Работает для CSS-анимаций, CSS-переходов и анимаций из JS (element.animate). */
const animRate = () => (matchMedia("(min-width: 768px)").matches ? 0.65 : 1);
function slowDown(target) {
  const rate = animRate();
  if (rate === 1 || !target.getAnimations) return;
  for (const a of target.getAnimations({ subtree: true })) {
    if (!a._slowed) { a.playbackRate *= rate; a._slowed = true; }
  }
}
document.addEventListener("animationstart", e => slowDown(e.target));
document.addEventListener("transitionrun", e => slowDown(e.target));
const nativeAnimate = Element.prototype.animate;
Element.prototype.animate = function (...args) {
  const a = nativeAnimate.apply(this, args);
  const rate = animRate();
  if (rate !== 1) { a.playbackRate *= rate; a._slowed = true; }
  return a;
};

/* ================= Модель данных (ТЗ, раздел 3) =================
 * Task:       { id, title, repeatDays: [0..6] (0 = вс, как Date.getDay), once: "YYYY-MM-DD" | null (разовая),
 *               startTime: "HH:MM", remindBefore: мин, duration: мин, goalIds: [id…] }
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

// IndexedDB: база «tagebuch», таблица items. Ключ — "kind|id" (task, occurrence, goal, note), плюс запись "meta".
const DB_KINDS = { task: "tasks", occurrence: "occurrences", goal: "goals", note: "notes" };
const DB = {
  db: null, off: false, ready: false,
  snap: new Map(),              // ключ → JSON, как записано в базе (чтобы писать только изменения)
  open() {
    if (this.db) return Promise.resolve(this.db);
    if (!("indexedDB" in self)) return Promise.reject(new Error("no indexedDB"));
    return new Promise((ok, fail) => {
      const r = indexedDB.open("tagebuch", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("items");
      r.onsuccess = () => { this.db = r.result; ok(this.db); };
      r.onerror = () => fail(r.error);
      r.onblocked = () => fail(new Error("blocked"));
    });
  },
  async hasMeta() {
    const db = await this.open();
    return new Promise((ok, fail) => {
      const q = db.transaction("items").objectStore("items").get("meta");
      q.onsuccess = () => ok(!!q.result); q.onerror = () => fail(q.error);
    });
  },
  // Всё содержимое базы → объект data, или null, если база пустая.
  async loadAll() {
    const db = await this.open();
    const [keys, vals] = await new Promise((ok, fail) => {
      const st = db.transaction("items").objectStore("items");
      const a = st.getAllKeys(), b = st.getAll();
      let n = 0; const done = () => { if (++n === 2) ok([a.result, b.result]); };
      a.onsuccess = b.onsuccess = done; a.onerror = b.onerror = () => fail(a.error || b.error);
    });
    const i = keys.indexOf("meta");
    if (i < 0) return null;
    const data = { ...vals[i], tasks: [], occurrences: [], goals: [], notes: [] };
    keys.forEach((k, j) => {
      if (k === "meta") return;
      const kind = k.slice(0, k.indexOf("|"));
      if (DB_KINDS[kind]) data[DB_KINDS[kind]].push(vals[j]);
    });
    return data;
  },
  meta(data) {
    const { tasks, occurrences, goals, notes, ...meta } = data;
    return meta;
  },
  // Запомнить, что уже лежит в базе; full = записать всё (перенос из localStorage).
  prime(data, full) {
    this.snap = new Map();
    if (full) { this.ready = true; this.sync(data); return; }
    for (const [kind, arr] of Object.entries(DB_KINDS)) for (const x of data[arr]) this.snap.set(kind + "|" + x.id, JSON.stringify(x));
    this.snap.set("meta", JSON.stringify(this.meta(data)));
    this.ready = true;
  },
  // Изменения относительно базы: changed — [[ключ, запись]], dels — ключи удалённых.
  diff(data) {
    const changed = [], seen = new Set();
    for (const [kind, arr] of Object.entries(DB_KINDS)) {
      for (const x of data[arr] || []) {
        const k = kind + "|" + x.id;
        seen.add(k);
        if (this.snap.get(k) !== JSON.stringify(x)) changed.push([k, x]);
      }
    }
    const m = this.meta(data);
    seen.add("meta");
    if (this.snap.get("meta") !== JSON.stringify(m)) changed.push(["meta", m]);
    const dels = [...this.snap.keys()].filter(k => !seen.has(k));
    return { changed, dels };
  },
  commit({ changed, dels }) {
    if (!changed.length && !dels.length) return;
    const rows = changed.map(([k, x]) => { const j = JSON.stringify(x); this.snap.set(k, j); return [k, JSON.parse(j)]; });
    dels.forEach(k => this.snap.delete(k));
    this.open().then(db => {
      const tx = db.transaction("items", "readwrite"), st = tx.objectStore("items");
      rows.forEach(([k, v]) => st.put(v, k));
      dels.forEach(k => st.delete(k));
      tx.onerror = () => console.error("Не удалось сохранить", tx.error);
    });
  },
  // Найти изменения относительно базы и записать их одной транзакцией.
  sync(data) {
    const puts = [], seen = new Set();
    for (const [kind, arr] of Object.entries(DB_KINDS)) {
      for (const x of data[arr] || []) {
        const k = kind + "|" + x.id, j = JSON.stringify(x);
        seen.add(k);
        if (this.snap.get(k) !== j) { this.snap.set(k, j); puts.push([k, x]); }
      }
    }
    const m = this.meta(data), mj = JSON.stringify(m);
    seen.add("meta");
    if (this.snap.get("meta") !== mj) { this.snap.set("meta", mj); puts.push(["meta", m]); }
    const dels = [...this.snap.keys()].filter(k => !seen.has(k));
    dels.forEach(k => this.snap.delete(k));
    if (!puts.length && !dels.length) return;
    // Копии, а не живые объекты: запись асинхронная, данные к тому моменту могут уже поменяться.
    const rows = puts.map(([k, v]) => [k, JSON.parse(this.snap.get(k))]);
    this.open().then(db => {
      const tx = db.transaction("items", "readwrite"), st = tx.objectStore("items");
      rows.forEach(([k, v]) => st.put(v, k));
      dels.forEach(k => st.delete(k));
      tx.onerror = () => console.error("Не удалось сохранить", tx.error);
    });
  },
};

const Store = {
  data: null,

  // Данные лежат во встроенной базе браузера (IndexedDB): каждая запись отдельно, места — сотни мегабайт.
  // При первом запуске новой версии всё переносится из localStorage (там остаётся резервная копия на 30 дней).
  // Если IndexedDB недоступна, работаем по-старому, через localStorage.
  async load() {
    let data = null;
    try {
      data = await DB.loadAll();
      if (!data) {                                   // первый запуск на IndexedDB — перенос
        const raw = localStorage.getItem(STORAGE_KEY);
        data = raw ? JSON.parse(raw) : null;
        if (data) { this.migratedFrom = raw; }
      }
    } catch (e) {
      console.warn("IndexedDB недоступна, работаю через localStorage", e);
      DB.off = true;
      try { const raw = localStorage.getItem(STORAGE_KEY); data = raw ? JSON.parse(raw) : null; }
      catch (e2) { console.error("Не удалось прочитать данные", e2); }
    }
    this.data = data;
    this.normalize();
    // Снимок для синхронизации — сразу после чтения, до любых изменений (иначе изменения при старте не уйдут в облако).
    if (window.Sync) Sync.rebuildSnap();
    if (!DB.off) {
      DB.prime(this.data, !!this.migratedFrom || !(await DB.hasMeta()));
      if (this.migratedFrom) {
        try { localStorage.setItem(STORAGE_KEY + ".backup", JSON.stringify({ at: Date.now(), data: this.migratedFrom })); } catch (e) { /* нет места — не страшно, данные уже в базе */ }
        localStorage.removeItem(STORAGE_KEY);
      } else {
        try {                                        // резервную копию через 30 дней убираем
          const b = JSON.parse(localStorage.getItem(STORAGE_KEY + ".backup") || "null");
          if (b && Date.now() - b.at > 30 * 864e5) localStorage.removeItem(STORAGE_KEY + ".backup");
        } catch (e) { /* пусто */ }
      }
    }
  },

  normalize() {
    if (!this.data || this.data.version !== 1) {
      this.data = { version: 1, tasks: [], occurrences: [], goals: [] };
    }
    this.data.notes ||= [];
    this.data.notified ||= {};
    // Миграция: одна цель (goalId) → список целей (goalIds).
    let migrated = false;
    for (const t of this.data.tasks) {
      if (Array.isArray(t.goalIds)) continue;
      t.goalIds = t.goalId ? [t.goalId] : [];
      delete t.goalId;
      migrated = true;
    }
    // Id выполнения = задача|дата: так два устройства не создадут два выполнения одного дня.
    const seen = new Map();
    for (const o of this.data.occurrences) {
      const key = occId(o.taskId, o.date);
      const prev = seen.get(key);
      if (prev) {                                     // дубль — оставляем более «продвинутый»
        const rank = x => ({ done: 3, started: 2, skipped: 1, planned: 0 }[x.status] || 0);
        if (rank(o) > rank(prev)) Object.assign(prev, o, { id: key });
        o._dup = true; migrated = true;
        continue;
      }
      if (o.id !== key) { o.id = key; migrated = true; }
      seen.set(key, o);
    }
    this.data.occurrences = this.data.occurrences.filter(o => !o._dup);
    if (migrated) this.persist();
    this.data.lastClosedDate ||= dateKey(addDays(new Date(), -1));
  },

  save() {
    this.dropIndex();
    if (DB.off || !DB.ready) {
      if (window.Sync) Sync.track();        // отправить изменения в облако; ставит updatedAt
      this.persist();
      return;
    }
    // Один проход: база находит изменившиеся записи, синхронизация смотрит только их, потом они пишутся на устройство.
    const ch = DB.diff(this.data);
    if (window.Sync) Sync.trackSubset(ch.changed, ch.dels);
    DB.commit(ch);
  },

  // Записать на устройство: в IndexedDB — только изменившиеся записи, иначе весь объект в localStorage.
  persist() {
    if (DB.off || !DB.ready) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data)); } catch (e) { console.error(e); } return; }
    DB.sync(this.data);
  },

  // --- задачи ---
  getTask(id) { const t = this.taskIndex().get(id); return t && t.id === id ? t : undefined; },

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

  // Удалить целиком, но сохранить прошлые выполненные/пропущенные дни для истории.
  deleteTaskKeepHistory(id) {
    const today = dateKey();
    const keep = this.data.occurrences.some(o => o.taskId === id && o.date < today && (o.status === "done" || o.status === "skipped"));
    if (!keep) return this.deleteTask(id);
    const t = this.getTask(id);
    t.deletedFrom = today;
    this.data.occurrences = this.data.occurrences.filter(o => o.taskId !== id || o.date < today);
    this.save();
  },

  // Убрать один день: отметка за этот день стирается, повтор в этот день больше не появится.
  removeDay(id, date) {
    const t = this.getTask(id);
    if (!t) return;
    this.data.occurrences = this.data.occurrences.filter(o => !(o.taskId === id && o.date === date));
    const left = this.data.occurrences.some(o => o.taskId === id);
    if (t.once === date || (t.deletedFrom && !left)) { this.deleteTask(id); return; }   // от задачи ничего не осталось
    t.skipDates = [...new Set([...(t.skipDates || []), date])].sort();
    // Старые убранные дни в прошлом больше не нужны — список не растёт бесконечно.
    const old = dateKey(addDays(new Date(), -60));
    t.skipDates = t.skipDates.filter(k => k >= old);
    this.save();
  },

  // Вернуть задачу и её отметки как были (для «Отменить»).
  restoreTask(task, occ) {
    const i = this.data.tasks.findIndex(t => t.id === task.id);
    if (i >= 0) this.data.tasks[i] = task; else this.data.tasks.push(task);
    const ids = new Set(occ.map(o => o.id));
    this.data.occurrences = this.data.occurrences.filter(o => !ids.has(o.id)).concat(occ);
    this.save();
  },

  // --- выполнения за дату ---
  // «Оглавление»: задача|дата → выполнение. Перестраивается само, если массив заменили или его длина изменилась,
  // и сбрасывается при каждом сохранении (синхронизация может менять записи на месте).
  _occIdx: null, _occArr: null, _occLen: -1,
  occIndex() {
    const arr = this.data.occurrences;
    if (this._occArr !== arr || this._occLen !== arr.length || !this._occIdx) {
      this._occIdx = new Map();
      for (const o of arr) this._occIdx.set(o.taskId + "|" + o.date, o);
      this._occArr = arr; this._occLen = arr.length;
    }
    return this._occIdx;
  },
  _taskIdx: null, _taskArr: null, _taskLen: -1,
  taskIndex() {
    const arr = this.data.tasks;
    if (this._taskArr !== arr || this._taskLen !== arr.length || !this._taskIdx) {
      this._taskIdx = new Map(arr.map(t => [t.id, t]));
      this._taskArr = arr; this._taskLen = arr.length;
    }
    return this._taskIdx;
  },
  dropIndex() { this._occIdx = null; this._taskIdx = null; },

  findOccurrence(taskId, date) {
    const o = this.occIndex().get(taskId + "|" + date);
    return o && o.taskId === taskId && o.date === date ? o : undefined;
  },

  // Возвращает выполнение за дату, создавая его при первом обращении.
  ensureOccurrence(taskId, date) {
    let o = this.findOccurrence(taskId, date);
    if (!o) {
      const task = this.getTask(taskId);
      o = {
        id: occId(taskId, date), taskId, date, status: "planned",
        startedAt: null, finishedAt: null,
        timerDuration: task ? task.duration : null,
        conclusion: "", comment: "",
      };
      this.data.occurrences.push(o);
      this.occIndex().set(taskId + "|" + date, o); this._occLen = this.data.occurrences.length;
    }
    return o;
  },

  // --- цели ---
  getGoal(id) { return this.data.goals.find(g => g.id === id); },
};

/* ================= Утилиты ================= */

function occId(taskId, date) { return `${taskId}|${date}`; }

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

const _minutes = new Map();
function toMinutes(hhmm) {
  let v = _minutes.get(hhmm);
  if (v === undefined) {
    const [h, m] = String(hhmm).split(":").map(Number);
    v = h * 60 + m;
    _minutes.set(hhmm, v);
  }
  return v;
}

function formatRepeat(t) {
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
const emo = (e, text) => (Settings.data.emoji ? `${e} ${text}` : text);

function formatReminder(min) {
  return min > 0 ? emo("🔔", `за ${min} мин`) : "без напоминания";
}

// Задача с таймером — та, у которой задана длительность. Без неё задача — просто напоминание:
// свайп вправо сразу отмечает её выполненной (без таймера и без окна вывода).
const hasTimer = t => Number(t && t.duration) > 0;

function formatDuration(min) {
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} ч ${m} мин` : `${h} ч`;
}

// Бывает ли задача в этот день: разовая — только в свою дату, остальные — по дням недели.
// skipDates — дни, убранные по одному; deletedFrom — задача удалена целиком с этой даты (прошлое остаётся в истории).
function occursOn(task, d) {
  const key = dateKey(d);
  if (task.deletedFrom && key >= task.deletedFrom) return false;
  if (task.skipDates && task.skipDates.includes(key)) return false;
  return task.once ? task.once === key : task.repeatDays.includes(d.getDay());
}

// Задача не удалена целиком — её показываем в списках (цели, пустой экран).
function isActive(t) { return !t.deletedFrom; }
function activeTasks() { return Store.data.tasks.filter(isActive); }

// Ближайший день недели (начиная с завтра), когда задача повторяется.
function nextDayName(task) {
  if (task.once) return formatDateHuman(parseDateKey(task.once));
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

const UPCOMING_DAYS = 7;   // сколько следующих дней показывать под сегодняшними задачами

function todayTasks() {
  return tasksOn(new Date());
}


function isDone(task, date) {
  const o = Store.findOccurrence(task.id, date);
  return !!o && o.status === "done";
}

// Одноразовые анимации: какую строку подсветить при следующей отрисовке.
const flash = { added: null, done: null, started: null };

function prefersReducedMotion() {
  return document.documentElement.dataset.motion === "off";
}

// FLIP: запоминаем положение карточек до перерисовки (в координатах документа)…
function snapshotRows(list) {
  const map = new Map();
  list.querySelectorAll(".task[data-id]").forEach(r => {
    const rect = r.getBoundingClientRect();
    map.set(r.dataset.id, { top: rect.top + scrollY, height: rect.height });
  });
  return map;
}

// …и после перерисовки плавно переводим их из старого положения в новое.
// Новая задача появляется над списком и «спускается» на своё место, раздвигая соседей.
function playFlip(list, before, addedId) {
  const easing = "cubic-bezier(.25, .9, .3, 1)";
  const addedRow = addedId && list.querySelector(`.task[data-id="${CSS.escape(addedId)}"]`);

  // Если новая карточка окажется за краем экрана — сначала прокручиваем к ней.
  if (addedRow) {
    const r = addedRow.getBoundingClientRect();
    const bottomBar = innerWidth < 768 ? 90 : 20;
    if (r.bottom > innerHeight - bottomBar || r.top < 0) {
      scrollTo({ top: scrollY + r.top - innerHeight / 3, behavior: "instant" });
    }
  }

  const docTop = el => el.getBoundingClientRect().top + scrollY;
  let travel = 0;
  if (addedRow) {
    // Старт — верх списка или верх экрана, если список ушёл вверх; минимум 70px пути.
    const from = Math.max(docTop(list), scrollY + 20);
    travel = Math.max(70, docTop(addedRow) - from + 30);
  }
  const duration = addedRow ? Math.min(1300, 750 + travel * 0.5) : 380;

  list.querySelectorAll(".task[data-id]").forEach(row => {
    if (row === addedRow) return;
    const old = before.get(row.dataset.id);
    if (!old) return;
    const nowTop = docTop(row), nowH = row.getBoundingClientRect().height;
    const dy = old.top - nowTop;
    if (Math.abs(dy) > 0.5) {
      // Соседи раздвигаются чуть позже, когда новая карточка «долетает».
      row.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }],
        { duration: addedRow ? duration * 0.7 : duration, delay: addedRow ? duration * 0.25 : 0, easing, fill: "backwards" });
    }
    if (Math.abs(old.height - nowH) > 1) {
      row.animate([{ height: old.height + "px" }, { height: nowH + "px" }], { duration: 350, easing });
    }
  });

  if (addedRow) {
    addedRow.classList.add("is-flying");
    const a = addedRow.animate([
      { transform: `translateY(${-travel}px) scale(.92)`, opacity: 0, offset: 0 },
      { transform: `translateY(${-travel}px) scale(1.02)`, opacity: 1, offset: .18 },
      { transform: "translateY(0) scale(1.02)", opacity: 1, offset: .85 },
      { transform: "none", opacity: 1, offset: 1 },
    ], { duration, easing: "ease-in-out" });
    a.onfinish = a.oncancel = () => addedRow.classList.remove("is-flying");
  }
}

// Всё, что ниже списка (кнопка «новая задача», завтра, вчера), — тоже плавно, вместе с карточками.
function snapshotBelow() {
  return [document.getElementById("add-btn"), ...document.querySelectorAll("#upcoming .up-day")]
    .map(e => [DayStack.belowKey(e), e.getBoundingClientRect().top + scrollY]);
}
function playBelow(before, added) {
  if (!before) return;
  const map = new Map(before);
  const els = [document.getElementById("add-btn"), ...document.querySelectorAll("#upcoming .up-day")];
  els.forEach(e => {
    const old = map.get(DayStack.belowKey(e));
    if (old == null) return;
    const dy = old - (e.getBoundingClientRect().top + scrollY);
    if (Math.abs(dy) > .5) e.animate([{ transform: `translate3d(0,${dy}px,0)` }, { transform: "translate3d(0,0,0)" }],
      { duration: added ? 700 : 380, delay: added ? 250 : 0, easing: "cubic-bezier(.25, .9, .3, 1)", fill: "backwards" });
  });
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

/* ================= Свайпы, как в iPhone =================
 * Свайп только открывает кнопки под карточкой; действие — по нажатию на кнопку.
 *   planned: вправо → «Начать», влево → «Удалить»
 *   started: влево → «Завершить»
 *   done:    вправо → «Вернуть»
 */
const SWIPE_ACTIONS = {
  planned: { lead: "start", trail: "delete" },
  reminder: { lead: "check", trail: "delete" },     // напоминание без таймера
  started: { trail: "finish" },
  done:    { lead: "undo" },
  future:  { trail: "delete" },
};
const ACTION_LOOK = {
  start:  ["▶", "Начать"],
  check:  ["✓", "Выполнено"],
  finish: ["✓", "Завершить"],
  undo:   ["↺", "Вернуть"],
  delete: ["", "Удалить"],
};
const SWIPE_OPEN = 104;          // ширина открытой кнопки
const EASE = "transform .34s cubic-bezier(.22, .9, .3, 1)";
let openRow = null;              // открытая карточка (одна на экран)

function setX(li, card, x, animate) {
  card.style.transition = animate ? EASE : "none";
  card.style.transform = x ? `translateX(${x}px)` : "";
  li.dataset.swipe = x > 0 ? "right" : x < 0 ? "left" : "";
}

function openSwipe(li, side) {
  if (openRow && openRow !== li) closeSwipe(openRow);
  const card = li.querySelector(".task-card");
  setX(li, card, side === "right" ? SWIPE_OPEN : -SWIPE_OPEN, true);
  li.classList.add("is-open");
  li.dataset.open = side;
  openRow = li;
}

function closeSwipe(li) {
  if (!li) return;
  const card = li.querySelector(".task-card");
  card.style.transition = EASE;
  card.style.transform = "";
  li.classList.remove("is-open");
  delete li.dataset.open;
  if (openRow === li) openRow = null;
  // Подложку прячем, когда карточка доехала.
  setTimeout(() => { if (!li.classList.contains("is-open")) li.dataset.swipe = ""; }, 340 / animRate());
}

function attachSwipe(li, card, status) {
  const acts = SWIPE_ACTIONS[status] || {};
  // Насколько можно сдвинуть карточку: только в стороны, где есть кнопки.
  const limit = v => {
    const max = v > 0 ? (acts.lead ? SWIPE_OPEN : 0) : (acts.trail ? SWIPE_OPEN : 0);
    const a = Math.abs(v), sgn = Math.sign(v);
    if (a <= max) return v;
    return sgn * (max + Math.min((a - max) * 0.2, 24));   // за кнопку — только чуть-чуть, «резинка»
  };
  const startOffset = () => li.dataset.open === "right" ? SWIPE_OPEN : li.dataset.open === "left" ? -SWIPE_OPEN : 0;
  const decide = x => {
    // Отпустили: открываем кнопку, если сдвинули больше чем на треть её ширины.
    if (x > SWIPE_OPEN * 0.35 && acts.lead) openSwipe(li, "right");
    else if (x < -SWIPE_OPEN * 0.35 && acts.trail) openSwipe(li, "left");
    else closeSwipe(li);
  };

  /* --- палец и мышь: карточка идёт за пальцем, но не дальше кнопки --- */
  let startX = 0, startY = 0, base = 0, x = 0, dragging = false, decided = false, id = null;
  card.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    if (openRow && openRow !== li) closeSwipe(openRow);
    id = e.pointerId; startX = e.clientX; startY = e.clientY;
    base = startOffset(); x = base; dragging = false; decided = false;
  });
  card.addEventListener("pointermove", e => {
    if (e.pointerId !== id) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (!decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      decided = true;
      dragging = Math.abs(dx) > Math.abs(dy);         // вертикально — это прокрутка
      if (!dragging) { id = null; return; }
      card.setPointerCapture(id);
    }
    x = limit(base + dx);
    setX(li, card, x, false);
  });
  const end = e => {
    if (e.pointerId !== id) return;
    id = null;
    if (!dragging) return;
    li.dataset.justSwiped = "1";
    setTimeout(() => { delete li.dataset.justSwiped; }, 50);
    // Если тянули из открытого положения назад — закрываем.
    if (base && Math.sign(x) === Math.sign(base) && Math.abs(x) < Math.abs(base) * 0.65) closeSwipe(li);
    else decide(x);
  };
  card.addEventListener("pointerup", end);
  card.addEventListener("pointercancel", end);

  /* --- трекпад Mac: жест = намерение, без слежения за пальцами ---
   * Копим горизонтальный сдвиг; как только он явно в одну сторону —
   * плавно открываем (или закрываем) кнопку анимацией и до конца жеста,
   * включая инерцию macOS, все события игнорируем. Поэтому ничего не
   * «убегает» и не дёргается. */
  let acc = 0, busy = false, quiet = 0;
  li.addEventListener("wheel", e => {
    const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (!busy && acc === 0 && !horizontal) return;      // вертикальная прокрутка списка
    e.preventDefault();
    clearTimeout(quiet);
    quiet = setTimeout(() => { acc = 0; busy = false; }, 180);   // жест закончен
    if (busy) return;
    acc += -e.deltaX;                                   // вправо пальцами = положительное
    if (Math.abs(acc) < 24) return;
    busy = true;
    const side = acc > 0 ? "right" : "left";
    const opposite = { right: "left", left: "right" }[side];
    if (li.dataset.open === opposite) closeSwipe(li);   // свайп обратно — закрыть
    else if (side === "right" && acts.lead) openSwipe(li, "right");
    else if (side === "left" && acts.trail) openSwipe(li, "left");
    else {
      // В эту сторону кнопок нет — короткий «упор», чтобы было понятно.
      card.animate([{ transform: "none" }, { transform: `translateX(${side === "right" ? 10 : -10}px)` }, { transform: "none" }],
        { duration: 260, easing: "ease-out" });
    }
  }, { passive: false });
}

// Тап мимо открытой карточки закрывает её.
document.addEventListener("pointerdown", e => {
  if (openRow && !openRow.contains(e.target)) closeSwipe(openRow);
});

function runSwipeAction(li, kind) {
  const id = li.dataset.id;
  if (openRow === li) openRow = null;
  if (kind === "start" || kind === "check") {
    // Сначала карточка плавно возвращается на место, потом — переход в «идёт» (таймер) или «выполнено».
    const act = () => kind === "start" ? startTask(id, li) : checkTask(id);
    if (prefersReducedMotion()) return act();
    closeSwipe(li);
    const card = li.querySelector(".task-card");
    let ran = false;
    const go = () => { if (!ran) { ran = true; act(); } };
    // Ждём, пока карточка реально встанет на место (transitionend может прийти от прошлого открытия).
    const t0 = performance.now();
    const wait = () => {
      if (ran) return;
      const dx = card.getBoundingClientRect().left - li.getBoundingClientRect().left;
      if (Math.abs(dx) < .5 || performance.now() - t0 > 700) go(); else requestAnimationFrame(wait);
    };
    requestAnimationFrame(wait);
  }
  else if (kind === "finish") { closeSwipe(li); finishTask(id); }   // карточка уезжает на место, пока открывается окно вывода
  else if (kind === "undo") undoTask(id);
  else if (kind === "delete") deleteDayWithUndo(id, li.dataset.date);
}

function render() {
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
function openDoneView(taskId, date, editable = false) {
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

function openTaskForm(taskId, goalId = null) {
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
function deleteDayWithUndo(id, date) {
  const task = Store.getTask(id);
  if (!task) return;
  if (task.once === date) return deleteTaskWithUndo(id, date);     // разовая — это и есть вся задача
  const before = { ...task, skipDates: [...(task.skipDates || [])] };
  const occ = Store.data.occurrences.filter(o => o.taskId === id && o.date === date).map(o => ({ ...o }));
  const sel = `[data-id="${CSS.escape(id)}"][data-date="${date}"]`;
  const row = document.querySelector(`.task${sel}`);
  if (openRow === row) openRow = null;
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
  if (rows.includes(openRow)) openRow = null;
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

function renderHistoryIfOpen() {
  if (!document.getElementById("view-history").hidden) renderHistory();
}

// «Отменить»: строки раскрываются по высоте, и карточка въезжает обратно с той стороны, куда уехала.
function animateRowsIn(sel, fromDate = null) {
  if (prefersReducedMotion()) return;
  const r = animRate();
  const rows = [...document.querySelectorAll(`.task${sel}, .h-item${sel}`)]
    .filter(x => x.offsetParent && (!fromDate || x.dataset.date >= fromDate));
  rows.forEach((row, i) => {
    const delay = Math.min(i, 6) * 45 / r;
    const h = row.offsetHeight, mb = parseFloat(getComputedStyle(row).marginBottom) || 0;
    const card = row.querySelector(".task-card") || row;
    row.style.overflow = "hidden";
    row.animate([{ height: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" }, { height: h + "px", marginBottom: mb + "px" }],
      { duration: 260 / r, delay, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "backwards" })
      .onfinish = () => { row.style.overflow = ""; };
    card.animate([{ transform: "translate3d(-105%,0,0)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 380 / r, delay: delay + 140 / r, easing: "cubic-bezier(.16, 1, .3, 1)", fill: "backwards" });
  });
}

// Карточки/строки уезжают влево и схлопываются, потом remove() перерисовывает экран.
// rows — одна строка или список (при удалении всех повторов уезжают все сразу, с небольшим каскадом).
function animateRowOut(rows, remove) {
  rows = (Array.isArray(rows) ? rows : [rows]).filter(Boolean);
  if (!rows.length || prefersReducedMotion()) return remove();
  // Если окно ещё закрывается — начинаем, когда оно уйдёт, чтобы анимации не наслаивались.
  const closing = document.querySelector("dialog.is-closing");
  if (closing) return setTimeout(() => animateRowOut(rows.filter(r => r.isConnected), remove), 120);
  const r = animRate();
  let left = 0, done = false;
  const finish = () => { if (!done) { done = true; remove(); } };
  // День в истории, у которого уходят все строки, схлопывается целиком.
  const sections = new Set();
  for (const row of rows) {
    const day = row.closest(".h-day");
    if (day && [...day.querySelectorAll(".h-item")].every(x => rows.includes(x))) sections.add(day);
  }
  const targets = [...rows.filter(row => ![...sections].some(sec => sec.contains(row))), ...sections];
  // История: только скольжение влево (transform/opacity), потом одна перерисовка, и оставшиеся строки/дни
  // плавно подтягиваются на новые места (FLIP). Без анимации высоты — поэтому без рывка в конце.
  if (rows.some(x => x.closest("#history"))) {
    const dur = 300 / r;
    let n = targets.length;
    targets.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
    let vi = 0;
    targets.forEach(t => {
      // Лёгкая волна — только у видимых строк; невидимые уходят сразу, чтобы не держать пустое место.
      const rc = t.getBoundingClientRect();
      const visible = rc.bottom > 0 && rc.top < innerHeight;
      const delay = visible ? Math.min(vi++, 5) * 30 / r : 0;
      t.animate([{ transform: "translate3d(0,0,0)", opacity: 1 }, { transform: "translate3d(-110%,0,0)", opacity: 0 }],
        { duration: visible ? dur : 1, delay, easing: "cubic-bezier(.5, 0, .75, .3)", fill: "forwards" })
        .onfinish = () => { if (--n === 0) settle(); };
    });
    const keyOf = e => e.classList.contains("h-day") ? "d|" + e.dataset.date : "i|" + e.dataset.id + "|" + e.dataset.date;
    const settle = () => {
      if (done) return; done = true;
      const old = new Map();
      document.querySelectorAll("#history .h-day, #history .h-item").forEach(e => old.set(keyOf(e), e.getBoundingClientRect()));
      // Высота «карточки дня» (белый прямоугольник) — тоже запоминаем, чтобы она уменьшалась плавно, а не рывком.
      const oldH = new Map([...document.querySelectorAll("#history .h-day")].map(d => [d.dataset.date, d.querySelector(".h-list")?.getBoundingClientRect().height]));
      remove();
      document.querySelectorAll("#history .h-day").forEach(d => {
        const ul = d.querySelector(".h-list"), h0 = oldH.get(d.dataset.date);
        if (!ul || h0 == null) return;
        const h1 = ul.getBoundingClientRect().height;
        if (Math.abs(h0 - h1) > .5) {
          // На Mac список дня растянут (flex: 1) — на время анимации отключаем, иначе высота не анимируется.
          ul.style.overflow = "hidden"; ul.style.flex = "none";
          ul.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: 420 / r, easing: "cubic-bezier(.32, .72, 0, 1)" })
            .onfinish = () => { ul.style.overflow = ""; ul.style.flex = ""; };
        }
      });
      const moved = [];
      document.querySelectorAll("#history .h-day, #history .h-item").forEach(e => {
        const o = old.get(keyOf(e));
        if (!o) return;
        const n2 = e.getBoundingClientRect();
        const dx = o.left - n2.left, dy = o.top - n2.top;
        if (Math.abs(dx) > .5 || Math.abs(dy) > .5) moved.push([e, dx, dy]);
      });
      // Строки внутри сдвинувшегося дня не двигаем отдельно — день едет целиком.
      const movedDays = new Set(moved.filter(([e]) => e.classList.contains("h-day")).map(([e]) => e));
      moved.forEach(([e, dx, dy]) => {
        const day = e.classList.contains("h-item") ? e.closest(".h-day") : null;
        let mx = dx, my = dy;
        if (day && movedDays.has(day)) {
          const d = moved.find(([x]) => x === day);
          mx = dx - d[1]; my = dy - d[2];
          if (Math.abs(mx) < .5 && Math.abs(my) < .5) return;
        }
        e.animate([{ transform: `translate3d(${mx}px,${my}px,0)` }, { transform: "translate3d(0,0,0)" }],
          { duration: 420 / r, easing: "cubic-bezier(.32, .72, 0, 1)" });
      });
    };
    setTimeout(() => settle(), 2500);
    return;
  }
  targets.forEach((row, i) => {
    const delay = Math.min(i, 6) * 45 / r;
    const isSection = sections.has(row);
    const slide = isSection ? row : row.querySelector(".task-card") || row;
    const h = row.offsetHeight;
    const mb = parseFloat(getComputedStyle(row).marginBottom) || 0;
    row.style.overflow = "hidden";
    left++;
    slide.animate([{ transform: "translate3d(0,0,0)", opacity: 1 }, { transform: "translate3d(-105%,0,0)", opacity: 0 }],
      { duration: 260 / r, delay, easing: "cubic-bezier(.4, 0, .7, .2)", fill: "forwards" });
    row.animate([{ height: h + "px", marginBottom: mb + "px" }, { height: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px", borderTopWidth: "0px" }],
      { duration: 280 / r, delay: delay + 200 / r, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" })
      .onfinish = () => { if (--left === 0) finish(); };
  });
  setTimeout(finish, 1500);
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

function activeOccurrence() {
  return Store.data.occurrences.find(o => o.status === "started");
}

// Свайп вправо = подтверждение старта; таймер — на длительность из задачи.
function startTask(taskId, li) {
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

function undoTask(taskId) {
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
  if (openRow === row) { openRow = null; }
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
function finishTask(taskId) {
  const o = Store.findOccurrence(taskId, dateKey());
  if (!o || o.status !== "started") return;
  if (openRow) closeSwipe(openRow);
  FinishDialog.open(taskId);
}

// Напоминание: отметить выполненным одним движением, вывод можно дописать потом в Истории.
function checkTask(taskId) {
  const o = Store.ensureOccurrence(taskId, dateKey());
  if (o.status === "done") return;
  Object.assign(o, { startedAt: null, timerDuration: null });
  completeTask(taskId, o.conclusion || "");
}

function completeTask(taskId, conclusion) {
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

/* ================= Конец дня: звезда и стопка «День завершён» =================
 * Когда все задачи дня выполнены, карточки собираются в одну стопку, завтрашние выходят на первый план.
 * Нажатие на стопку раскрывает список, «Свернуть» — собирает обратно. Состояние — на сегодняшнюю дату. */
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C12.7 6.6 17.4 11.3 24 12C17.4 12.7 12.7 17.4 12 24C11.3 17.4 6.6 12.7 0 12C6.6 11.3 11.3 6.6 12 0Z"/></svg>';
const DayStack = {
  KEY: "planner.dayStack",
  holdOpen: false,           // пока идёт финальная анимация — список ещё развёрнут
  state() {
    try {
      const s = JSON.parse(localStorage.getItem(this.KEY));
      if (s && s.date === dateKey()) return s;
    } catch (e) { /* пусто */ }
    return { date: dateKey(), expanded: false };
  },
  save(patch) { localStorage.setItem(this.KEY, JSON.stringify({ ...this.state(), ...patch, date: dateKey() })); },

  node(tasks, date) {
    const li = el("li", "day-stack");
    const card = el("button", "day-stack-card");
    card.type = "button";
    const star = el("span", "day-stack-star");
    star.innerHTML = STAR_SVG;
    const body = el("span", "day-stack-body");
    const n = tasks.length;
    const word = n % 10 === 1 && n % 100 !== 11 ? "задача" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "задачи" : "задач";
    body.append(el("span", "day-stack-title", "День завершён"), el("span", "day-stack-sub", `${n} ${word} · нажмите, чтобы посмотреть`));
    card.append(star, body, el("span", "day-stack-chev", "›"));
    card.setAttribute("aria-label", `День завершён, ${n} ${word}. Показать.`);
    card.addEventListener("click", () => this.expand());
    li.append(card);
    return li;
  },
  collapseRow() {
    const li = el("li", "day-stack-bar");
    li.append(el("span", null, "День завершён"));
    const b = el("button", "link-btn", "Свернуть");
    b.type = "button";
    b.addEventListener("click", () => this.collapse());
    li.append(b);
    return li;
  },

  // Общие параметры движения: одно движение, быстрый старт и мягкая остановка (как в iOS).
  EASE: "cubic-bezier(.32, .72, 0, 1)",

  // То, что ниже списка (кнопка «Новая задача», завтра, вчера), едет одновременно со стопкой.
  // После render() блоки «завтра/вчера» — новые элементы, поэтому сопоставляем по ключу, а не по ссылке.
  belowEls() { return [document.getElementById("add-btn"), ...document.querySelectorAll("#upcoming .up-day")]; },
  belowKey(e) { return e.id || (e.classList.contains("is-tomorrow") ? "tomorrow" : e.classList.contains("is-yesterday") ? "yesterday" : e.className); },
  snapBelow() { return new Map(this.belowEls().map(e => [this.belowKey(e), e.getBoundingClientRect().top])); },
  flipFrom(_unused, before, dur) {
    this.belowEls().forEach(e => {
      const old = before.get(this.belowKey(e));
      if (old == null) return;
      const dy = old - e.getBoundingClientRect().top;
      if (Math.abs(dy) > .5) e.animate([{ transform: `translate3d(0,${dy}px,0)` }, { transform: "translate3d(0,0,0)" }],
        { duration: dur, easing: this.EASE });
    });
  },

  // Слой поверх экрана с копиями карточек: двигаем копии, а сам список уже в конечном виде — одна перестройка, без рывков.
  overlay() {
    const view = document.getElementById("view-tasks");
    const layer = el("div", "stack-layer");
    view.append(layer);
    return layer;
  },
  cloneAt(layer, row, z) {
    const vr = document.getElementById("view-tasks").getBoundingClientRect();
    const rr = row.getBoundingClientRect();
    const c = row.cloneNode(true);
    c.classList.remove("anim-done", "anim-start", "is-open");
    c.removeAttribute("data-swipe");
    c.querySelectorAll(".swipe-action").forEach(x => x.remove());
    const card = c.querySelector(".task-card");
    if (card) { card.style.transform = ""; card.style.opacity = "1"; card.style.animation = "none"; }
    c.querySelectorAll("*").forEach(x => { x.style.animation = "none"; });
    Object.assign(c.style, { position: "absolute", left: (rr.left - vr.left) + "px", top: (rr.top - vr.top) + "px",
      width: rr.width + "px", height: rr.height + "px", zIndex: String(z), margin: "0", willChange: "transform, opacity" });
    layer.append(c);
    return { c, rr };
  },

  // Свернуть в стопку. finale = true — после сборки гаснет текст, проявляется «День завершён», мерцает звезда.
  // Геометрия стопки для i-й карточки: верх — к верху стопки (+6/12 px у нижних), высота обрезается до высоты стопки,
  // ширина у нижних — на 24/48 px меньше. Так копии в конце движения совпадают со стопкой и её краями пиксель в пиксель.
  stackPose(i, rr, sr, radius) {
    const k = Math.min(i, 2);
    return {
      ty: sr.top + k * 6 - rr.top,
      sx: k ? (rr.width - 24 * k) / rr.width : 1,
      clip: `inset(0 0 ${Math.max(0, rr.height - sr.height)}px 0 round ${radius})`,
      op: i > 2 ? 0 : 1,
    };
  },

  // Свернуть в стопку (по эталонному видео, одинаково для «Свернуть» и конца дня, телефон и Mac):
  // 0–380 мс  карточки поднимаются и заходят под верхнюю, текст на них гаснет во время подъёма (к 300 мс);
  // 380–620   пауза с пустой стопкой;
  // 620–840   проявляется «День завершён», звезда медленно «открывается» (680–1280).
  collapse(finale = false) {
    const list = document.getElementById("task-list");
    const rows = [...list.querySelectorAll(":scope > .task")];
    const bar = list.querySelector(".day-stack-bar");
    this.holdOpen = false;
    this.save({ expanded: false });
    if (prefersReducedMotion() || !rows.length) { render(); return; }
    // Конец дня на Mac — в 2 раза медленнее (просьба владельца); «Свернуть» и телефон — как в эталоне.
    // Финал дня (просьбы владельца): на телефоне весь финал в 1,5 раза медленнее;
    // на Mac всё в 2 раза медленнее, но надпись и звезда начинаются сразу после короткой паузы, как при «Свернуть».
    const mac = animRate() < 1;
    const k = finale ? (mac ? 2 : 1.5) : 1;
    const T = Object.fromEntries(Object.entries(this.T).map(([n, v]) => [n, v * k])), dur = T.move;
    T.starGap = 60 * k;
    if (finale && mac) {
      T.label = T.move + (this.T.label - this.T.move);    // загораются раньше: пауза после подъёма как при «Свернуть», скорость — ×2
    }
    this.busy(T.label + T.starGap + T.starIn + 100);
    const radius = getComputedStyle(rows[0].querySelector(".task-card")).borderRadius;
    const layer = this.overlay();
    const clones = rows.map((row, i) => this.cloneAt(layer, row, rows.length - i));
    if (bar) { const b = this.cloneAt(layer, bar, 0); b.c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150 * k, easing: "ease-out", fill: "forwards" }); }
    const before = this.snapBelow();
    render();                                              // конечный вид: стопка (пока без надписи)
    const stack = list.querySelector(".day-stack");
    const card = stack.querySelector(".day-stack-card");
    this.flipFrom(null, before, dur);
    const sr = card.getBoundingClientRect();
    this.reveal = { start: performance.now(), T, k };
    this.applyReveal(stack);
    clones.forEach(({ c, rr }, i) => {
      const p = this.stackPose(i, rr, sr, radius);
      c.animate([{ transform: "translate3d(0,0,0)", clipPath: `inset(0 0 0 0 round ${radius})`, opacity: 1 },
        { transform: `translate3d(0,${p.ty}px,0) scaleX(${p.sx})`, clipPath: p.clip, opacity: p.op }],
        { duration: dur, easing: this.EASE, fill: "forwards" });
      c.querySelectorAll(".task-card > *").forEach(x => x.animate([{ opacity: 1 }, { opacity: 0 }],
        { duration: T.textOut, delay: T.text, easing: "ease-in-out", fill: "both" }));
    });
    // Копии к этому моменту совпадают с пустой стопкой пиксель в пиксель — убираем их без шва.
    setTimeout(() => layer.remove(), T.text + T.textOut + 40 * k);
  },
  // Тайминги по эталону (30 кадров/с, запись с Mac): одинаковые на всех устройствах.
  T: { move: 380, text: 0, textOut: 300, label: 620, labelIn: 220, starIn: 600 },

  // Раскрыть: карточки выезжают из стопки на свои места (обратная геометрия), всё ниже едет вместе с ними.
  expand() {
    this.reveal = null;
    this.save({ expanded: true });
    const list = document.getElementById("task-list");
    if (prefersReducedMotion()) { render(); return; }
    const dur = this.T.move;
    this.busy(dur + 400);
    const sr = list.querySelector(".day-stack-card").getBoundingClientRect();
    const before = this.snapBelow();
    render();
    this.flipFrom(null, before, dur);
    const rows = [...list.querySelectorAll(":scope > .task")];
    const radius = rows[0] ? getComputedStyle(rows[0].querySelector(".task-card")).borderRadius : "14px";
    rows.forEach((row, i) => {
      const rr = row.getBoundingClientRect();
      const p = this.stackPose(i, rr, sr, radius);
      row.style.position = "relative";
      row.style.zIndex = String(rows.length - i);
      row.animate([{ transform: `translate3d(0,${p.ty}px,0) scaleX(${p.sx})`, clipPath: p.clip, opacity: i > 2 ? 0 : 1 },
        { transform: "translate3d(0,0,0)", clipPath: `inset(0 0 0 0 round ${radius})`, opacity: 1 }],
        { duration: dur, easing: this.EASE }).onfinish = () => { row.style.zIndex = ""; };
      if (i > 0) row.querySelectorAll(".task-card > *").forEach(x => x.animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 240, delay: dur * .55, easing: "ease-out", fill: "backwards" }));
    });
    const bar = list.querySelector(".day-stack-bar");
    if (bar) bar.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: dur * .3, easing: "ease-out", fill: "backwards" });
  },

  // Появление надписи и звезды. Если список перерисуют посреди анимации, новая стопка продолжает её с того же места.
  reveal: null,
  applyReveal(stack) {
    const rv = this.reveal;
    if (!rv || !stack || prefersReducedMotion()) return;
    const { T, k } = rv, el = performance.now() - rv.start;
    if (el > T.label + T.starGap + T.starIn) { this.reveal = null; return; }
    const star = stack.querySelector(".day-stack-star");
    // Звезда «открывает глаз»: медленно растёт и разгорается, чуть позже надписи.
    star.animate([{ opacity: 0, transform: "scale(.5)" }, { opacity: 1, transform: "none" }],
      { duration: T.starIn, delay: T.label + T.starGap - el, easing: "cubic-bezier(.25, .1, .25, 1)", fill: "backwards" });
    [stack.querySelector(".day-stack-body"), stack.querySelector(".day-stack-chev")].forEach(x =>
      x.animate([{ opacity: 0 }, { opacity: 1 }], { duration: T.labelIn, delay: T.label - el, easing: "ease-out", fill: "backwards" }));
  },

  // Пока идёт анимация стопки, фоновые перерисовки (синхронизация, минутный тик) ждут — иначе звезда и надпись появились бы рывком.
  busyUntil: 0,
  busy(ms) { this.busyUntil = Math.max(this.busyUntil, performance.now() + ms); },
  // Последняя задача выполнена: дождаться анимации галочки, потом сложить в стопку.
  finale() {
    if (prefersReducedMotion()) { this.holdOpen = false; render(); return; }
    this.busy(1150 / animRate() + 200);
    setTimeout(() => this.collapse(true), 1150 / animRate());
  },
};

// Ближайшая дата после `after` (не включая), когда задача повторяется.
function nextTaskDate(task, after = new Date()) {
  if (task.once) return task.once > dateKey(after) ? parseDateKey(task.once) : null;
  for (let i = 1; i <= 21; i++) {
    const d = addDays(after, i);
    if (occursOn(task, d)) return d;
  }
  return null;
}

function formatDateHuman(d) {
  const today = dateKey(), key = dateKey(d);
  if (key === today) return "сегодня";
  if (key === dateKey(addDays(new Date(), 1))) return "завтра";
  return d.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "long" });
}

const FinishDialog = {
  setup() {
    this.dlg = document.getElementById("finish-dialog");
    this.form = document.getElementById("finish-form");
    this.f = this.form.elements;
    document.getElementById("finish-cancel").addEventListener("click", () => this.dlg.close());
    document.getElementById("finish-next").addEventListener("click", () => this.submitConclusion());
    document.getElementById("next-skip").addEventListener("click", () => this.done());
    document.getElementById("next-save").addEventListener("click", () => {
      const text = this.f.nextComment.value.trim();
      if (text && this.nextDate) {
        Store.ensureOccurrence(this.taskId, dateKey(this.nextDate)).comment = text;
        Store.save();
      }
      this.done();
    });
    this.form.addEventListener("submit", e => e.preventDefault());
    // Cmd/Ctrl+Enter — дальше.
    this.form.addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        (this.step === 1 ? document.getElementById("finish-next") : document.getElementById("next-save")).click();
      }
    });
  },

  open(taskId) {
    const t = Store.getTask(taskId);
    this.taskId = taskId;
    this.form.reset();
    document.getElementById("finish-error").textContent = "";
    document.getElementById("finish-title").textContent = `Как прошло «${t.title}»?`;
    const o = Store.findOccurrence(taskId, dateKey());
    const mins = Math.round((Date.now() - new Date(o.startedAt).getTime()) / 60000);
    document.getElementById("finish-note").textContent = `Заняло ${formatDuration(Math.max(1, mins))} из ${formatDuration(o.timerDuration)}.`;
    this.show(1);
    this.dlg.showModal();
    document.getElementById("finish-title").focus({ preventScroll: true });
  },

  show(step) {
    this.step = step;
    this.form.querySelectorAll(".step").forEach(s => { s.hidden = Number(s.dataset.step) !== step; });
  },

  submitConclusion() {
    const text = this.f.conclusion.value.trim();
    if (!text) {
      document.getElementById("finish-error").textContent = "Напишите вывод — хотя бы пару слов.";
      this.f.conclusion.focus();
      return;
    }
    this.conclusion = text;
    const t = Store.getTask(this.taskId);
    this.nextDate = nextTaskDate(t);
    const next = this.nextDate && Store.findOccurrence(t.id, dateKey(this.nextDate));
    // Комментарий на следующую дату уже есть — второй шаг не показываем.
    if (!this.nextDate || (next && next.comment)) { this.done(); return; }
    document.getElementById("next-note").textContent = `Следующий раз — ${formatDateHuman(this.nextDate)}, в ${t.startTime}.`;
    this.show(2);
  },

  done() {
    // Анимацию завершения запускаем, когда окно уже закрылось, — чтобы её было видно целиком.
    const id = this.taskId, text = this.conclusion;
    let ran = false;
    const go = () => { if (!ran) { ran = true; completeTask(id, text); } };
    this.dlg.addEventListener("close", go, { once: true });
    setTimeout(go, 600);
    this.dlg.close();
  },
};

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
function notifyOnce(key, title, body) {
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
      if (hasTimer(t)) notifyOnce(`${date}|${t.id}|start`, `Пора начинать: ${t.title}`, "Откройте задачу и нажмите «Начать».");
      else notifyOnce(`${date}|${t.id}|start`, `Пора: ${t.title}`, "Сделали? Свайп вправо — отметить выполненным.");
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
  defaults: { mode: "auto", lightShade: "light", darkShade: "dark", accent: "#2f6fed", notifications: false, hintSeen: false, motion: "on", emoji: true },

  load() {
    try { this.data = { ...this.defaults, ...JSON.parse(localStorage.getItem(this.KEY) || "{}") }; }
    catch (e) { this.data = { ...this.defaults }; }
    // Миграция: «Valise» / оттенок «Rude» → режим «Rude» (Авто · Светлый · Тёмный · Rude).
    let mig = false;
    if ("style" in this.data) { if (this.data.style === "valise") this.data.mode = "rude"; delete this.data.style; mig = true; }
    if (this.data.lightShade === "rude" || this.data.darkShade === "rude") {
      this.data.mode = "rude";
      if (this.data.lightShade === "rude") this.data.lightShade = this.defaults.lightShade;
      if (this.data.darkShade === "rude") this.data.darkShade = this.defaults.darkShade;
      mig = true;
    }
    if (mig) this.save();
  },
  save() { localStorage.setItem(this.KEY, JSON.stringify(this.data)); },
  set(patch) { Object.assign(this.data, patch); this.save(); this.apply(); this.renderControls(); },

  isDark() {
    const m = this.data.mode;
    // Rude: белая или чёрная — по системе, как «Авто».
    return m === "dark" || ((m === "auto" || m === "rude") && matchMedia("(prefers-color-scheme: dark)").matches);
  },

  apply() {
    const h = document.documentElement;
    const dark = this.isDark();
    h.dataset.theme = dark ? "dark" : "light";
    h.dataset.shade = dark ? this.data.darkShade : this.data.lightShade;
    // Оттенок «Rude»: строгий стиль, белый фон + чёрный акцент (в тёмном — чёрный фон + белый акцент).
    const rude = this.data.mode === "rude";
    h.dataset.style = rude ? "rude" : "default";
    const accent = rude ? (dark ? "#f5f5f5" : "#0a0a0a") : this.data.accent;
    h.style.setProperty("--accent", accent);
    const m = this.data.motion;
    h.dataset.motion = (m === "off" || (m === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches)) ? "off" : "on";
    h.style.setProperty("--on-accent", isLight(accent) ? (rude ? "#000000" : "#1c1c1e") : "#ffffff");
    // Цвет строки состояния браузера/iPhone = цвет фона.
    requestAnimationFrame(() => {
      document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
    });
  },

  setup() {
    this.load();
    this.apply();
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.apply());

    document.getElementById("emoji-switch").addEventListener("change", e => {
      this.set({ emoji: e.target.checked });
      if (typeof render === "function" && Store.data) { render(); renderHistory(); }
    });
    document.querySelectorAll("#mode-control [data-mode]").forEach(b =>
      b.addEventListener("click", () => this.set({ mode: b.dataset.mode })));
    document.querySelectorAll("#motion-control [data-motion]").forEach(b =>
      b.addEventListener("click", () => this.set({ motion: b.dataset.motion })));


    const swatch = (shade, key, theme) => {
      const b = el("button", "swatch");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.key = key; b.dataset.value = shade.id;
      const preview = el("span", "swatch-preview");
      const pastel = c => `color-mix(in srgb, var(--accent) ${c}, #ffffff)`;
      preview.style.setProperty("--pv-bg", shade.bg === "pastel" ? pastel("12%") : shade.bg);
      preview.style.setProperty("--pv-card", shade.bg === "pastel" ? pastel("4%") : shade.card);
      if (shade.accent) preview.style.setProperty("--accent", shade.accent);
      if (shade.strict) b.classList.add("is-strict");
      preview.append(el("span", "swatch-card"));
      b.append(preview, el("span", "swatch-name", shade.name));
      // Только выбираем оттенок. Режим меняется переключателем «Режим».
      b.addEventListener("click", () => this.set({ [key]: shade.id }));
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
    const modes = [...document.querySelectorAll("#mode-control [data-mode]")];
    modes.forEach(b => b.setAttribute("aria-checked", String(b.dataset.mode === d.mode)));
    document.querySelector("#mode-control .seg-thumb").style.setProperty("--i", modes.findIndex(b => b.dataset.mode === d.mode));
    const rudeNow = d.mode === "rude";
    document.querySelectorAll(".setting.color-only").forEach(x => { x.hidden = rudeNow; });
    document.getElementById("mode-hint").textContent = rudeNow ? "Контрастная тема: днём белая с чёрным, ночью чёрная с белым — по системе. Фон и акцент задаёт тема." : "";
    const motions = [...document.querySelectorAll("#motion-control [data-motion]")];
    motions.forEach(b => b.setAttribute("aria-checked", String(b.dataset.motion === d.motion)));
    document.querySelector("#motion-control .seg-thumb").style.setProperty("--i", motions.findIndex(b => b.dataset.motion === d.motion));
    const sysReduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("motion-hint").textContent = sysReduce
      ? "В системе включено «Уменьшить движение»: при варианте «Как в системе» анимаций не будет."
      : "";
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
    document.getElementById("emoji-switch").checked = !!d.emoji;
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

let viewSwitch = null;

// «Ещё» в форме задачи: плавное раскрытие и сворачивание вместо рывка.
function setupSmoothDetails(details) {
  const summary = details.querySelector("summary");
  const body = () => [...details.children].filter(c => c !== summary);
  summary.addEventListener("click", e => {
    if (prefersReducedMotion()) return;
    e.preventDefault();
    const r = animRate();
    const parts = body();
    const wrapH = () => parts.reduce((s, p) => s + p.offsetHeight + (parseFloat(getComputedStyle(p).marginTop) || 0) + (parseFloat(getComputedStyle(p).marginBottom) || 0), 0);
    details.getAnimations({ subtree: true }).forEach(a => a.finish());
    if (!details.open) {
      details.open = true;
      const h = wrapH();
      parts.forEach(p => p.animate([{ opacity: 0, transform: "translate3d(0,-6px,0)" }, { opacity: 1, transform: "none" }],
        { duration: 300 / r, delay: 60 / r, easing: "cubic-bezier(.16, 1, .3, 1)", fill: "backwards" }));
      details.animate([{ height: summary.offsetHeight + "px" }, { height: summary.offsetHeight + h + "px" }],
        { duration: 340 / r, easing: "cubic-bezier(.16, 1, .3, 1)" }).onfinish = () => details.scrollIntoView({ block: "nearest", behavior: "smooth" });
      details.style.overflow = "hidden";
      setTimeout(() => { details.style.overflow = ""; }, 360 / r);
    } else {
      const h = details.offsetHeight;
      details.style.overflow = "hidden";
      parts.forEach(p => p.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 / r, fill: "forwards" }));
      details.animate([{ height: h + "px" }, { height: summary.offsetHeight + "px" }],
        { duration: 280 / r, easing: "cubic-bezier(.4, 0, .2, 1)" }).onfinish = () => {
        details.open = false;
        details.style.overflow = "";
        details.getAnimations({ subtree: true }).forEach(a => a.cancel());
      };
    }
  });
}

// Иконка вкладки слегка «подпрыгивает» при нажатии, как в iOS.
function bounceIcon(tab) {
  const icon = tab.querySelector(".tab-icon");
  if (!icon || prefersReducedMotion()) return;
  icon.animate([
    { transform: "scale(1)" }, { transform: "scale(.82)", offset: .3 },
    { transform: "scale(1.12)", offset: .65 }, { transform: "scale(1)" },
  ], { duration: 420 / animRate(), easing: "ease-out" });
}

function setupViews() {
  document.querySelectorAll(".tab[data-view]").forEach(tab => {
    tab.addEventListener("click", () => {
      if (tab.disabled || tab.classList.contains("is-active")) return;
      const tabs = [...document.querySelectorAll(".tab[data-view]")];
      const prevTab = tabs.find(t => t.classList.contains("is-active"));
      const dir = prevTab && tabs.indexOf(tab) < tabs.indexOf(prevTab) ? -1 : 1;   // вправо по вкладкам — экран приходит справа
      document.querySelectorAll(".tab").forEach(t => t.classList.toggle("is-active", t === tab));
      bounceIcon(tab);
      const from = [...document.querySelectorAll(".view")].find(v => !v.hidden);
      const to = document.getElementById(`view-${tab.dataset.view}`);
      const show = () => {
        document.querySelectorAll(".view").forEach(v => { v.hidden = v !== to; v.style.animation = "none"; });
        if (tab.dataset.view === "history") { stripMonth = 0; renderHistory(); }
        if (tab.dataset.view === "goals") renderGoals();
        if (tab.dataset.view === "page") Page.render();
        window.scrollTo(0, 0);
        if (!prefersReducedMotion()) to.animate([
          { opacity: 0, transform: `translate3d(${dir * 18}px,0,0)` }, { opacity: 1, transform: "none" },
        ], { duration: 190 / animRate(), easing: "cubic-bezier(.16, 1, .3, 1)" });
      };
      // Всего ~0,3 с, как раньше: старый экран тает (0,11 с), новый въезжает (0,19 с).
      if (!from || from === to || prefersReducedMotion()) return show();
      viewSwitch && viewSwitch.cancel();
      viewSwitch = from.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translate3d(${-dir * 10}px,0,0)` }],
        { duration: 110 / animRate(), easing: "ease-in" });
      viewSwitch.onfinish = () => { viewSwitch = null; show(); };
      viewSwitch.oncancel = () => { viewSwitch = null; };
    });
  });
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

function dayTitle(key) {
  const d = parseDateKey(key);
  const diff = Math.round((d - parseDateKey(dateKey())) / 86400000);
  const rel = { 0: "Сегодня", 1: "Завтра", [-1]: "Вчера" }[diff];
  const full = d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long",
    ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  const f = full.replace(" г.", "");
  return rel ? [rel, f] : [f.charAt(0).toUpperCase() + f.slice(1), ""];
}

function tasksOn(d) {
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

function renderHistory() {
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
let stripMonth = 0;              // смещение в месяцах от текущего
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

function setupDateStrip() {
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


/* ================= Цели =================
 * Дерево: у цели есть parentId (null — верхний уровень). Задача может относиться к нескольким целям (goalIds);
 * привязка делается из окна цели.
 * Прогресс цели — выполненные из прошедших и сегодняшних выполнений её задач и задач всех подцелей. */
const collapsedGoals = new Set();

function childGoals(parentId) {
  return Store.data.goals.filter(g => (g.parentId || null) === parentId);
}

function goalDescendants(id) {
  const out = [];
  const walk = pid => childGoals(pid).forEach(g => { out.push(g.id); walk(g.id); });
  walk(id);
  return out;
}

// Цели в порядке дерева с глубиной — для выпадающих списков.
function goalsFlat(excludeId) {
  const skip = excludeId ? new Set([excludeId, ...goalDescendants(excludeId)]) : new Set();
  const out = [];
  const walk = (pid, depth) => childGoals(pid).forEach(g => {
    if (skip.has(g.id)) return;
    out.push({ g, depth });
    walk(g.id, depth + 1);
  });
  walk(null, 0);
  return out;
}

function goalPath(id) {
  const parts = [];
  for (let g = Store.getGoal(id); g; g = g.parentId && Store.getGoal(g.parentId)) parts.unshift(g.title);
  return parts.join(" › ");
}

function goalProgress(id) {
  const ids = new Set([id, ...goalDescendants(id)]);
  const taskIds = new Set(Store.data.tasks.filter(t => (t.goalIds || []).some(g => ids.has(g))).map(t => t.id));
  const today = dateKey();
  let done = 0, total = 0;
  for (const o of Store.data.occurrences) {
    if (!taskIds.has(o.taskId) || o.date > today) continue;
    if (o.status === "done") { done++; total++; }
    else if (o.status === "skipped") total++;
  }
  return { tasks: taskIds.size, done, total };
}

function goalRow(g) {
  const kids = childGoals(g.id);
  const li = el("li", "goal");
  li.dataset.id = g.id;
  const row = el("div", "goal-row");
  row.tabIndex = 0;
  row.setAttribute("role", "button");

  const tog = el("button", "goal-toggle");
  tog.type = "button";
  if (kids.length) {
    const collapsed = collapsedGoals.has(g.id);
    tog.textContent = "›";
    tog.classList.toggle("is-open", !collapsed);
    tog.setAttribute("aria-label", collapsed ? "Развернуть" : "Свернуть");
    tog.addEventListener("click", e => {
      e.stopPropagation();
      collapsed ? collapsedGoals.delete(g.id) : collapsedGoals.add(g.id);
      renderGoals();
    });
  } else {
    tog.classList.add("is-leaf");
    tog.tabIndex = -1;
    tog.setAttribute("aria-hidden", "true");
  }
  row.append(tog);

  const body = el("div", "goal-body");
  body.append(el("p", "goal-title", g.title));
  const p = goalProgress(g.id);
  const meta = [];
  if (kids.length) meta.push(`${kids.length} ${plural(kids.length, "подцель", "подцели", "подцелей")}`);
  if (p.tasks) meta.push(`${p.tasks} ${plural(p.tasks, "задача", "задачи", "задач")}`);
  if (p.total) meta.push(`выполнено ${p.done} из ${p.total}`);
  if (meta.length) body.append(el("p", "goal-meta", meta.join(" · ")));
  if (g.comment) body.append(el("p", "goal-comment", g.comment));
  if (p.total) {
    const bar = el("div", "goal-bar");
    const fill = el("span");
    fill.style.width = `${Math.round(p.done / p.total * 100)}%`;
    bar.append(fill);
    body.append(bar);
  }
  row.append(body);
  if (p.total) row.append(el("span", "goal-pct", `${Math.round(p.done / p.total * 100)}%`));

  const add = el("button", "goal-add-sub", "+");
  add.type = "button";
  add.title = "Добавить подцель";
  add.setAttribute("aria-label", `Добавить подцель в «${g.title}»`);
  add.addEventListener("click", e => { e.stopPropagation(); GoalDialog.open(null, g.id); });
  row.append(add);

  row.addEventListener("click", () => { if (!GoalDrag.justDropped) GoalDialog.open(g.id); });
  GoalDrag.attach(row, g.id);
  row.addEventListener("keydown", e => { if (e.key === "Enter") GoalDialog.open(g.id); });
  li.append(row);

  if (kids.length && !collapsedGoals.has(g.id)) {
    const ul = el("ul", "goal-tree");
    ul.append(...kids.map(goalRow));
    li.append(ul);
  }
  return li;
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function renderGoals() {
  const tree = document.getElementById("goal-tree");
  document.getElementById("goal-hint").hidden = Store.data.goals.length < 2;
  const roots = childGoals(null);
  tree.replaceChildren(...roots.map(goalRow));
  if (!roots.length) {
    const empty = el("li", "empty");
    empty.append(el("p", null, "Целей пока нет. Цель — то, к чему ведут задачи: «Здоровье», «Немецкий B1»."));
    const b = el("button", "link-btn", "Добавить первую цель");
    b.type = "button";
    b.addEventListener("click", () => GoalDialog.open(null, null));
    empty.append(b);
    tree.append(empty);
  }
}

/* Перетаскивание целей: мышь — сразу после сдвига, палец — долгое нажатие.
 * Бросок на середину цели — сделать подцелью, на верх/низ строки — поставить перед/после,
 * в пустое место под деревом — на верхний уровень. В собственную ветку бросить нельзя. */
const GoalDrag = {
  state: null,
  justDropped: false,

  attach(row, id) {
    row.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const st = { id, row, x0: e.clientX, y0: e.clientY, pointerId: e.pointerId, active: false, touch: e.pointerType !== "mouse" };
      this.state = st;
      if (st.touch) st.timer = setTimeout(() => this.start(e.clientX, e.clientY), 380);
      const move = ev => this.move(ev);
      const up = ev => { cleanup(); this.end(ev); };
      const cleanup = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    });
  },

  start(x, y) {
    const st = this.state;
    if (!st || st.active) return;
    st.active = true;
    if (navigator.vibrate) navigator.vibrate(10);
    const r = st.row.getBoundingClientRect();
    // «Призрак»: обёртка двигается за пальцем, а сама карточка внутри приподнимается (масштаб + тень).
    const ghost = el("div", "goal-ghost");
    const card = st.row.cloneNode(true);
    card.classList.add("goal-ghost-card");
    ghost.append(card);
    ghost.style.width = r.width + "px";
    ghost.style.left = r.left + "px";
    ghost.style.top = r.top + "px";
    st.dx = x - r.left; st.dy = y - r.top;
    document.body.append(ghost);
    st.ghost = ghost; st.card = card;
    if (!prefersReducedMotion()) {
      st.lift = card.animate([
        { transform: "none", boxShadow: "0 0 0 rgb(0 0 0 / 0)" },
        { transform: "scale(1.03) rotate(-0.6deg)", boxShadow: "0 14px 34px rgb(0 0 0 / .2)" },
      ], { duration: 200, easing: "cubic-bezier(.2, .9, .3, 1.15)", fill: "forwards" });
    }
    // Линия «сюда встанет» — одна, плавно переезжает между строками.
    const ind = el("div", "goal-drop-line");
    document.body.append(ind);
    st.ind = ind;
    st.row.closest(".goal").classList.add("is-dragging");
    document.body.classList.add("goal-dragging");
    st.blocked = new Set([st.id, ...goalDescendants(st.id)]);
    this.preventScroll = ev => ev.preventDefault();
    document.addEventListener("touchmove", this.preventScroll, { passive: false });
    this.place(x, y);
  },

  move(e) {
    const st = this.state;
    if (!st) return;
    const dist = Math.hypot(e.clientX - st.x0, e.clientY - st.y0);
    if (!st.active) {
      if (st.touch) { if (dist > 8) { clearTimeout(st.timer); this.state = null; } return; }   // палец двигается — это прокрутка
      if (dist > 5) this.start(e.clientX, e.clientY); else return;
    }
    e.preventDefault();
    this.place(e.clientX, e.clientY);
    // Автопрокрутка у краёв экрана.
    const edge = 70;
    if (e.clientY < edge) scrollBy(0, -12); else if (e.clientY > innerHeight - edge) scrollBy(0, 12);
  },

  // Двигает «призрак» и подсвечивает, куда упадёт цель.
  place(x, y) {
    const st = this.state;
    st.ghost.style.transform = `translate3d(${x - st.dx - parseFloat(st.ghost.style.left)}px, ${y - st.dy - parseFloat(st.ghost.style.top)}px, 0)`;
    const prev = st.target;
    st.target = null;
    let into = null, root = false, line = null;
    const under = document.elementFromPoint(x, y);
    const row = under && under.closest(".goal-row:not(.goal-ghost-card)");
    if (row) {
      const tid = row.closest(".goal").dataset.id;
      if (!st.blocked.has(tid)) {
        const r = row.getBoundingClientRect();
        const k = (y - r.top) / r.height;
        const mode = k < 0.25 ? "before" : k > 0.75 ? "after" : "into";
        st.target = { id: tid, mode };
        if (mode === "into") into = row;
        else line = { left: r.left, width: r.width, top: (mode === "before" ? r.top - 5 : r.bottom + 3) + scrollY };
      }
    } else if (under && !under.closest(".tabs") && !under.closest("#goal-tree")) {
      st.target = { id: null, mode: "root" };
      root = true;
    }
    document.querySelectorAll(".goal-row.drop-into").forEach(n => { if (n !== into) n.classList.remove("drop-into"); });
    if (into) into.classList.add("drop-into");
    document.getElementById("goal-tree").classList.toggle("drop-root", root);
    // Линия: появляется на месте, дальше переезжает (transition в CSS).
    const ind = st.ind;
    if (line) {
      const pos = `translate3d(${line.left}px, ${line.top - 1.5}px, 0)`;
      if (!ind.classList.contains("is-on")) {
        ind.style.transition = "none";
        ind.style.transform = pos; ind.style.width = line.width + "px";
        ind.offsetWidth;
        ind.style.transition = "";
        ind.classList.add("is-on");
      } else { ind.style.transform = pos; ind.style.width = line.width + "px"; }
    } else ind.classList.remove("is-on");
    if (st.target && (!prev || prev.id !== st.target.id || prev.mode !== st.target.mode) && navigator.vibrate) navigator.vibrate(4);
  },

  end() {
    const st = this.state;
    this.state = null;
    if (!st) return;
    clearTimeout(st.timer);
    if (!st.active) return;
    document.removeEventListener("touchmove", this.preventScroll);
    document.body.classList.remove("goal-dragging");
    document.getElementById("goal-tree").classList.remove("drop-root");
    st.ind.remove();
    this.justDropped = true;
    setTimeout(() => { this.justDropped = false; }, 50);
    // Запоминаем, где были строки и «призрак», перерисовываем и плавно переводим всё на новые места (FLIP).
    const anim = !prefersReducedMotion();
    const before = new Map();
    if (anim) document.querySelectorAll("#goal-tree .goal[data-id] > .goal-row").forEach(r => before.set(r.parentNode.dataset.id, r.getBoundingClientRect()));
    const g = st.ghost.getBoundingClientRect();
    const fromLift = st.lift ? getComputedStyle(st.card).transform : "none";
    st.ghost.remove();
    const moved = !!st.target;
    if (st.target) this.drop(st.id, st.target);
    renderGoals();
    if (anim) this.flip(before, st, g, fromLift, moved);
  },

  flip(before, st, g, fromLift, moved) {
    const ease = "cubic-bezier(.25, .9, .3, 1)";
    const kids = new Set(goalDescendants(st.id));
    document.querySelectorAll("#goal-tree .goal[data-id] > .goal-row").forEach(row => {
      const id = row.parentNode.dataset.id;
      const r = row.getBoundingClientRect();
      if (id === st.id) {
        // Перетащенная цель «садится» из-под пальца на своё место.
        const dx = g.left - r.left, dy = g.top - r.top;
        row.animate([
          { transform: `translate3d(${dx}px, ${dy}px, 0) ${fromLift === "none" ? "" : fromLift}`, boxShadow: "0 14px 34px rgb(0 0 0 / .2)", zIndex: 5, position: "relative" },
          { transform: "none", boxShadow: "0 0 0 rgb(0 0 0 / 0)", zIndex: 5, position: "relative" },
        ], { duration: moved ? 320 : 280, easing: ease });
        return;
      }
      const b = before.get(id);
      const fade = kids.has(id) ? [{ opacity: .35 }, { opacity: 1 }] : null;
      if (!b) {
        row.animate([{ opacity: 0, transform: "translate3d(0, -6px, 0)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: 80, easing: ease, fill: "backwards" });
        return;
      }
      const dx = b.left - r.left, dy = b.top - r.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) { if (fade) row.animate(fade, { duration: 240, easing: "ease-out" }); return; }
      row.animate([
        { transform: `translate3d(${dx}px, ${dy}px, 0)`, ...(fade ? fade[0] : {}) },
        { transform: "none", ...(fade ? fade[1] : {}) },
      ], { duration: 320, easing: ease });
    });
  },

  drop(id, { id: tid, mode }) {
    const goals = Store.data.goals;
    const g = Store.getGoal(id);
    goals.splice(goals.indexOf(g), 1);
    if (mode === "root") {
      g.parentId = null;
      goals.push(g);
    } else if (mode === "into") {
      g.parentId = tid;
      collapsedGoals.delete(tid);
      goals.push(g);                                    // в конец подцелей
    } else {
      const t = Store.getGoal(tid);
      g.parentId = t.parentId || null;
      goals.splice(goals.indexOf(t) + (mode === "after" ? 1 : 0), 0, g);
    }
    Store.save();
    render();
  },
};

const GoalDialog = {
  setup() {
    this.dlg = document.getElementById("goal-dialog");
    this.form = document.getElementById("goal-form");
    this.f = this.form.elements;
    document.getElementById("goal-add").addEventListener("click", () => this.open(null, null));
    document.getElementById("goal-cancel").addEventListener("click", () => this.dlg.close());
    document.getElementById("goal-delete").addEventListener("click", () => this.remove());
    document.getElementById("goal-pick-task").addEventListener("click", () => {
      const box = document.getElementById("goal-picker");
      box.hidden = !box.hidden;
      this.renderPicker();
    });
    document.getElementById("goal-new-task").addEventListener("click", () => {
      const id = this.commit();
      if (!id) return;
      this.dlg.close();
      renderGoals();
      openTaskForm(null, id);
    });
    this.form.addEventListener("submit", e => { e.preventDefault(); this.save(); });
  },

  open(id, parentId = null) {
    const g = id ? Store.getGoal(id) : null;
    this.form.reset();
    document.getElementById("goal-error").textContent = "";
    document.getElementById("goal-dialog-title").textContent = g ? "Цель" : parentId ? "Новая подцель" : "Новая цель";
    document.getElementById("goal-delete").hidden = !g;
    this.f.goalId.value = g ? g.id : "";
    this.f.title.value = g ? g.title : "";
    this.f.comment.value = g ? g.comment || "" : "";
    const opts = goalsFlat(g && g.id);
    fillSelect(this.f.parentId, ["", ...opts.map(o => o.g.id)], v => {
      if (!v) return "— верхний уровень —";
      const o = opts.find(x => x.g.id === v);
      return `${" ".repeat(o.depth)}${o.g.title}`;
    });
    this.f.parentId.value = g ? g.parentId || "" : parentId || "";

    // Задачи цели: правим копию, сохраняем по «Сохранить».
    this.linked = new Set(g ? Store.data.tasks.filter(t => (t.goalIds || []).includes(g.id)).map(t => t.id) : []);
    document.getElementById("goal-picker").hidden = true;
    this.renderLinked();
    this.dlg.showModal();
    document.getElementById("goal-dialog-title").focus({ preventScroll: true });
  },

  renderLinked() {
    const ul = document.getElementById("goal-tasks");
    ul.replaceChildren();
    const tasks = Store.data.tasks.filter(t => this.linked.has(t.id) && isActive(t));
    if (!tasks.length) ul.append(el("li", "goal-tasks-empty", "Пока нет задач."));
    for (const t of tasks) {
      const li = el("li");
      li.append(el("span", null, `${t.title} · ${formatRepeat(t)}, ${t.startTime}`));
      const x = el("button", "goal-unlink", "✕");
      x.type = "button";
      x.setAttribute("aria-label", `Отвязать «${t.title}»`);
      x.addEventListener("click", () => { this.linked.delete(t.id); this.renderLinked(); this.renderPicker(); });
      li.append(x);
      ul.append(li);
    }
  },

  renderPicker() {
    const box = document.getElementById("goal-picker");
    if (box.hidden) return;
    box.replaceChildren();
    const all = activeTasks().sort((a, b) => a.title.localeCompare(b.title, "ru"));
    if (!all.length) { box.append(el("p", "goal-tasks-empty", "Задач ещё нет.")); return; }
    for (const t of all) {
      const lab = el("label", "goal-pick");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = this.linked.has(t.id);
      cb.addEventListener("change", () => { cb.checked ? this.linked.add(t.id) : this.linked.delete(t.id); this.renderLinked(); });
      lab.append(cb, el("span", null, t.title), el("span", "goal-pick-meta", `${formatRepeat(t)}, ${t.startTime}`));
      box.append(lab);
    }
  },

  // Сохраняет цель и привязки; возвращает id или null, если не заполнено название.
  commit() {
    const title = this.f.title.value.trim();
    if (!title) { document.getElementById("goal-error").textContent = "Введите название цели."; this.f.title.focus(); return null; }
    let id = this.f.goalId.value;
    const parentId = this.f.parentId.value || null;
    if (id) Object.assign(Store.getGoal(id), { title, parentId, comment: this.f.comment.value.trim() });
    else { id = uid(); Store.data.goals.push({ id, title, parentId, comment: this.f.comment.value.trim() }); }
    for (const t of Store.data.tasks) {
      const has = (t.goalIds ||= []).includes(id);
      if (this.linked.has(t.id) && !has) t.goalIds.push(id);
      if (!this.linked.has(t.id) && has) t.goalIds = t.goalIds.filter(g => g !== id);
    }
    if (parentId) collapsedGoals.delete(parentId);
    Store.save();
    return id;
  },

  save() {
    if (!this.commit()) return;
    this.dlg.close();
    renderGoals();
    render();
  },

  // Удаление: подцели поднимаются на уровень выше, задачи переходят к родителю. Можно отменить.
  remove() {
    const id = this.f.goalId.value;
    const g = Store.getGoal(id);
    if (!g) return;
    const snapshot = { goals: Store.data.goals.map(x => ({ ...x })), tasks: Store.data.tasks.map(t => ({ ...t, goalIds: [...(t.goalIds || [])] })) };
    for (const c of Store.data.goals) if (c.parentId === id) c.parentId = g.parentId || null;
    for (const t of Store.data.tasks) {
      if (!(t.goalIds || []).includes(id)) continue;
      t.goalIds = t.goalIds.filter(x => x !== id);
      if (g.parentId && !t.goalIds.includes(g.parentId)) t.goalIds.push(g.parentId);
    }
    Store.data.goals = Store.data.goals.filter(x => x.id !== id);
    Store.save();
    this.dlg.close();
    renderGoals();
    render();
    toast(`Цель «${g.title}» удалена.`, "Отменить", () => {
      Store.data.goals = snapshot.goals;
      Store.data.tasks = snapshot.tasks;
      Store.save();
      renderGoals();
      render();
    });
  },
};

/* ================= Факт дня =================
 * При каждом открытии приложения — новый короткий факт (не тот, что был в прошлый раз).
 * Первый раз вместо факта — подсказка про свайпы. */
const FACTS = [
  "У осьминога три сердца и голубая кровь.",
  "Мёд не портится: съедобный мёд находили в древнеегипетских гробницах.",
  "С точки зрения ботаники банан — ягода, а клубника — нет.",
  "Венера вращается в обратную сторону: Солнце там встаёт на западе.",
  "Сутки на Венере длиннее, чем её год.",
  "Летом Эйфелева башня становится выше примерно на 15 см — металл расширяется от жары.",
  "У улитки тысячи крошечных зубов.",
  "Сова не может вращать глазами, поэтому поворачивает голову почти на 270°.",
  "Молния примерно в пять раз горячее поверхности Солнца.",
  "Свет от Солнца летит до Земли около 8 минут.",
  "Коалы спят до 20 часов в сутки.",
  "Деревьев на Земле больше, чем звёзд в Млечном Пути: около 3 трлн против сотен миллиардов.",
  "Морские выдры во сне держатся за лапы, чтобы их не разнесло течением.",
  "Национальное животное Шотландии — единорог.",
  "Самая короткая война в истории — англо-занзибарская — длилась около 40 минут.",
  "Пчела за всю жизнь делает примерно 1/12 чайной ложки мёда.",
  "В Антарктиде есть «Кровавый водопад» — воду окрашивает в красный оксид железа.",
  "По исследованию 2009 года, новая привычка закрепляется в среднем за 66 дней.",
  "Эффект Зейгарник: незаконченные дела запоминаются лучше, чем законченные.",
  "Человек моргает примерно 15–20 раз в минуту.",
];

function showFact() {
  const box = document.getElementById("fact");
  const text = document.getElementById("fact-text");
  if (!Settings.data.hintSeen) {
    text.textContent = "Свайп по карточке открывает кнопки: вправо — «Выполнено» (у задач с таймером — «Начать»), влево — «Удалить» или «Завершить». Нажатие на карточку — изменить.";
    box.hidden = false;
    Settings.set({ hintSeen: true });      // в следующий раз уже факт
    return;
  }
  const last = Number(localStorage.getItem("planner.lastFact") ?? -1);
  let i = Math.floor(Math.random() * FACTS.length);
  if (i === last) i = (i + 1 + Math.floor(Math.random() * (FACTS.length - 1))) % FACTS.length;
  localStorage.setItem("planner.lastFact", String(i));
  text.textContent = FACTS[i];
  box.hidden = false;
}

/* ================= Прочее ================= */

let toastTimer;
function toast(text, actionLabel, onAction) {
  const node = document.getElementById("toast");
  node.replaceChildren(el("span", null, text));
  if (actionLabel) {
    const b = el("button", "toast-action", actionLabel);
    b.type = "button";
    b.addEventListener("click", () => { hideToast(); clearTimeout(toastTimer); onAction(); });
    node.append(b);
  }
  node.getAnimations().forEach(a => a.cancel());
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, actionLabel ? 5000 : 3000);
}

// Уведомление уезжает вниз и тает.
function hideToast() {
  const node = document.getElementById("toast");
  if (node.hidden) return;
  if (prefersReducedMotion()) { node.hidden = true; return; }
  node.style.pointerEvents = "none";
  node.animate([{ opacity: 1, transform: "translate(-50%, 0)" }, { opacity: 0, transform: "translate(-50%, 16px)" }],
    { duration: 240 / animRate(), easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" })
    .onfinish = a => { node.hidden = true; node.style.pointerEvents = ""; node.getAnimations().forEach(x => x.cancel()); };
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
    Store.data.tasks.push({ id: uid(), title, repeatDays, once: null, startTime, remindBefore, duration, goalIds: goalId ? [goalId] : [] });
  }
  Store.save();
  render();
}


/* ================= Page: запись дня =================
 * На каждый день одна запись — дополнения со временем. В тексте можно писать #хештеги.
 * Наверху — все хештеги; нажатие показывает все дополнения с этим хештегом за все дни,
 * и новое дополнение, написанное там, получает этот хештег само.
 * Дополнение = Note { id, date: "YYYY-MM-DD", text, at: ISO (когда написано), updatedAt }. */
const TAG_RE = /#[\p{L}\p{N}_-]+/gu;
const Page = {
  date: dateKey(),
  tag: null,                 // выбранный хештег (в нижнем регистре, с #) или null
  editing: null,

  // Хештеги прикрепляются к дополнению кнопками (note.tags = ["#работа", …]), в тексте их писать не нужно.
  tagsOf(n) { return n.tags || []; },
  normTag(raw) {
    const t = String(raw).trim().toLowerCase().replace(/^#+/, "").replace(/\s+/g, "_").replace(/[^\p{L}\p{N}_-]/gu, "");
    return t ? "#" + t : "";
  },
  selTags: new Set(),        // хештеги, выбранные для нового дополнения
  editTags: new Set(),       // хештеги в окне правки
  tagTarget: "compose",      // куда добавить новый хештег: compose | edit
  live() { return Store.data.notes.filter(n => !n.deleted); },
  byTime(a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; },
  notesOn(key) { return this.live().filter(n => n.date === key).sort(this.byTime); },
  // Все хештеги: часто используемые и свежие — первыми.
  allTags() {
    const m = new Map();
    for (const n of this.live()) for (const t of this.tagsOf(n)) {
      const x = m.get(t) || { tag: t, count: 0, last: "" };
      x.count++; if (n.at > x.last) x.last = n.at;
      m.set(t, x);
    }
    return [...m.values()].sort((a, b) => b.last.localeCompare(a.last) || b.count - a.count);
  },

  // Перенос: темы первой версии и #хештеги, написанные в тексте, становятся прикреплёнными хештегами.
  migrate() {
    let changed = false;
    for (const n of Store.data.notes) {
      const tags = new Set(n.tags || []);
      if (n.topic) tags.add(this.normTag(n.topic));
      const inText = String(n.text).match(TAG_RE) || [];
      inText.forEach(t => tags.add(t.toLowerCase()));
      if (inText.length) n.text = n.text.replace(TAG_RE, "").replace(/[ \t]{2,}/g, " ").replace(/ +\n/g, "\n").trim() || n.text;
      if ("topic" in n) delete n.topic;
      const arr = [...tags].filter(Boolean);
      if (inText.length || n.topic !== undefined || JSON.stringify(arr) !== JSON.stringify(n.tags || [])) {
        if (arr.length) n.tags = arr; else delete n.tags;
        changed = true;
      }
    }
    if (changed) Store.save();
  },

  setup() {
    const $ = id => document.getElementById(id);
    $("pg-prev").addEventListener("click", () => this.go(-1));
    $("pg-next").addEventListener("click", () => this.go(1));
    $("pg-today").addEventListener("click", () => { this.date = dateKey(); this.render("fade"); });
    $("pg-add").addEventListener("click", () => this.add());
    $("pg-input").addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.add(); }
    });
    // Свайп по экрану влево/вправо — соседний день (как листать страницы).
    let sx = 0, sy = 0, on = false;
    const body = $("pg-body");
    body.addEventListener("touchstart", e => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; on = true; }, { passive: true });
    body.addEventListener("touchend", e => {
      if (!on || this.tag) return; on = false;
      const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) this.go(dx < 0 ? 1 : -1);
    }, { passive: true });
    // Нажатие на #хештег в тексте — открыть его.
    body.addEventListener("click", e => {
      const t = e.target.closest(".pg-tag-inline");
      if (t) { e.stopPropagation(); this.setTag(t.dataset.tag); }
    }, true);

    $("tag-cancel").addEventListener("click", () => $("tag-dialog").close());
    $("tag-save").addEventListener("click", () => this.createTag());
    $("tag-form").addEventListener("submit", e => { e.preventDefault(); this.createTag(); });
    $("note-cancel").addEventListener("click", () => $("note-dialog").close());
    $("note-save").addEventListener("click", () => this.saveEdit());
    $("note-delete").addEventListener("click", () => this.deleteEdit());
  },

  go(step) {
    const d = addDays(parseDateKey(this.date), step);
    if (dateKey(d) > dateKey()) { this.bump(step); return; }       // в будущее записей нет
    this.date = dateKey(d);
    this.render(step);
  },
  bump(step) {
    if (prefersReducedMotion()) return;
    document.getElementById("pg-body").animate([{ transform: "none" }, { transform: `translateX(${-step * 10}px)` }, { transform: "none" }], { duration: 260, easing: "ease-out" });
  },
  setTag(tag) {
    this.tag = tag && tag !== this.tag ? tag : null;
    this.render("fade");
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  },

  // Текст с подсвеченными #хештегами (нажимаются).
  richText(text) {
    const span = el("span", "pg-text");
    let last = 0;
    for (const m of String(text).matchAll(TAG_RE)) {
      span.append(text.slice(last, m.index));
      const t = el("span", "pg-tag-inline", m[0]);
      t.dataset.tag = m[0].toLowerCase();
      span.append(t);
      last = m.index + m[0].length;
    }
    span.append(text.slice(last));
    return span;
  },

  // Ряд кнопок-хештегов: нажатие прикрепляет/открепляет, «+ хештег» — новый.
  drawPicker(boxId, set, target) {
    const box = document.getElementById(boxId);
    const tags = [...new Set([...this.allTags().map(t => t.tag), ...set])];
    const items = tags.map(t => {
      const b = el("button", "pg-chip small", t);
      b.type = "button";
      b.setAttribute("aria-pressed", String(set.has(t)));
      b.addEventListener("click", () => {
        if (set.has(t)) set.delete(t); else set.add(t);
        b.setAttribute("aria-pressed", String(set.has(t)));
        this.pop(b);
      });
      return b;
    });
    const add = el("button", "pg-chip small is-new", "+ хештег");
    add.type = "button";
    add.addEventListener("click", () => {
      this.tagTarget = target;
      document.getElementById("tag-name").value = "";
      document.getElementById("tag-dialog").showModal();
      document.getElementById("tag-name").focus();
    });
    box.replaceChildren(...items, add);
    // Только что созданный хештег «выпрыгивает».
    if (this.freshTag) {
      const b = items.find(x => x.textContent === this.freshTag);
      this.freshTag = null;
      if (b && !prefersReducedMotion()) b.animate([{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "scale(1.08)", offset: .7 }, { opacity: 1, transform: "none" }],
        { duration: 320, easing: "ease-out" });
    }
  },
  createTag() {
    const t = this.normTag(document.getElementById("tag-name").value);
    if (!t) { document.getElementById("tag-name").focus(); return; }
    document.getElementById("tag-dialog").close();
    this.freshTag = t;
    if (this.tagTarget === "edit") { this.editTags.add(t); this.drawPicker("note-tagpick", this.editTags, "edit"); }
    else { this.selTags.add(t); this.drawPicker("pg-tagpick", this.selTags, "compose"); }
  },

  renderTags() {
    const box = document.getElementById("pg-tags");
    const tags = this.allTags();
    const wasHidden = box.hidden;
    box.hidden = !tags.length && !this.tag;
    // Первый хештег: полоса плавно раскрывается, а не толкает страницу рывком.
    if (wasHidden && !box.hidden && Store.data && this.tagsShown && !prefersReducedMotion()) {
      this.afterTags = () => {
        const h = box.getBoundingClientRect().height;
        box.animate([{ height: "0px", opacity: 0, marginBottom: "0px", overflow: "hidden" }, { height: h + "px", opacity: 1, overflow: "hidden" }],
          { duration: 260, easing: "cubic-bezier(.25, .9, .3, 1)" });
      };
    }
    this.tagsShown = true;
    const chip = (label, active, onClick, cls = "") => {
      const b = el("button", `pg-chip ${cls}`.trim(), label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(active));
      b.addEventListener("click", onClick);
      return b;
    };
    const items = [chip("Все записи", !this.tag, () => this.setTag(null))];
    for (const t of tags) items.push(chip(t.tag, this.tag === t.tag, () => this.setTag(t.tag)));
    if (this.tag && !tags.some(t => t.tag === this.tag)) items.push(chip(this.tag, true, () => this.setTag(null)));
    box.replaceChildren(...items);
    const act = box.querySelector('[aria-pressed="true"]');
    if (act) box.scrollLeft = Math.max(0, act.offsetLeft - 16);
    if (this.afterTags) { this.afterTags(); this.afterTags = null; }
  },

  // dir: 1 / -1 — листаем на день вперёд/назад, "fade" — просто сменить.
  render(dir) {
    if (!Store.data) return;
    const $ = id => document.getElementById(id);
    const today = dateKey();
    this.renderTags();
    $("pg-nav").hidden = !!this.tag;
    const body = $("pg-body");
    const frag = [];
    if (this.tag) {
      const notes = this.live().filter(n => this.tagsOf(n).includes(this.tag)).sort((a, b) => this.byTime(b, a));
      $("pg-title").textContent = this.tag;
      const k = notes.length, w = k % 10 === 1 && k % 100 !== 11 ? "дополнение" : [2, 3, 4].includes(k % 10) && ![12, 13, 14].includes(k % 100) ? "дополнения" : "дополнений";
      $("pg-weekday").textContent = `${k} ${w}`;
      if (!notes.length) frag.push(el("p", "pg-empty", "С этим хештегом пока ничего нет. Напишите ниже — хештег добавится сам."));
      // По дням, новые сверху.
      let cur = null, list = null;
      for (const n of notes) {
        if (n.date !== cur) {
          cur = n.date;
          const head = el("button", "pg-day-head", this.dayLabel(n.date));
          head.type = "button";
          head.addEventListener("click", () => { this.tag = null; this.date = n.date; this.render("fade"); });
          list = el("ul", "pg-list card");
          frag.push(head, list);
        }
        list.append(this.noteRow(n));
      }
      $("pg-hint").textContent = "Попадёт в запись за сегодня";
    } else {
      const d = parseDateKey(this.date), yest = dateKey(addDays(new Date(), -1));
      $("pg-title").textContent = this.date === today ? "Сегодня" : this.date === yest ? "Вчера"
        : d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
      $("pg-weekday").textContent = d.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
      $("pg-next").disabled = this.date >= today;
      $("pg-today").hidden = this.date === today;
      const notes = this.notesOn(this.date);
      if (!notes.length) frag.push(el("p", "pg-empty", this.date === today ? "Запись дня пока пуста. Напишите первое дополнение ниже." : "В этот день записей нет."));
      else { const list = el("ul", "pg-list card"); notes.forEach(n => list.append(this.noteRow(n))); frag.push(list); }
      $("pg-hint").textContent = this.date === today ? "" : "Дополнение к записи за этот день";
    }
    body.replaceChildren(...frag);
    if (this.tag && this.pickFor !== this.tag) { this.selTags = new Set([this.tag]); }
    if (!this.tag && this.pickFor) this.selTags = new Set();
    this.pickFor = this.tag;
    this.drawPicker("pg-tagpick", this.selTags, "compose");
    if (dir && !prefersReducedMotion()) {
      // Смена дня/хештега: карточка въезжает, строки проявляются по очереди сверху вниз.
      const x = dir === "fade" ? 0 : dir * 24;
      const ease = "cubic-bezier(.16, 1, .3, 1)";
      body.animate([{ opacity: 0, transform: `translate3d(${x}px,0,0)` }, { opacity: 1, transform: "none" }], { duration: 240, easing: ease });
      [...body.querySelectorAll(".pg-day-head, .pg-note")].slice(0, 10).forEach((r, i) =>
        r.animate([{ opacity: 0, transform: "translate3d(0,6px,0)" }, { opacity: 1, transform: "none" }],
          { duration: 260, delay: 40 + i * 28, easing: ease, fill: "backwards" }));
    }
  },

  // Строка плавно раскрывается по высоте (соседи и поле ввода сдвигаются без рывка).
  growIn(row) {
    if (!row || prefersReducedMotion()) return;
    const h = row.getBoundingClientRect().height;
    const ease = "cubic-bezier(.25, .9, .3, 1)";
    row.animate([{ height: "0px", paddingTop: "0px", paddingBottom: "0px", overflow: "hidden" }, { height: h + "px", overflow: "hidden" }],
      { duration: 260, easing: ease });
    [...row.children].forEach(c => c.animate([{ opacity: 0, transform: "translate3d(0,-6px,0)" }, { opacity: 1, transform: "none" }],
      { duration: 280, delay: 90, easing: ease, fill: "backwards" }));
  },
  // Строка уезжает влево, потом место под ней схлопывается.
  collapseOut(row, done) {
    if (!row || prefersReducedMotion()) { done(); return; }
    const list = row.parentNode;
    const target = list.children.length === 1 ? list : row;            // последняя строка дня — уходит вся карточка
    const head = target === list && list.previousElementSibling && list.previousElementSibling.matches(".pg-day-head") ? list.previousElementSibling : null;
    const h = target.getBoundingClientRect().height;
    row.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translate3d(-40px,0,0)" }], { duration: 200, easing: "ease-in", fill: "forwards" })
      .onfinish = () => {
        target.style.overflow = "hidden";
        target.animate([{ height: h + "px" }, { height: "0px", paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px", borderWidth: "0px" }],
          { duration: 220, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" }).onfinish = done;
        if (head) {
          const hh = head.getBoundingClientRect().height;
          head.style.overflow = "hidden";
          head.animate([{ height: hh + "px", opacity: 1 }, { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginTop: "0px", marginBottom: "0px" }],
            { duration: 220, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
        }
      };
  },
  row(id) { return document.querySelector(`#pg-body .pg-note[data-id="${CSS.escape(id)}"]`); },
  pop(b) {
    if (prefersReducedMotion()) return;
    b.animate([{ transform: "scale(1)" }, { transform: "scale(1.1)" }, { transform: "scale(1)" }], { duration: 240, easing: "cubic-bezier(.3, 1.4, .5, 1)" });
  },

  dayLabel(key) {
    const d = parseDateKey(key), today = dateKey(), yest = dateKey(addDays(new Date(), -1));
    if (key === today) return "Сегодня";
    if (key === yest) return "Вчера";
    return d.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "long", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  },

  noteRow(n) {
    const li = el("li", "pg-note");
    li.dataset.id = n.id;
    li.tabIndex = 0;
    const main = el("div", "pg-main");
    main.append(el("span", "pg-text", n.text));
    const tags = this.tagsOf(n);
    if (tags.length) {
      const row = el("div", "pg-note-tags");
      for (const t of tags) {
        const b = el("button", "pg-tag-pill", t);
        b.type = "button";
        b.addEventListener("click", e => { e.stopPropagation(); this.setTag(t); });
        row.append(b);
      }
      main.append(row);
    }
    li.append(el("span", "pg-time", new Date(n.at).toTimeString().slice(0, 5)), main);
    li.addEventListener("click", () => this.edit(n.id));
    li.addEventListener("keydown", e => { if (e.key === "Enter") this.edit(n.id); });
    return li;
  },

  add() {
    const input = document.getElementById("pg-input");
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    // Внутри хештега — запись за сегодня, этот хештег уже выбран.
    const date = this.tag ? dateKey() : this.date;
    const tags = [...this.selTags];
    const n = { id: uid(), date, text, at: new Date().toISOString(), ...(tags.length ? { tags } : {}) };
    Store.data.notes.push(n);
    Store.save();
    input.value = "";
    this.selTags = new Set(this.tag ? [this.tag] : []);
    const wasEmpty = !!document.querySelector("#pg-body .pg-empty");
    this.render();
    const row = this.row(n.id);
    if (wasEmpty && row && !prefersReducedMotion()) {
      row.closest(".pg-list").animate([{ opacity: 0, transform: "translate3d(0,8px,0) scale(.98)" }, { opacity: 1, transform: "none" }],
        { duration: 300, easing: "cubic-bezier(.16, 1, .3, 1)" });
    } else this.growIn(row);
  },

  edit(id) {
    const n = Store.data.notes.find(x => x.id === id);
    if (!n) return;
    this.editing = id;
    const at = new Date(n.at);
    document.getElementById("note-meta").textContent = `Запись за ${this.dayLabel(n.date).toLowerCase()} · добавлено ${at.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })} в ${at.toTimeString().slice(0, 5)}`;
    document.getElementById("note-text").value = n.text;
    this.editTags = new Set(this.tagsOf(n));
    this.drawPicker("note-tagpick", this.editTags, "edit");
    document.getElementById("note-dialog").showModal();
    document.getElementById("note-title").focus({ preventScroll: true });
  },
  saveEdit() {
    const n = Store.data.notes.find(x => x.id === this.editing);
    const text = document.getElementById("note-text").value.trim();
    if (!n) return;
    if (!text) { document.getElementById("note-text").focus(); return; }
    n.text = text;
    const tags = [...this.editTags];
    if (tags.length) n.tags = tags; else delete n.tags;
    Store.save();
    document.getElementById("note-dialog").close();
    const old = this.row(n.id), h0 = old && old.getBoundingClientRect().height;
    this.render();
    // Если текст стал длиннее/короче — строка плавно меняет высоту.
    const r1 = this.row(n.id);
    if (r1 && h0 && !prefersReducedMotion()) {
      const h1 = r1.getBoundingClientRect().height;
      if (Math.abs(h1 - h0) > 1) r1.animate([{ height: h0 + "px", overflow: "hidden" }, { height: h1 + "px", overflow: "hidden" }], { duration: 260, easing: "cubic-bezier(.25, .9, .3, 1)" });
    }
    // Изменённое дополнение мягко подсвечивается.
    const row = this.row(n.id);
    if (row && !prefersReducedMotion()) { row.classList.remove("is-flash"); row.offsetWidth; row.classList.add("is-flash"); }
  },
  deleteEdit() {
    const i = Store.data.notes.findIndex(x => x.id === this.editing);
    if (i < 0) return;
    const [n] = Store.data.notes.splice(i, 1);
    Store.save();
    document.getElementById("note-dialog").close();
    const done = () => {
      this.render();
      const empty = document.querySelector("#pg-body .pg-empty");
      if (empty && !prefersReducedMotion()) empty.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
      toast("Дополнение удалено.", "Отменить", () => {
        Store.data.notes.push(n); Store.save();
        const wasEmpty = !!document.querySelector("#pg-body .pg-empty");
        this.render();
        const row = this.row(n.id);
        if (wasEmpty && row && !prefersReducedMotion()) row.closest(".pg-list").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
        else this.growIn(row);
      });
    };
    // Диалог закрывается своей анимацией — строка уходит после него.
    setTimeout(() => this.collapseOut(this.row(n.id), done), prefersReducedMotion() ? 0 : 120);
  },

  // Открыть день и подсветить дополнение (из поиска).
  open(date, noteId) {
    this.tag = null;
    this.date = date > dateKey() ? dateKey() : date;
    const tab = document.querySelector('.tab[data-view="page"]');
    if (!tab.classList.contains("is-active")) tab.click();
    setTimeout(() => {
      this.render();
      const row = noteId && document.querySelector(`#pg-body .pg-note[data-id="${CSS.escape(noteId)}"]`);
      if (row) { row.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" }); row.classList.add("is-flash"); }
    }, 360);
  },
};


/* Календарь на Page: месяц, дни с записями отмечены точкой, нажатие — открыть запись этого дня. */
const PageCal = {
  month: null,
  init() {
    this.btn = document.getElementById("pg-cal-btn");
    this.box = document.getElementById("pg-cal");
    this.btn.addEventListener("click", () => (this.box.hidden ? this.open() : this.collapse()));
    document.getElementById("pg-cal-prev").addEventListener("click", () => this.shift(-1));
    document.getElementById("pg-cal-next").addEventListener("click", () => this.shift(1));
  },
  open() {
    const d = parseDateKey(Page.date);
    this.month = new Date(d.getFullYear(), d.getMonth(), 1);
    this.draw();
    this.box.hidden = false;
    this.btn.setAttribute("aria-expanded", "true");
    this.btn.classList.add("is-on");
    if (!prefersReducedMotion()) {
      const h = this.box.offsetHeight;
      this.box.style.overflow = "hidden";
      this.box.animate([{ height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px" }, { height: h + "px", opacity: 1 }],
        { duration: 380 / animRate(), easing: "cubic-bezier(.16, 1, .3, 1)" }).onfinish = () => { this.box.style.overflow = ""; };
    }
  },
  collapse() {
    if (this.box.hidden || this.closing) return;
    this.btn.setAttribute("aria-expanded", "false");
    this.btn.classList.remove("is-on");
    const end = () => { this.closing = false; this.box.hidden = true; this.box.style.overflow = ""; };
    if (prefersReducedMotion()) return end();
    this.closing = true;
    this.box.style.overflow = "hidden";
    const a = this.box.animate([{ height: this.box.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px" }],
      { duration: 340 / animRate(), easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
    a.onfinish = () => { end(); a.cancel(); };
  },
  shift(n) { this.month = new Date(this.month.getFullYear(), this.month.getMonth() + n, 1); this.draw(); },
  draw() {
    const today = dateKey(), m = this.month, now = new Date();
    document.getElementById("pg-cal-title").textContent =
      m.toLocaleDateString("ru-RU", { month: "long", ...(m.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) }).replace(" г.", "");
    document.getElementById("pg-cal-next").disabled = m >= new Date(now.getFullYear(), now.getMonth(), 1);
    const withNotes = new Set(Page.live().map(n => n.date));
    const grid = document.getElementById("pg-cal-grid");
    const cells = [];
    const lead = (m.getDay() + 6) % 7;                         // неделя с понедельника
    for (let i = 0; i < lead; i++) cells.push(el("span"));
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    for (let n = 1; n <= days; n++) {
      const key = dateKey(new Date(m.getFullYear(), m.getMonth(), n));
      const b = el("button", "cal-day", String(n));
      b.type = "button";
      if (key > today) b.disabled = true;
      if (key === today) b.classList.add("is-today");
      if (withNotes.has(key)) b.classList.add("has-dot");
      if (key === Page.date && !Page.tag) b.classList.add("is-selected");
      b.addEventListener("click", () => {
        const dir = key < Page.date ? -1 : key > Page.date ? 1 : "fade";
        Page.tag = null;
        Page.date = key;
        this.draw();
        Page.render(dir);
        setTimeout(() => this.collapse(), 260 / animRate());   // дать увидеть выбранный день
      });
      cells.push(b);
    }
    grid.replaceChildren(...cells);
  },
};

/* ================= Общий поиск =================
 * Одна строка ищет по названиям задач, выводам и комментариям, целям и дополнениям записей дня.
 * Без учёта регистра и «ё/е». Нажатие открывает найденное на своём месте. */
const Search = {
  norm(s) { return String(s || "").toLowerCase().replace(/ё/g, "е"); },
  setup() {
    document.querySelectorAll(".search-open").forEach(b => b.addEventListener("click", () => this.open()));
    const input = document.getElementById("search-input");
    let t = 0;
    input.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => this.run(input.value), 120); });
    document.getElementById("search-close").addEventListener("click", () => document.getElementById("search-dialog").close());
    document.getElementById("search-form").addEventListener("submit", e => { e.preventDefault(); input.blur(); });
  },
  open() {
    const input = document.getElementById("search-input");
    document.getElementById("search-dialog").showModal();
    input.focus();
    input.select();
    this.run(input.value);
  },
  // Кусочек текста вокруг совпадения, совпадение — в <mark>.
  snippet(text, q) {
    const n = this.norm(text), i = n.indexOf(q);
    const span = el("span", "sr-text");
    if (i < 0) { span.textContent = text; return span; }
    const from = Math.max(0, i - 40);
    if (from) span.append("…");
    span.append(text.slice(from, i));
    span.append(el("mark", null, text.slice(i, i + q.length)));
    span.append(text.slice(i + q.length));
    return span;
  },
  item(meta, text, q, onClick) {
    const b = el("button", "sr-item");
    b.type = "button";
    b.append(el("span", "sr-meta", meta), this.snippet(text, q));
    b.addEventListener("click", () => { document.getElementById("search-dialog").close(); setTimeout(onClick, 200); });
    return b;
  },
  humanDate(key) {
    const d = parseDateKey(key);
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
  },
  run(raw) {
    const box = document.getElementById("search-results");
    const q = this.norm(raw.trim());
    if (q.length < 2) { box.replaceChildren(el("p", "sr-empty", "Введите хотя бы две буквы.")); return; }
    const LIMIT = 40;
    const groups = [];
    // Записи дня
    const notes = Store.data.notes.filter(n => !n.deleted && (this.norm(n.text).includes(q) || this.norm((n.tags || []).join(" ")).includes(q)))
      .sort((a, b) => (a.at > b.at ? -1 : 1));
    if (notes.length) groups.push(["Записи", notes.slice(0, LIMIT).map(n =>
      this.item(`${this.humanDate(n.date)} · ${new Date(n.at).toTimeString().slice(0, 5)}${n.tags ? " · " + n.tags.join(" ") : ""}`, n.text, q, () => Page.open(n.date, n.id)))]);
    // Выводы и комментарии
    const occ = [];
    for (const o of Store.data.occurrences) {
      const t = Store.getTask(o.taskId);
      if (!t) continue;
      if (o.conclusion && this.norm(o.conclusion).includes(q)) occ.push([o, t, "Вывод", o.conclusion]);
      else if (o.comment && this.norm(o.comment).includes(q)) occ.push([o, t, "Комментарий", o.comment]);
    }
    occ.sort((a, b) => (a[0].date > b[0].date ? -1 : 1));
    if (occ.length) groups.push(["Выводы и комментарии", occ.slice(0, LIMIT).map(([o, t, kind, text]) =>
      this.item(`${this.humanDate(o.date)} · ${t.title} · ${kind}`, text, q, () => openDoneView(t.id, o.date, o.date < dateKey())))]);
    // Задачи и цели
    const tasks = Store.data.tasks.filter(t => isActive(t) && this.norm(t.title).includes(q));
    const goals = Store.data.goals.filter(g => this.norm(g.title).includes(q) || this.norm(g.comment).includes(q));
    if (tasks.length || goals.length) groups.push(["Задачи и цели", [
      ...tasks.slice(0, LIMIT).map(t => this.item("Задача", t.title, q, () => openTaskForm(t.id))),
      ...goals.slice(0, LIMIT).map(g => this.item("Цель", this.norm(g.title).includes(q) ? g.title : g.comment, q, () => {
        const tab = document.querySelector('.tab[data-view="goals"]');
        if (!tab.classList.contains("is-active")) tab.click();
        setTimeout(() => typeof GoalDialog !== "undefined" && GoalDialog.open && GoalDialog.open(g.id), 360);
      })),
    ]]);
    if (!groups.length) { box.replaceChildren(el("p", "sr-empty", "Ничего не найдено.")); return; }
    const out = [];
    for (const [title, items] of groups) out.push(el("p", "sr-group", title), ...items);
    box.replaceChildren(...out);
  },
};

/* ================= Старт ================= */

// Порядок важен: настройки и разделы — первыми, чтобы ошибка в списке задач
// не оставила приложение без навигации и настроек.
Settings.setup();
setupViews();
setupForm();
TimePicker.setup();
FinishDialog.setup();
GoalDialog.setup();
setupDateStrip();
Page.setup();
PageCal.init();
Search.setup();
Store.ready = Store.load().then(() => {
  closePastDays();
  Page.migrate();
  render();
  checkReminders();
  Page.render();
});

document.getElementById("hint-close").addEventListener("click", () => { document.getElementById("fact").hidden = true; });
showFact();
document.getElementById("banner-close").addEventListener("click", () => { document.getElementById("banner").hidden = true; });

let lastDay = dateKey();
// Перерисовка «извне» (таймер, синхронизация): не посреди анимации стопки, а сразу после неё.
function safeRender() {
  const wait = DayStack.busyUntil - performance.now();
  clearTimeout(safeRender.t);
  if (wait > 0) { safeRender.t = setTimeout(safeRender, wait + 50); return false; }
  if (!openRow && !document.querySelector("dialog[open]")) render();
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

/* ================= PWA: установка и офлайн ================= */
/* ================= Окна: плавное закрытие и без рамки фокуса после касания ================= */
// Касание/мышь — рамку фокуса не показываем; клавиатура (Tab) — показываем.
addEventListener("pointerdown", () => document.documentElement.classList.add("pointer-input"), true);
addEventListener("keydown", e => { if (e.key === "Tab") document.documentElement.classList.remove("pointer-input"); }, true);

(() => {
  const nativeClose = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.close = function (value) {
    if (!this.open || this.classList.contains("is-closing")) return;
    const done = () => {
      this.classList.remove("is-closing");
      nativeClose.call(this, value);
      // После закрытия не оставляем выделение на строке, с которой окно открыли.
      if (document.documentElement.classList.contains("pointer-input") && document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    };
    if (!this.classList.contains("sheet") || prefersReducedMotion()) return done();
    this.classList.add("is-closing");
    let finished = false;
    const fin = () => { if (!finished) { finished = true; done(); } };
    this.addEventListener("animationend", function h(e) { if (e.target === this) { this.removeEventListener("animationend", h); fin(); } });
    setTimeout(fin, 400);                       // на случай, если animationend не придёт
  };
  // Окно открывают снова, пока оно ещё закрывается, — сразу заканчиваем закрытие.
  const nativeShow = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    if (this.classList.contains("is-closing")) { this.classList.remove("is-closing"); nativeClose.call(this); }
    return nativeShow.call(this);
  };
  // Esc и кнопки формы method="dialog" — тоже через плавное закрытие.
  document.addEventListener("cancel", e => {
    if (e.target instanceof HTMLDialogElement) { e.preventDefault(); e.target.close(); }
  }, true);
  document.addEventListener("submit", e => {
    const f = e.target;
    if (e.defaultPrevented || f.method !== "dialog") return;
    const dlg = f.closest("dialog");
    if (!dlg) return;
    e.preventDefault();
    dlg.close(e.submitter ? e.submitter.value : undefined);
  });
})();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
      // Проверять новую версию при каждом возвращении в приложение.
      document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(e => console.warn("SW", e));
    // Новая версия взяла управление — перезагрузить страницу один раз.
    // Только если до этого уже была старая версия и не открыта форма (чтобы не потерять ввод).
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloaded || !hadController || document.querySelector("dialog[open]")) return;
      reloaded = true; location.reload();
    });
  });
}
