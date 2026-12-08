/* ================= Синхронизация через Supabase (этап 8) =================
 * Вход — почта и пароль (менять шаблоны писем на бесплатном тарифе Supabase нельзя, поэтому не код).
 * Каждая задача / выполнение / цель — строка в таблице items (kind, id, data, deleted).
 * Устройство хранит всё локально (работает офлайн), изменения копит в «исходящих»
 * (planner.outbox) и отправляет, когда есть сеть. Забирает только строки, изменённые
 * на сервере после прошлого раза. Конфликт: побеждает более позднее изменение (data.updatedAt). */
const Sync = {
  OUTBOX: "planner.outbox",
  META: "planner.sync",
  client: null,
  user: null,
  snap: new Map(),          // kind|id → JSON без updatedAt, как было при последней синхронизации
  busy: false,
  timer: null,
  status: "off",            // off | idle | syncing | offline | error
  lastOk: null,

  kinds: { task: "tasks", occurrence: "occurrences", goal: "goals" },

  configured() {
    const c = window.TAGEBUCH_CONFIG || {};
    return !!(c.supabaseUrl && c.supabaseKey);
  },

  // Библиотека Supabase (самый большой файл) грузится уже после показа экрана, не задерживая его.
  loadLib() {
    if (window.supabase) return Promise.resolve();
    return new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = "vendor/supabase.js";
      s.async = true;
      s.onload = ok; s.onerror = fail;
      document.head.append(s);
    });
  },

  async init() {
    this.rebuildSnap();
    this.setupUI();
    if (!this.configured()) { this.renderUI(); return; }
    this.renderUI();
    await this.start();
  },

  async start() {
    const c = window.TAGEBUCH_CONFIG;
    try { await this.loadLib(); }
    catch (e) {                                   // офлайн без кэша — попробуем, когда появится сеть
      addEventListener("online", () => this.start(), { once: true });
      return;
    }
    if (this.client) return;
    this.client = window.supabase.createClient(c.supabaseUrl, c.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "planner.auth" },
    });
    this.client.auth.onAuthStateChange((_e, session) => {
      const was = this.user && this.user.id;
      this.user = session ? session.user : null;
      if (this.user && this.user.id !== was) this.firstSync();
      this.renderUI();
    });
    const { data } = await this.client.auth.getSession();
    this.user = data.session ? data.session.user : null;
    this.renderUI();
    if (this.user) this.firstSync();
    addEventListener("online", () => this.schedule(0));
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.schedule(0); });
    setInterval(() => this.schedule(0), 60 * 1000);
  },

  // ---------- локальные изменения ----------
  key(kind, id) { return `${kind}|${id}`; },
  body(x) { const { updatedAt, ...rest } = x; return JSON.stringify(rest); },

  rebuildSnap() {
    this.snap = new Map();
    for (const [kind, arr] of Object.entries(this.kinds))
      for (const x of Store.data[arr]) this.snap.set(this.key(kind, x.id), this.body(x));
  },

  outbox() { try { return JSON.parse(localStorage.getItem(this.OUTBOX) || "{}"); } catch (e) { return {}; } },
  saveOutbox(o) { localStorage.setItem(this.OUTBOX, JSON.stringify(o)); },
  meta() { try { return JSON.parse(localStorage.getItem(this.META) || "{}"); } catch (e) { return {}; } },
  saveMeta(m) { localStorage.setItem(this.META, JSON.stringify(m)); },

  // Вызывается из Store.save(): находит изменённые и удалённые записи, ставит в очередь.
  track() {
    if (this.applying) return;
    const out = this.outbox();
    const now = Date.now();
    const seen = new Set();
    let changed = false;
    for (const [kind, arr] of Object.entries(this.kinds)) {
      for (const x of Store.data[arr]) {
        const k = this.key(kind, x.id);
        seen.add(k);
        const b = this.body(x);
        if (this.snap.get(k) === b) continue;
        x.updatedAt = now;
        this.snap.set(k, b);
        out[k] = { kind, id: x.id, data: x, deleted: false };
        changed = true;
      }
    }
    for (const k of [...this.snap.keys()]) {
      if (seen.has(k)) continue;
      const [kind, ...rest] = k.split("|");
      const id = rest.join("|");
      this.snap.delete(k);
      out[k] = { kind, id, data: { id, updatedAt: now }, deleted: true };
      changed = true;
    }
    if (!changed) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Store.data));   // с updatedAt
    this.saveOutbox(out);
    this.schedule(1500);
  },

  schedule(ms) {
    if (!this.client || !this.user) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), ms);
  },

  // При первом входе на устройстве — отправить всё, что уже есть локально.
  firstSync() {
    const m = this.meta();
    if (m.userId !== (this.user && this.user.id)) {
      const out = this.outbox();
      for (const [kind, arr] of Object.entries(this.kinds))
        for (const x of Store.data[arr]) {
          x.updatedAt ||= Date.now();
          out[this.key(kind, x.id)] = { kind, id: x.id, data: x, deleted: false };
        }
      this.saveOutbox(out);
      this.saveMeta({ userId: this.user.id, lastPull: null });
    }
    this.schedule(0);
  },

  // ---------- обмен с сервером ----------
  async run() {
    if (this.busy || !this.client || !this.user) return;
    if (!navigator.onLine) { this.setStatus("offline"); return; }
    this.busy = true;
    this.setStatus("syncing");
    try {
      await this.push();
      await this.pull();
      this.lastOk = new Date();
      this.setStatus("idle");
    } catch (e) {
      console.warn("Sync", e);
      this.setStatus(navigator.onLine ? "error" : "offline", e.message || String(e));
    } finally {
      this.busy = false;
    }
  },

  async push() {
    const out = this.outbox();
    const items = Object.entries(out);
    if (!items.length) return;
    for (let i = 0; i < items.length; i += 200) {
      const chunk = items.slice(i, i + 200);
      const rows = chunk.map(([, r]) => ({ user_id: this.user.id, kind: r.kind, id: r.id, data: r.data, deleted: r.deleted }));
      const { error } = await this.client.from("items").upsert(rows, { onConflict: "user_id,kind,id" });
      if (error) throw error;
      const now = this.outbox();
      for (const [k, r] of chunk) if (now[k] && JSON.stringify(now[k]) === JSON.stringify(r)) delete now[k];
      this.saveOutbox(now);
    }
  },

  async pull() {
    const m = this.meta();
    let q = this.client.from("items").select("kind,id,data,deleted,updated_at").order("updated_at").limit(1000);
    if (m.lastPull) q = q.gt("updated_at", m.lastPull);
    const { data: rows, error } = await q;
    if (error) throw error;
    if (!rows.length) return;
    const out = this.outbox();
    let changed = false;
    for (const r of rows) {
      const arr = Store.data[this.kinds[r.kind]];
      if (!arr) continue;
      const k = this.key(r.kind, r.id);
      const local = arr.find(x => x.id === r.id);
      const remoteAt = (r.data && r.data.updatedAt) || 0;
      if (out[k] && (out[k].data.updatedAt || 0) >= remoteAt) continue;     // наше изменение новее и ещё в пути
      if (local && (local.updatedAt || 0) > remoteAt) continue;
      if (r.deleted) {
        if (local) { arr.splice(arr.indexOf(local), 1); changed = true; }
        this.snap.delete(k);
      } else {
        if (local) Object.keys(local).forEach(key => delete local[key]), Object.assign(local, r.data);
        else arr.push(r.data);
        this.snap.set(k, this.body(r.data));
        changed = true;
      }
    }
    m.lastPull = rows[rows.length - 1].updated_at;
    this.saveMeta(m);
    if (changed) {
      this.applying = true;
      Store.save();
      this.applying = false;
      if (!document.querySelector("dialog[open]")) {
        if (typeof safeRender === "function") safeRender(); else render();
        if (!document.getElementById("view-history").hidden) renderHistory();
        if (!document.getElementById("view-goals").hidden) renderGoals();
      }
    }
    if (rows.length === 1000) return this.pull();
  },

  // ---------- вход и интерфейс в Настройках ----------
  setStatus(s, detail) { this.status = s; this.detail = detail; this.renderUI(); },

  setupUI() {
    const $ = id => document.getElementById(id);
    $("sync-open").addEventListener("click", () => {
      $("sync-error").textContent = "";
      $("sync-login-hint").textContent = "Почта и пароль. Нет аккаунта — нажмите «Создать аккаунт».";
      $("login-dialog").showModal();
      $("login-title").focus({ preventScroll: true });
    });
    $("login-cancel").addEventListener("click", () => $("login-dialog").close());
    $("login-form").addEventListener("submit", e => { e.preventDefault(); this.signIn(); });
    $("sync-signup").addEventListener("click", () => this.signUp());
    $("sync-now").addEventListener("click", () => this.schedule(0));
    $("sync-out").addEventListener("click", async () => {
      await this.client.auth.signOut();
      this.saveMeta({});
      this.user = null;
      this.setStatus("off");
    });
  },

  creds() {
    const email = document.getElementById("sync-email").value.trim();
    const password = document.getElementById("sync-pass").value;
    const err = document.getElementById("sync-error");
    if (!/^\S+@\S+\.\S+$/.test(email)) { err.textContent = "Введите почту."; return null; }
    if (password.length < 6) { err.textContent = "Пароль — не короче 6 символов."; return null; }
    err.textContent = "";
    return { email, password };
  },

  async signIn() {
    const c = this.creds();
    if (!c) return;
    const err = document.getElementById("sync-error");
    if (!this.client) await this.start();
    if (!this.client) { err.textContent = "Нет связи с сервером. Проверьте интернет."; return; }
    const btn = document.getElementById("sync-signin");
    btn.disabled = true;
    const { error } = await this.client.auth.signInWithPassword(c);
    btn.disabled = false;
    if (error) {
      err.textContent = /confirm/i.test(error.message)
        ? "Почта ещё не подтверждена: откройте письмо от Supabase и нажмите ссылку, затем войдите снова."
        : "Неверная почта или пароль.";
      return;
    }
    document.getElementById("sync-pass").value = "";
    document.getElementById("login-dialog").close();
    toast("Вход выполнен. Синхронизирую…");
  },

  async signUp() {
    const c = this.creds();
    if (!c) return;
    const err = document.getElementById("sync-error");
    if (!this.client) await this.start();
    if (!this.client) { err.textContent = "Нет связи с сервером. Проверьте интернет."; return; }
    const btn = document.getElementById("sync-signup");
    btn.disabled = true;
    const { data, error } = await this.client.auth.signUp({
      ...c, options: { emailRedirectTo: location.origin + location.pathname },
    });
    btn.disabled = false;
    if (error) { err.textContent = `Не удалось создать аккаунт: ${error.message}`; return; }
    document.getElementById("sync-pass").value = "";
    if (data.session) { document.getElementById("login-dialog").close(); toast("Аккаунт создан. Синхронизирую…"); return; }
    document.getElementById("sync-login-hint").textContent =
      `Письмо отправлено на ${c.email}. Нажмите в нём ссылку подтверждения (можно на любом устройстве), потом вернитесь сюда и нажмите «Войти».`;
  },

  renderUI() {
    const $ = id => document.getElementById(id);
    if (!$("sync-card")) return;
    const signed = !!this.user;
    $("sync-off").hidden = this.configured();
    $("sync-login").hidden = !this.configured() || signed;
    $("sync-in").hidden = !signed;
    if (signed) {
      $("sync-user").textContent = this.user.email || "";
      const pending = Object.keys(this.outbox()).length;
      const t = this.lastOk ? this.lastOk.toTimeString().slice(0, 5) : null;
      $("sync-state").textContent =
        this.status === "syncing" ? "Синхронизация…"
        : this.status === "offline" ? `Нет сети — изменения сохранены на устройстве${pending ? ` (${pending})` : ""} и отправятся позже.`
        : this.status === "error" ? `Ошибка синхронизации: ${this.detail || ""}`
        : t ? `Синхронизировано в ${t}${pending ? `, в очереди ${pending}` : ""}.` : "Подключено.";
    }
  },
};

window.Sync = Sync;
Sync.init();
