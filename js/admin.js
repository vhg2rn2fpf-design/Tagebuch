import { plural } from "./goals.js";
import { prefersReducedMotion } from "./motion.js";
import { Sync } from "./sync.js";
import { toast } from "./toast.js";
import { el } from "./utils.js";

/* ================= Обратная связь, журнал ошибок, админ-панель =================
 * Файл грузится ДО app.js, чтобы журнал ловил ошибки с самого начала.
 * Всё остальное (el, toast, Store, Sync) берётся уже во время работы.
 * Права проверяет база (supabase/admin.sql): админ видит обратную связь, ошибки,
 * список аккаунтов и ЧИСЛА — но не сами задачи и записи пользователей. */

const appVersion = () => {
  const s = document.querySelector('script[src*="app.js"]');
  return ((s && s.getAttribute("src").match(/v=(\d+)/)) || [])[1] || "";
};
const deviceInfo = () => {
  const touch = matchMedia("(pointer: coarse)").matches ? "touch" : "mouse";
  return `${navigator.userAgent} · ${innerWidth}×${innerHeight} · ${touch}`.slice(0, 300);
};
const missingTable = e => e && (e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /does not exist|schema cache/i.test(e.message || ""));

/* ---------- Журнал ошибок: копим на устройстве, отправляем пачкой ---------- */
const ErrLog = {
  KEY: "planner.errq",
  queue() { try { return JSON.parse(localStorage.getItem(this.KEY) || "[]"); } catch (e) { return []; } },
  save(q) { try { localStorage.setItem(this.KEY, JSON.stringify(q)); } catch (e) {} },

  add(message, stack, source) {
    message = String(message || "Ошибка").trim().slice(0, 1000);
    source = String(source || "").slice(0, 300);
    if (/^Script error\.?$/.test(message) || /ResizeObserver loop/.test(message)) return;   // чужие скрипты и безвредное
    if (/^(chrome|moz|safari|safari-web)-extension:/.test(source)) return;                 // расширения браузера
    const q = this.queue();
    const key = message + "|" + source;
    const same = q.find(e => e.key === key);
    if (same) same.hits = Math.min(1000, same.hits + 1);
    else if (q.length < 30) q.push({ key, message, stack: String(stack || "").slice(0, 4000), source, at: Date.now(), hits: 1 });
    this.save(q);
    clearTimeout(this.t);
    this.t = setTimeout(() => this.flush(), 3000);
  },

  async flush() {
    const c = window.Sync && Sync.client;
    if (!c || !navigator.onLine || this.sending || this.off) return;
    const q = this.queue().filter(e => Date.now() - e.at < 14 * 86400000);
    if (!q.length) { this.save([]); return; }
    this.sending = true;
    const rows = q.map(e => ({ message: e.message, stack: e.stack || null, source: e.source || null, app_version: appVersion(), device: deviceInfo(), hits: e.hits }));
    const { error } = await c.from("error_log").insert(rows).then(r => r, e => ({ error: e }));
    this.sending = false;
    if (error) { if (missingTable(error)) this.off = true; return; }      // база ещё не обновлена — подождём следующего запуска
    const sent = new Set(q.map(e => e.key));
    this.save(this.queue().filter(e => !sent.has(e.key)));
  },
};
addEventListener("error", e => {
  if (!e.message && !e.error) return;
  ErrLog.add(e.message || (e.error && e.error.message), e.error && e.error.stack, e.filename ? `${e.filename.replace(location.origin, "")}:${e.lineno}:${e.colno}` : "");
});
addEventListener("unhandledrejection", e => {
  const r = e.reason;
  ErrLog.add((r && r.message) || String(r), r && r.stack, "promise");
});

/* ---------- Обратная связь ---------- */
const FB_CATS = [["idea", "Идея"], ["bug", "Ошибка"], ["question", "Вопрос"], ["other", "Другое"]];
const fbCatName = id => (FB_CATS.find(c => c[0] === id) || [, id])[1];

