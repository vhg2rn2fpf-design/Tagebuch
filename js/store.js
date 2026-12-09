import { Sync } from "./sync.js";
import { STORAGE_KEY, addDays, dateKey, occId } from "./utils.js";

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


/* ================= Хранилище ================= */

// IndexedDB: база «tagebuch», таблица items. Ключ — "kind|id" (task, occurrence, goal, note), плюс запись "meta".
const DB_KINDS = { task: "tasks", occurrence: "occurrences", goal: "goals", note: "notes" };
export const DB = {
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

export const Store = {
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
