import { GoalDialog } from "./goals.js";
import { Page } from "./page.js";
import { Store } from "./store.js";
import { openTaskForm } from "./task-form.js";
import { openDoneView } from "./tasks.js";
import { dateKey, el, isActive, parseDateKey } from "./utils.js";

/* ================= Общий поиск =================
 * Одна строка ищет по названиям задач, выводам и комментариям, целям и дополнениям записей дня.
 * Без учёта регистра и «ё/е». Нажатие открывает найденное на своём месте. */
export const Search = {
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