const Feedback = {
  KEY: "planner.fbq",
  cat: "idea",
  queue() { try { return JSON.parse(localStorage.getItem(this.KEY) || "[]"); } catch (e) { return []; } },
  saveQ(q) { try { localStorage.setItem(this.KEY, JSON.stringify(q)); } catch (e) {} },

  setup() {
    const $ = id => document.getElementById(id);
    $("fb-open").addEventListener("click", () => this.open());
    $("fb-cancel").addEventListener("click", () => $("fb-dialog").close());
    $("fb-form").addEventListener("submit", e => { e.preventDefault(); this.send(); });
    $("fb-cats").replaceChildren(...FB_CATS.map(([id, name]) => {
      const b = el("button", "pg-chip", name);
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.cat = id;
      b.addEventListener("click", () => { this.cat = id; this.drawCats(); if (!prefersReducedMotion()) b.animate([{ transform: "scale(1)" }, { transform: "scale(1.08)" }, { transform: "scale(1)" }], { duration: 220, easing: "ease-out" }); });
      return b;
    }));
  },
  drawCats() {
    document.querySelectorAll("#fb-cats .pg-chip").forEach(b => {
      b.setAttribute("aria-checked", String(b.dataset.cat === this.cat));
      b.setAttribute("aria-pressed", String(b.dataset.cat === this.cat));
    });
  },
  open() {
    const $ = id => document.getElementById(id);
    this.cat = "idea";
    this.drawCats();
    $("fb-text").value = "";
    $("fb-error").textContent = "";
    $("fb-email-row").hidden = !!(window.Sync && Sync.user);       // у вошедших почту подставит сервер
    $("fb-dialog").showModal();
    $("fb-title").focus({ preventScroll: true });
  },
  async send() {
    const $ = id => document.getElementById(id);
    const text = $("fb-text").value.trim();
    const email = $("fb-email").value.trim();
    if (!text) { $("fb-error").textContent = "Напишите сообщение."; $("fb-text").focus(); return; }
    if (email && !/^\S+@\S+\.\S+$/.test(email)) { $("fb-error").textContent = "Проверьте почту."; return; }
    const row = { category: this.cat, message: text.slice(0, 4000), email: Sync.user ? null : (email || null), app_version: appVersion(), device: deviceInfo() };
    const q = this.queue(); q.push(row); this.saveQ(q);
    $("fb-dialog").close();
    const ok = await this.flush();
    toast(ok ? "Спасибо! Сообщение отправлено." : "Спасибо! Сообщение уйдёт, когда появится связь.");
  },
  async flush() {
    const c = window.Sync && Sync.client;
    const q = this.queue();
    if (!q.length) return true;
    if (!c || !navigator.onLine || this.sending) return false;
    this.sending = true;
    const { error } = await c.from("feedback").insert(q).then(r => r, e => ({ error: e }));
    this.sending = false;
    if (error) return false;
    this.saveQ(this.queue().slice(q.length));
    return true;
  },
};

/* ---------- Админ-панель ---------- */
const ADM_FMT = {
  date: iso => {
    const d = new Date(iso), now = new Date();
    const day = d.toDateString() === now.toDateString() ? "сегодня"
      : d.toDateString() === new Date(now - 86400000).toDateString() ? "вчера"
      : d.toLocaleDateString("ru-RU", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
    return `${day}, ${d.toTimeString().slice(0, 5)}`;
  },
  short: iso => iso ? new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) : "—",
  n: (k, one, few, many) => `${k} ${typeof plural === "function" ? plural(k, one, few, many) : many}`,
};

