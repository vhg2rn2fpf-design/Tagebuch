import { prefersReducedMotion } from "./motion.js";
import { Store } from "./store.js";
import { toast } from "./toast.js";
import { addDays, dateKey, el, parseDateKey, uid } from "./utils.js";

/* ================= Page: запись дня =================
 * На каждый день одна запись — дополнения со временем. В тексте можно писать #хештеги.
 * Наверху — все хештеги; нажатие показывает все дополнения с этим хештегом за все дни,
 * и новое дополнение, написанное там, получает этот хештег само.
 * Дополнение = Note { id, date: "YYYY-MM-DD", text, at: ISO (когда написано), updatedAt }. */
const TAG_RE = /#[\p{L}\p{N}_-]+/gu;
export const Page = {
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
    $("pg-cancel").addEventListener("click", () => this.compose(false));
    $("pg-input").addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.add(); }
      if (e.key === "Escape") { e.preventDefault(); this.compose(false); }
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
    // Стрелки ← → на клавиатуре — соседний день (когда не печатаем и нет окон).
    document.addEventListener("keydown", e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || this.tag) return;
      if (document.getElementById("view-page").hidden || document.querySelector("dialog[open]")) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
      this.go(e.key === "ArrowLeft" ? -1 : 1);
    });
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

  // Плашка новой записи: раскрывается сверху, записи плавно спускаются.
  compose(open, instant) {
    const box = document.getElementById("pg-compose"), tab = document.querySelector('.tab[data-view="page"]');
    if (open === undefined) open = box.hidden;
    if (open === !box.hidden) return;
    tab.classList.toggle("is-open", open);
    if (this.composeAnim) { this.composeAnim.cancel(); this.composeAnim = null; }
    const quick = instant || prefersReducedMotion();
    const ease = "cubic-bezier(.16, 1, .3, 1)";
    const squeeze = { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px", borderWidth: "0px" };
    if (open) {
      box.hidden = false;
      if (quick) { document.getElementById("pg-input").focus({ preventScroll: true }); return; }
      const h = box.offsetHeight;
      box.style.overflow = "hidden";
      this.composeAnim = box.animate([squeeze, { height: h + "px", opacity: 1 }], { duration: 340, easing: ease });
      this.composeAnim.onfinish = () => { box.style.overflow = ""; this.composeAnim = null; };
      window.scrollTo({ top: 0, behavior: "smooth" });
      document.getElementById("pg-input").focus({ preventScroll: true });
    } else {
      if (quick) { box.hidden = true; return; }
      box.style.overflow = "hidden";
      document.activeElement && document.activeElement.blur && document.activeElement.blur();
      this.composeAnim = box.animate([{ height: box.offsetHeight + "px", opacity: 1 }, squeeze], { duration: 260, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
      this.composeAnim.onfinish = () => { box.hidden = true; box.style.overflow = ""; this.composeAnim.cancel(); this.composeAnim = null; };
    }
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
      if (!notes.length) frag.push(el("p", "pg-empty", "С этим хештегом пока ничего нет. Нажмите ✦ «Запись» — хештег добавится сам."));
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
      if (!notes.length) frag.push(el("p", "pg-empty", this.date === today ? "Запись дня пока пуста. Нажмите ✦ «Запись» внизу и напишите первое дополнение." : "В этот день записей нет."));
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
    this.compose(false);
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