const Admin = {
  is: false,
  tab: "mail",
  data: { mail: null, users: null, stats: null, errors: null },
  fbView: "list",          // list | cats
  fbSort: "new",           // new | old | unread
  fbCat: null,
  userFilter: "all",       // all | active | banned | deleted
  userQuery: "",
  openErr: new Set(),

  setup() {
    const $ = id => document.getElementById(id);
    $("admin-badge").addEventListener("click", () => this.open());
    $("admin-badge-m").addEventListener("click", () => this.open());
    $("adm-refresh").addEventListener("click", () => {
      const b = $("adm-refresh");
      if (!prefersReducedMotion()) b.querySelector("svg").animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: 500, easing: "cubic-bezier(.3, .8, .3, 1)" });
      this.load(this.tab, true);
      this.loadCounts();
    });
    document.querySelectorAll(".adm-tab").forEach(t => t.addEventListener("click", () => this.switchTab(t.dataset.adm)));
    document.querySelectorAll(".tab[data-view]").forEach(t => t.addEventListener("click", () => {
      $("admin-badge").classList.remove("is-active");
    }));
    $("adm-confirm-no").addEventListener("click", () => $("adm-confirm").close());
    $("adm-confirm-yes").addEventListener("click", () => { const f = this.onYes; $("adm-confirm").close(); f && f(); });
    addEventListener("resize", () => this.moveThumb(false));
  },

  // Вызывается при каждом входе/выходе.
  async check() { try { await this._check(); } catch (e) { console.warn("Admin", e); } },
  async _check() {
    const c = window.Sync && Sync.client;
    let is = false;
    if (c && Sync.user) {
      const { data, error } = await c.rpc("is_admin").then(r => r, e => ({ error: e }));
      is = !error && data === true;
    }
    this.is = is;
    document.getElementById("admin-badge").hidden = !is;
    document.getElementById("admin-badge-m").hidden = !is;
    if (!is) {
      this.data = { mail: null, users: null, stats: null, errors: null };
      if (!document.getElementById("view-admin").hidden) document.querySelector('.tab[data-view="settings"]').click();
    } else this.loadCounts();
  },

  open() {
    if (!this.is) return;
    const to = document.getElementById("view-admin");
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("is-active"));
    document.getElementById("admin-badge").classList.add("is-active");
    const show = () => {
      document.querySelectorAll(".view").forEach(v => { v.hidden = v !== to; });
      scrollTo(0, 0);
      this.moveThumb(false);
      if (!prefersReducedMotion()) to.animate([{ opacity: 0, transform: "translate3d(0,10px,0)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "cubic-bezier(.16, 1, .3, 1)" });
      this.load(this.tab);
      this.loadCounts();
    };
    const from = [...document.querySelectorAll(".view")].find(v => !v.hidden);
    if (!from || from === to || prefersReducedMotion()) return show();
    from.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: "ease-in" }).onfinish = show;
  },

  switchTab(tab) {
    if (tab === this.tab) return;
    const order = ["mail", "users", "stats", "errors"];
    const dir = order.indexOf(tab) > order.indexOf(this.tab) ? 1 : -1;
    this.tab = tab;
    this.moveThumb(true);
    this.load(tab, false, dir);
  },

  // Подложка под активной иконкой плавно переезжает, как в iOS.
  moveThumb(anim) {
    const bar = document.querySelector(".adm-tabs");
    const thumb = bar && bar.querySelector(".adm-thumb");
    const act = bar && bar.querySelector(`.adm-tab[data-adm="${this.tab}"]`);
    if (!act || !bar.offsetParent) return;
    bar.querySelectorAll(".adm-tab").forEach(t => { t.setAttribute("aria-selected", String(t === act)); t.classList.toggle("is-on", t === act); });
    if (!anim || prefersReducedMotion()) thumb.style.transition = "none";
    thumb.style.width = act.offsetWidth + "px";
    thumb.style.transform = `translate3d(${act.offsetLeft}px,0,0)`;
    document.getElementById("adm-title").textContent = act.getAttribute("aria-label");
    if (!anim) { thumb.offsetWidth; thumb.style.transition = ""; }
  },

  // Числа на иконках: новые сообщения и ошибки за сутки.
  async loadCounts() {
    const { data } = await Sync.client.rpc("admin_stats").then(r => r, e => ({ error: e }));
    if (!data) return;
    this.data.stats = data;
    const set = (k, n) => {
      const b = document.querySelector(`.adm-tab[data-adm="${k}"] .adm-count`);
      b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n);
    };
    set("mail", data.feedback_new);
    set("errors", data.errors_1d);
    if (this.tab === "stats" && !document.getElementById("view-admin").hidden) this.render();
  },

  async load(tab, force, dir) {
    const c = Sync.client;
    if (!c) return;
    if (this.data[tab] && !force) { this.render(dir); return; }
    if (!this.data[tab]) this.renderLoading(dir);
    let res;
    if (tab === "mail") res = await c.from("feedback").select("*").order("created_at", { ascending: false }).limit(1000);
    else if (tab === "users") res = await c.rpc("admin_users");
    else if (tab === "stats") res = await c.rpc("admin_stats");
    else res = await c.from("error_log").select("*").order("created_at", { ascending: false }).limit(1000);
    if (res.error) { this.renderError(res.error); return; }
    this.data[tab] = res.data;
    if (this.tab === tab) this.render(force ? 0 : dir);
  },

  panel() { return document.getElementById("adm-panel"); },
  renderLoading() { this.panel().replaceChildren(el("p", "adm-empty", "Загрузка…")); },
  renderError(e) {
    const p = el("p", "adm-empty");
    p.textContent = missingTable(e)
      ? "В базе ещё нет таблиц админ-панели: выполните supabase/admin.sql в Supabase → SQL Editor."
      : `Не удалось загрузить: ${e.message || e}`;
    this.panel().replaceChildren(p);
  },

  render(dir) {
    const panel = this.panel();
    const nodes = this.tab === "mail" ? this.renderMail() : this.tab === "users" ? this.renderUsers()
      : this.tab === "stats" ? this.renderStats() : this.renderErrors();
    panel.replaceChildren(...nodes);
    if (dir && !prefersReducedMotion()) {
      const ease = "cubic-bezier(.16, 1, .3, 1)";
      panel.animate([{ opacity: 0, transform: `translate3d(${dir * 18}px,0,0)` }, { opacity: 1, transform: "none" }], { duration: 240, easing: ease });
      [...panel.querySelectorAll(".adm-item, .adm-tile")].slice(0, 12).forEach((n, i) =>
        n.animate([{ opacity: 0, transform: "translate3d(0,6px,0)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: 30 + i * 22, easing: ease, fill: "backwards" }));
    }
  },

  chips(items, active, onPick) {
    const box = el("div", "adm-chips");
    for (const [id, label] of items) {
      const b = el("button", "pg-chip small", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(id === active));
      b.addEventListener("click", () => onPick(id));
      box.append(b);
    }
    return box;
  },

  confirm(title, text, yes, onYes, danger) {
    const $ = id => document.getElementById(id);
    $("adm-confirm-title").textContent = title;
    $("adm-confirm-text").textContent = text;
    $("adm-confirm-yes").textContent = yes;
    $("adm-confirm-yes").classList.toggle("is-danger", !!danger);
    this.onYes = onYes;
    $("adm-confirm").showModal();
  },

  // Плавно убрать строку и закрыть место под ней.
  collapse(node, done) {
    if (!node || prefersReducedMotion()) { done(); return; }
    const h = node.getBoundingClientRect().height;
    node.style.overflow = "hidden";
    node.animate([{ opacity: 1, transform: "none", height: h + "px" }, { opacity: 0, transform: "translate3d(-30px,0,0)", height: h + "px", offset: .5 },
      { opacity: 0, height: "0px", marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px", borderWidth: "0px" }],
      { duration: 380, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" }).onfinish = done;
  },

  /* ----- Почта: обратная связь ----- */
  renderMail() {
    const all = this.data.mail || [];
    const counts = Object.fromEntries(FB_CATS.map(([id]) => [id, all.filter(f => f.category === id).length]));
    const unread = all.filter(f => f.status === "new").length;
    const bar = el("div", "adm-toolbar");
    bar.append(this.chips([["list", "Списком"], ["cats", "По категориям"]], this.fbView, v => { this.fbView = v; this.render(); }));
    if (this.fbView === "list") {
      bar.append(this.chips([["new", "Сначала новые"], ["old", "Сначала старые"], ["unread", `Непрочитанные${unread ? " · " + unread : ""}`]], this.fbSort, v => { this.fbSort = v; this.render(); }));
      bar.append(this.chips([[null, "Все темы"], ...FB_CATS.filter(([id]) => counts[id]).map(([id, n]) => [id, `${n} · ${counts[id]}`])], this.fbCat, v => { this.fbCat = v; this.render(); }));
    }
    if (!all.length) return [bar, el("p", "adm-empty", "Сообщений пока нет. Они появятся, когда кто-то напишет из Настроек → «Обратная связь».")];

    const byDate = (a, b) => b.created_at.localeCompare(a.created_at);
    if (this.fbView === "cats") {
      const out = [bar];
      for (const [id, name] of FB_CATS) {
        const list = all.filter(f => f.category === id).sort(byDate);
        if (!list.length) continue;
        out.push(el("h3", "group-title", `${name} · ${list.length}`));
        const ul = el("ul", "adm-list");
        list.forEach(f => ul.append(this.mailRow(f, false)));
        out.push(ul);
      }
      return out;
    }
    let list = all.filter(f => !this.fbCat || f.category === this.fbCat);
    list = this.fbSort === "old" ? list.sort((a, b) => a.created_at.localeCompare(b.created_at))
      : this.fbSort === "unread" ? list.filter(f => f.status === "new").sort(byDate) : list.sort(byDate);
    const ul = el("ul", "adm-list");
    list.forEach(f => ul.append(this.mailRow(f, true)));
    return [bar, list.length ? ul : el("p", "adm-empty", "Здесь пусто.")];
  },

  mailRow(f, showCat) {
    const li = el("li", `adm-item card${f.status === "new" ? " is-new" : ""}${f.status === "done" ? " is-done" : ""}`);
    li.dataset.id = f.id;
    const head = el("div", "adm-item-head");
    if (f.status === "new") head.append(el("span", "adm-dot"));
    if (showCat) head.append(el("span", `adm-pill cat-${f.category}`, fbCatName(f.category)));
    head.append(el("span", "adm-who", f.email || "Аноним"), el("span", "adm-when", ADM_FMT.date(f.created_at)));
    li.append(head, el("p", "adm-text", f.message));
    if (f.app_version || f.device) li.append(el("p", "adm-meta", [f.app_version && `версия ${f.app_version}`, f.device].filter(Boolean).join(" · ")));
    const acts = el("div", "adm-actions");
    const btn = (label, cls, fn) => { const b = el("button", `btn small ${cls}`.trim(), label); b.type = "button"; b.addEventListener("click", e => { e.stopPropagation(); fn(); }); acts.append(b); };
    if (f.email) {
      const a = el("a", "btn small", "Ответить");
      a.href = `mailto:${encodeURIComponent(f.email)}?subject=${encodeURIComponent("Tagebuch: ваше сообщение")}`;
      a.addEventListener("click", e => e.stopPropagation());
      acts.append(a);
    }
    btn(f.status === "done" ? "Вернуть в работу" : "Готово", "", () => this.setFb(f, f.status === "done" ? "read" : "done"));
    btn("Удалить", "danger", () => this.confirm("Удалить сообщение?", "Его нельзя будет вернуть.", "Удалить", () => this.delFb(f, li), true));
    li.append(acts);
    li.addEventListener("click", () => { if (f.status === "new") this.setFb(f, "read"); });
    return li;
  },

  async setFb(f, status) {
    const prev = f.status;
    f.status = status;
    this.render();
    const { error } = await Sync.client.from("feedback").update({ status }).eq("id", f.id);
    if (error) { f.status = prev; this.render(); toast("Не удалось сохранить."); return; }
    this.loadCounts();
  },
  async delFb(f, li) {
    const { error } = await Sync.client.from("feedback").delete().eq("id", f.id);
    if (error) { toast("Не удалось удалить."); return; }
    this.collapse(li, () => { this.data.mail = this.data.mail.filter(x => x.id !== f.id); this.render(); this.loadCounts(); });
  },

  /* ----- Пользователи ----- */
  renderUsers() {
    const all = this.data.users || [];
    const st = u => u.deleted_at ? "deleted" : u.banned ? "banned" : "active";
    const n = k => all.filter(u => st(u) === k).length;
    const bar = el("div", "adm-toolbar");
    const search = el("input", "adm-search");
    search.type = "search";
    search.placeholder = "Поиск по почте";
    search.value = this.userQuery;
    search.addEventListener("input", () => {
      this.userQuery = search.value;
      const ul = this.panel().querySelector(".adm-list");
      const fresh = this.userList(all, st);
      if (ul) ul.replaceWith(fresh); else this.render();
    });
    bar.append(search, this.chips([["all", `Все · ${all.length}`], ["active", `Активные · ${n("active")}`], ["banned", `Забанены · ${n("banned")}`], ["deleted", `Удалены · ${n("deleted")}`]],
      this.userFilter, v => { this.userFilter = v; this.render(); }));
    const note = el("p", "adm-note", "Видны только почта, даты и количество записей. Тексты задач и записей Page админу недоступны.");
    return [bar, note, this.userList(all, st)];
  },

  userList(all, st) {
    const q = this.userQuery.trim().toLowerCase();
    const list = all.filter(u => (this.userFilter === "all" || st(u) === this.userFilter) && (!q || (u.email || "").toLowerCase().includes(q)));
    const ul = el("ul", "adm-list");
    if (!list.length) { ul.append(el("li", "adm-empty", "Никого не найдено.")); return ul; }
    list.forEach(u => ul.append(this.userRow(u, st(u))));
    return ul;
  },

  userRow(u, status) {
    const li = el("li", `adm-item card user-${status}`);
    li.dataset.id = u.id;
    const head = el("div", "adm-item-head");
    head.append(el("span", "adm-avatar", (u.email || "?")[0].toUpperCase()), el("span", "adm-who strong", u.email || "без почты"));
    if (u.is_admin) head.append(el("span", "adm-pill", "admin"));
    if (status === "banned") head.append(el("span", "adm-pill warn", "забанен"));
    if (status === "deleted") head.append(el("span", "adm-pill bad", "удалён"));
    if (!u.confirmed) head.append(el("span", "adm-pill muted", "почта не подтверждена"));
    li.append(head);
    li.append(el("p", "adm-meta", [
      `с ${ADM_FMT.short(u.created_at)}`,
      u.last_sign_in_at ? `вход ${ADM_FMT.date(u.last_sign_in_at)}` : "ещё не входил",
      u.last_activity ? `активность ${ADM_FMT.date(u.last_activity)}` : null,
      u.terms_accepted_at ? `согласие ${ADM_FMT.short(u.terms_accepted_at)}` : null,
    ].filter(Boolean).join(" · ")));
    const nums = el("div", "adm-nums");
    const num = (k, label) => { const s = el("span", "adm-num"); s.append(el("b", null, String(k)), document.createTextNode(" " + label)); nums.append(s); };
    num(u.tasks, plural(u.tasks, "задача", "задачи", "задач"));
    num(u.occurrences, plural(u.occurrences, "выполнение", "выполнения", "выполнений"));
    num(u.goals, plural(u.goals, "цель", "цели", "целей"));
    num(u.notes, plural(u.notes, "запись", "записи", "записей"));
    if (u.feedback) num(u.feedback, plural(u.feedback, "сообщение", "сообщения", "сообщений"));
    if (u.errors) num(u.errors, plural(u.errors, "ошибка", "ошибки", "ошибок"));
    li.append(nums);
    if (u.is_admin) return li;
    const acts = el("div", "adm-actions");
    const btn = (label, cls, fn) => { const b = el("button", `btn small ${cls}`.trim(), label); b.type = "button"; b.addEventListener("click", fn); acts.append(b); };
    const who = u.email || "этот аккаунт";
    if (status === "deleted") {
      btn("Восстановить", "", () => this.act(u, "restore"));
      btn("Удалить навсегда", "danger", () => this.confirm("Удалить навсегда?", `Аккаунт ${who} и все его данные будут стёрты с сервера. Это нельзя отменить.`, "Удалить навсегда", () => this.act(u, "purge", li), true));
    } else {
      if (status === "banned") btn("Разбанить", "", () => this.act(u, "unban"));
      else btn("Забанить", "", () => this.confirm("Забанить?", `${who} не сможет синхронизировать данные, пока вы его не разбаните. Его записи на сервере сохранятся.`, "Забанить", () => this.act(u, "ban"), true));
      btn("Удалить", "danger", () => this.confirm("Удалить аккаунт?", `${who} больше не сможет пользоваться синхронизацией. Аккаунт можно восстановить, пока вы не удалите его навсегда.`, "Удалить", () => this.act(u, "delete"), true));
    }
    li.append(acts);
    return li;
  },

  async act(u, action, li) {
    const { error } = await Sync.client.rpc("admin_set_account", { target: u.id, action });
    if (error) { toast(`Не получилось: ${error.message}`); return; }
    const msg = { ban: "Аккаунт забанен.", unban: "Бан снят.", delete: "Аккаунт удалён. Его можно восстановить.", restore: "Аккаунт восстановлен.", purge: "Аккаунт удалён навсегда." }[action];
    toast(msg);
    if (action === "purge") {
      this.collapse(li, () => { this.data.users = this.data.users.filter(x => x.id !== u.id); this.render(); });
      return;
    }
    if (action === "ban") u.banned = true;
    if (action === "unban") u.banned = false;
    if (action === "delete") u.deleted_at = new Date().toISOString();
    if (action === "restore") u.deleted_at = null;
    // Строка меняет вид на месте; если фильтр её больше не показывает — уезжает.
    const node = this.panel().querySelector(`.adm-item[data-id="${u.id}"]`);
    const st = u.deleted_at ? "deleted" : u.banned ? "banned" : "active";
    if (node && this.userFilter !== "all" && this.userFilter !== st) this.collapse(node, () => this.render());
    else {
      this.render();                                   // обновить и строку, и числа на фильтрах
      const fresh = this.panel().querySelector(`.adm-item[data-id="${u.id}"]`);
      if (fresh && !prefersReducedMotion()) fresh.animate([{ opacity: .3, transform: "scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 280, easing: "cubic-bezier(.16, 1, .3, 1)" });
    }
    this.loadCounts();
  },

  /* ----- Статистика ----- */
  renderStats() {
    const s = this.data.stats;
    if (!s) return [el("p", "adm-empty", "Загрузка…")];
    const grid = (items) => {
      const g = el("div", "adm-tiles");
      for (const [value, label, sub] of items) {
        const t = el("div", "adm-tile card");
        t.append(el("span", "adm-tile-label", label), el("b", "adm-tile-value", Number(value).toLocaleString("ru-RU")));
        if (sub) t.append(el("span", "adm-tile-sub", sub));
        g.append(t);
      }
      return g;
    };
    return [
      el("h3", "group-title", "Люди"),
      grid([[s.users, "Пользователей", `+${s.new_7d} за 7 дней · +${s.new_30d} за 30`], [s.active_1d, "Активны за сутки"], [s.active_7d, "Активны за 7 дней"], [s.active_30d, "Активны за 30 дней"]]),
      this.chart(s.days || [], "active", "Активные пользователи по дням"),
      this.chart(s.days || [], "new", "Новые пользователи по дням"),
      el("h3", "group-title", "Данные"),
      grid([[s.tasks, "Задач"], [s.occurrences, "Выполнений"], [s.goals, "Целей"], [s.notes, "Записей Page"]]),
      el("h3", "group-title", "Сигналы"),
      grid([[s.feedback_new, "Новых сообщений"], [s.errors_1d, "Ошибок за сутки", `${s.errors_7d} за 7 дней`], [s.banned, "Забанено"], [s.deleted, "Удалено"]]),
    ];
  },

  // Столбики за 14 дней: один ряд, цвет акцента, подпись значения по нажатию/наведению.
  chart(days, key, title) {
    const box = el("div", "adm-chart card");
    const total = days.reduce((a, d) => a + (d[key] || 0), 0);
    const head = el("div", "adm-chart-head");
    head.append(el("span", "adm-chart-title", title), el("span", "adm-chart-total", key === "active" ? `в среднем ${(total / Math.max(1, days.length)).toFixed(1).replace(".0", "").replace(".", ",")} в день` : `${total} за 14 дней`));
    box.append(head);
    const max = Math.max(1, ...days.map(d => d[key] || 0));
    const W = Math.max(240, (this.panel().clientWidth || 300) - 30), H = 110, gap = 2, bw = (W - gap * (days.length - 1)) / Math.max(1, days.length);
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H + 18}`);
    svg.setAttribute("class", "adm-bars");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${title}: ${days.map(d => `${ADM_FMT.short(d.day)} — ${d[key]}`).join(", ")}`);
    const tip = el("div", "adm-tip");
    tip.hidden = true;
    const showTip = (d, x) => {
      tip.hidden = false;
      tip.textContent = `${ADM_FMT.short(d.day)}: ${d[key]}`;
      tip.style.left = `${(x / W) * 100}%`;
    };
    const base = document.createElementNS(ns, "line");
    Object.entries({ x1: 0, x2: W, y1: H + .5, y2: H + .5, class: "adm-base" }).forEach(([k, v]) => base.setAttribute(k, v));
    svg.append(base);
    days.forEach((d, i) => {
      const v = d[key] || 0, h = v ? Math.max(3, (v / max) * (H - 6)) : 0, x = i * (bw + gap);
      if (h) {
        const r = Math.min(4, bw / 2, h);
        const p = document.createElementNS(ns, "path");
        p.setAttribute("d", `M${x},${H} V${H - h + r} Q${x},${H - h} ${x + r},${H - h} H${x + bw - r} Q${x + bw},${H - h} ${x + bw},${H - h + r} V${H} Z`);
        p.setAttribute("class", "adm-bar");
        p.style.animationDelay = `${i * 18}ms`;
        svg.append(p);
      }
      const hit = document.createElementNS(ns, "rect");
      Object.entries({ x: x - gap / 2, y: 0, width: bw + gap, height: H + 18, class: "adm-hit" }).forEach(([k, val]) => hit.setAttribute(k, val));
      hit.addEventListener("pointerenter", () => showTip(d, x + bw / 2));
      hit.addEventListener("click", () => showTip(d, x + bw / 2));
      svg.append(hit);
      if (i === 0 || i === days.length - 1 || i === Math.floor(days.length / 2)) {
        const t = document.createElementNS(ns, "text");
        Object.entries({ x: x + bw / 2, y: H + 14, class: "adm-axis", "text-anchor": i === 0 ? "start" : i === days.length - 1 ? "end" : "middle" }).forEach(([k, val]) => t.setAttribute(k, val));
        if (i === 0) t.setAttribute("x", x);
        if (i === days.length - 1) t.setAttribute("x", x + bw);
        t.textContent = ADM_FMT.short(d.day);
        svg.append(t);
      }
    });
    svg.addEventListener("pointerleave", () => { tip.hidden = true; });
    const wrap = el("div", "adm-chart-wrap");
    wrap.append(svg, tip);
    box.append(wrap);
    return box;
  },

  /* ----- Журнал ошибок ----- */
  renderErrors() {
    const all = this.data.errors || [];
    const bar = el("div", "adm-toolbar");
    if (all.length) {
      const clear = el("button", "btn small danger", "Очистить журнал");
      clear.type = "button";
      clear.addEventListener("click", () => this.confirm("Очистить журнал?", "Все записи об ошибках будут удалены.", "Очистить", async () => {
        const { error } = await Sync.client.from("error_log").delete().gte("id", 0);
        if (error) { toast("Не удалось очистить."); return; }
        this.data.errors = []; this.render(); this.loadCounts();
      }, true));
      bar.append(clear);
    }
    if (!all.length) return [el("p", "adm-empty", "Ошибок нет. Приложение само присылает сюда сбои с устройств пользователей.")];
    // Одинаковые ошибки — одной карточкой: сколько раз, у скольких, когда последняя.
    const groups = new Map();
    for (const e of all) {
      const k = e.message + "|" + (e.source || "");
      const g = groups.get(k) || { key: k, message: e.message, source: e.source, hits: 0, users: new Set(), last: e.created_at, versions: new Set(), items: [] };
      g.hits += e.hits || 1;
      if (e.user_id) g.users.add(e.user_id);
      if (e.app_version) g.versions.add(e.app_version);
      if (e.created_at > g.last) g.last = e.created_at;
      g.items.push(e);
      groups.set(k, g);
    }
    const ul = el("ul", "adm-list");
    for (const g of [...groups.values()].sort((a, b) => b.last.localeCompare(a.last))) {
      const li = el("li", "adm-item card adm-err");
      const head = el("div", "adm-item-head");
      head.append(el("span", "adm-pill bad", `×${g.hits}`), el("span", "adm-who", g.users.size ? ADM_FMT.n(g.users.size, "пользователь", "пользователя", "пользователей") : "без входа"), el("span", "adm-when", ADM_FMT.date(g.last)));
      li.append(head, el("p", "adm-code", g.message));
      li.append(el("p", "adm-meta", [g.source, g.versions.size && `версии ${[...g.versions].join(", ")}`].filter(Boolean).join(" · ")));
      const more = el("div", "adm-more");
      const first = g.items[0];
      if (first.stack) more.append(el("pre", "adm-stack", first.stack));
      if (first.device) more.append(el("p", "adm-meta", first.device));
      const open = this.openErr.has(g.key);
      more.hidden = !open;
      li.append(more);
      if (first.stack || first.device) {
        const t = el("button", "link-btn", open ? "Скрыть подробности" : "Подробности");
        t.type = "button";
        t.addEventListener("click", () => {
          const on = more.hidden;
          more.hidden = !on;
          t.textContent = on ? "Скрыть подробности" : "Подробности";
          on ? this.openErr.add(g.key) : this.openErr.delete(g.key);
          if (on && !prefersReducedMotion()) more.animate([{ opacity: 0, transform: "translate3d(0,-4px,0)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "ease-out" });
        });
        li.append(t);
      }
      ul.append(li);
    }
    return [bar, ul];
  },
};

/* Аккаунт заблокирован админом: показываем это и не синхронизируем. */
const AccountStatus = {
  async check() { try { await this._check(); } catch (e) { console.warn("AccountStatus", e); } },
  async _check() {
    const c = window.Sync && Sync.client;
    Sync.blocked = null;
    if (c && Sync.user) {
      const { data, error } = await c.from("account_status").select("banned,deleted_at").eq("user_id", Sync.user.id).maybeSingle().then(r => r, e => ({ error: e }));
      if (!error && data && (data.banned || data.deleted_at)) Sync.blocked = data.deleted_at ? "deleted" : "banned";
    }
    const hint = document.getElementById("acc-blocked");
    hint.hidden = !Sync.blocked;
    hint.textContent = Sync.blocked === "deleted"
      ? "Этот аккаунт удалён. Данные остаются на этом устройстве, но больше не синхронизируются."
      : Sync.blocked ? "Аккаунт заблокирован. Данные остаются на этом устройстве, но не синхронизируются." : "";
    if (Sync.blocked) Sync.setStatus("blocked");
    else { if (Sync.status === "blocked") Sync.setStatus("idle"); Sync.schedule(0); }
  },
};

// Вызывается из sync.js: клиент создан / сменился пользователь.
window.AdminHooks = {
  onClient() { ErrLog.flush(); Feedback.flush(); },
  onUser() { Admin.check(); AccountStatus.check(); ErrLog.flush(); Feedback.flush(); },
};
addEventListener("online", () => { ErrLog.flush(); Feedback.flush(); });
document.addEventListener("DOMContentLoaded", () => { Feedback.setup(); Admin.setup(); });

