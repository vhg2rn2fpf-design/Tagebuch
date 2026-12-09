import { plural } from "./goals.js";
import { prefersReducedMotion } from "./motion.js";
import { DB } from "./store.js";
import { Sync } from "./sync.js";
import { toast } from "./toast.js";
import { el } from "./utils.js";

/* ================= Аккаунт: приветствие, пробный период, вход/регистрация, сброс пароля, удаление =================
 * До регистрации всё лежит только в браузере. Первые 7 дней можно пользоваться без аккаунта:
 * в углу кружок с числом оставшихся дней (меньше суток — часов). Потом приложение просит войти;
 * данные пробного периода при первом входе уходят в аккаунт (Sync.pushAll). */

const LEGAL_VERSION = "2026-12-08";
const LEGAL = {
  terms: {
    title: "Условия использования",
    html: `
<p class="legal-date">Редакция от 8 декабря 2026 года</p>
<h3>1. Что это за сервис</h3>
<p>Tagebuch — личный планировщик и дневник: задачи и напоминания, таймер, история выполненного, цели и записи Page. Сервис бесплатный и предназначен для личного использования.</p>
<h3>2. Кто может пользоваться</h3>
<p>Пользоваться Tagebuch можно с 16 лет. Создавая аккаунт, вы подтверждаете, что вам есть 16 лет и вы принимаете эти условия и политику конфиденциальности.</p>
<h3>3. Аккаунт и пароль</h3>
<p>Для аккаунта нужны почта и пароль. Вы отвечаете за сохранность пароля и за всё, что делается в вашем аккаунте. Если вы забыли пароль, его можно сбросить по почте. Если считаете, что пароль узнал кто-то другой, смените его.</p>
<h3>4. Пробный период без регистрации</h3>
<p>Без аккаунта приложением можно пользоваться 7 дней. В это время данные хранятся только в вашем браузере, и если очистить данные браузера или удалить приложение, они пропадут. После 7 дней для продолжения нужен аккаунт; всё, что вы записали, перенесётся в него.</p>
<h3>5. Ваши записи</h3>
<p>Всё, что вы пишете, принадлежит вам. Вы отвечаете за содержимое своих задач, записей и сообщений. Мы не читаем ваши записи и не используем их в своих целях.</p>
<h3>6. Что запрещено</h3>
<p>Нельзя хранить и распространять через сервис незаконный контент, пытаться получить доступ к чужим аккаунтам и данным, взламывать сервис, мешать его работе, перегружать его автоматическими запросами.</p>
<h3>7. Отключение и удаление аккаунта</h3>
<p>За нарушение этих условий аккаунт может быть отключён или удалён. Вы сами можете удалить свой аккаунт в любой момент: Настройки → Аккаунт → «Удалить аккаунт». Удаление стирает все ваши данные на сервере, вернуть их будет нельзя.</p>
<h3>8. Без гарантий</h3>
<p>Сервис предоставляется «как есть». Мы стараемся, чтобы он работал стабильно, но не гарантируем бесперебойную работу и не отвечаем за потерю данных, в том числе из-за очистки браузера до регистрации, сбоев устройства или сети.</p>
<h3>9. Изменения условий</h3>
<p>Условия могут меняться. О существенных изменениях мы сообщим в приложении. Если вы продолжаете пользоваться сервисом после изменений, значит, вы с ними согласны.</p>
<h3>10. Связь</h3>
<p>Вопросы и жалобы — через Настройки → «Обратная связь».</p>`,
  },
  privacy: {
    title: "Политика конфиденциальности",
    html: `
<p class="legal-date">Редакция от 8 декабря 2026 года</p>
<h3>1. Какие данные мы храним</h3>
<ul>
<li>Почту и пароль. Пароль хранится только в зашифрованном (хешированном) виде, его не видит никто, включая администратора.</li>
<li>То, что вы создаёте: задачи, выполнения, выводы и комментарии, цели, записи Page и хештеги.</li>
<li>Даты регистрации, последнего входа и последних изменений, а также дату согласия с этими условиями.</li>
<li>Сообщения, которые вы отправляете через «Обратную связь».</li>
<li>Технические сообщения об ошибках приложения: текст ошибки, версия приложения, тип браузера и размер экрана. Содержимое ваших записей в них не попадает.</li>
</ul>
<h3>2. Зачем</h3>
<p>Чтобы приложение работало, данные синхронизировались между вашими устройствами, а мы могли исправлять ошибки и отвечать на вопросы. Больше ни для чего.</p>
<h3>3. Где хранятся</h3>
<p>На вашем устройстве (в браузере) и на сервере базы данных Supabase. Передача защищена шифрованием (HTTPS). До регистрации данные есть только на устройстве.</p>
<h3>4. Кто видит</h3>
<p>Содержимое задач, целей и записей видите только вы — это закреплено правилами доступа в самой базе. Администратор видит только почту, даты регистрации и входа, количество записей (без их текста), общую статистику, ваши обращения в обратную связь и технические ошибки.</p>
<h3>5. Чего мы не делаем</h3>
<p>Не продаём и не передаём ваши данные третьим лицам, не показываем рекламу, не отслеживаем вас на других сайтах.</p>
<h3>6. Удаление</h3>
<p>Вы можете удалить аккаунт в Настройках. При удалении стираются почта, пароль, все задачи, цели, записи, обращения и ошибки, связанные с аккаунтом. Данные на устройстве удаляются вместе с ним.</p>
<h3>7. Хранение на устройстве</h3>
<p>Приложение сохраняет данные и настройки в хранилище браузера, чтобы работать без интернета. Это не рекламные файлы cookie.</p>
<h3>8. Изменения</h3>
<p>Если политика изменится, мы сообщим об этом в приложении.</p>
<h3>9. Связь</h3>
<p>Вопросы о данных — через Настройки → «Обратная связь».</p>`,
  },
};

const Legal = {
  setup() {
    document.querySelectorAll("[data-legal]").forEach(n => { n.innerHTML = LEGAL[n.dataset.legal].html; });
    document.querySelectorAll(".doc-row").forEach(b => b.addEventListener("click", () => this.open(b.dataset.doc)));
  },
  open(kind) {
    document.getElementById("doc-title").textContent = LEGAL[kind].title;
    document.getElementById("doc-body").innerHTML = LEGAL[kind].html;
    const d = document.getElementById("doc-dialog");
    d.showModal();
    d.querySelector(".legal-text").scrollTop = 0;
    document.getElementById("doc-title").focus({ preventScroll: true });
  },
};

/* ---------- Пробный период ---------- */
const Trial = {
  KEY: "planner.trial",
  DAYS: 7,
  registered() {
    try {
      return !!(localStorage.getItem("planner.registered") || localStorage.getItem("planner.auth") ||
        JSON.parse(localStorage.getItem("planner.sync") || "{}").userId);
    } catch (e) { return false; }
  },
  data() { try { return JSON.parse(localStorage.getItem(this.KEY) || "null"); } catch (e) { return null; } },
  begin() { if (!this.data()) localStorage.setItem(this.KEY, JSON.stringify({ start: new Date().toISOString() })); this.update(); },
  left() {
    const d = this.data();
    if (!d) return Infinity;
    return new Date(d.start).getTime() + this.DAYS * 86400000 - Date.now();
  },
  // Число в кружке: дни (вверх), а в последние сутки — часы.
  label(ms) {
    if (ms <= 0) return { n: "0", unit: "", tone: "red" };
    if (ms < 86400000) return { n: String(Math.max(1, Math.ceil(ms / 3600000))), unit: "ч", tone: "red" };
    const d = Math.min(this.DAYS, Math.ceil(ms / 86400000));
    return { n: String(d), unit: "", tone: d >= 5 ? "green" : d >= 3 ? "yellow" : "red" };
  },
  words(ms) {
    if (ms < 86400000) { const h = Math.max(1, Math.ceil(ms / 3600000)); return `${h} ${plural(h, "час", "часа", "часов")}`; }
    const d = Math.min(this.DAYS, Math.ceil(ms / 86400000));
    return `${d} ${plural(d, "день", "дня", "дней")}`;
  },
  update() {
    const badge = document.getElementById("trial-badge");
    const hint = document.getElementById("acc-login-hint");
    const reg = this.registered();
    const ms = this.left();
    const active = !reg && ms !== Infinity;
    badge.hidden = !active;
    document.body.classList.toggle("has-trial", active);
    if (hint) hint.textContent = active && ms > 0
      ? `Без аккаунта осталось ${this.words(ms)}. Данные пока только на этом устройстве.`
      : "Войдите, чтобы задачи были на всех устройствах.";
    if (active) {
      const l = this.label(ms);
      const num = document.getElementById("trial-num");
      num.textContent = l.n;
      num.dataset.unit = l.unit;
      badge.dataset.tone = l.tone;
      badge.setAttribute("aria-label", `Без регистрации осталось ${this.words(Math.max(ms, 1))}`);
    }
    Gate.toggle(active && ms <= 0);
  },
  info() {
    const ms = this.left();
    document.getElementById("trial-title").textContent = ms < 86400000 ? `Осталось ${this.words(ms)}` : `Осталось ${this.words(ms)}`;
    document.getElementById("trial-text").textContent =
      `Столько ещё можно пользоваться Tagebuch без регистрации. Потом приложение попросит создать аккаунт или войти. ` +
      `Пока данные хранятся только в этом браузере: если его очистить, они пропадут. Всё, что вы успеете записать, перенесётся в аккаунт.`;
    document.getElementById("trial-dialog").showModal();
  },
  // Подсказка рядом с кружком в первый раз.
  tip() {
    const badge = document.getElementById("trial-badge");
    if (badge.hidden) return;
    const tip = el("div", "trial-tip", `Столько дней можно пользоваться без регистрации. Нажмите, чтобы узнать больше.`);
    document.body.append(tip);
    const hide = () => {
      if (!tip.isConnected) return;
      if (prefersReducedMotion()) return tip.remove();
      tip.animate([{ opacity: 1 }, { opacity: 0, transform: "translate3d(0,-4px,0)" }], { duration: 220, fill: "forwards" }).onfinish = () => tip.remove();
    };
    if (!prefersReducedMotion()) {
      badge.animate([{ transform: "scale(.4)", opacity: 0 }, { transform: "scale(1.15)", opacity: 1, offset: .6 }, { transform: "none", opacity: 1 }], { duration: 520, easing: "ease-out" });
      tip.animate([{ opacity: 0, transform: "translate3d(0,-6px,0)" }, { opacity: 1, transform: "none" }], { duration: 300, delay: 300, easing: "ease-out", fill: "backwards" });
    }
    setTimeout(hide, 7000);
    tip.addEventListener("click", () => { hide(); this.info(); });
    badge.addEventListener("click", hide, { once: true });
  },
  setup() {
    document.getElementById("trial-badge").addEventListener("click", () => this.info());
    document.getElementById("trial-register").addEventListener("click", () => {
      document.getElementById("trial-dialog").close();
      Auth.open("signup");
    });
    this.update();
    setInterval(() => this.update(), 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) this.update(); });
  },
};

/* ---------- Экран «7 дней прошли» ---------- */
const Gate = {
  toggle(on) {
    const g = document.getElementById("gate");
    if (on === !g.hidden) return;
    g.hidden = !on;
    document.body.classList.toggle("gated", on);
    if (on && !prefersReducedMotion()) g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
  },
  setup() {
    document.getElementById("gate-signup").addEventListener("click", () => Auth.open("signup"));
    document.getElementById("gate-login").addEventListener("click", () => Auth.open("login"));
  },
};

/* ---------- Приветствие ---------- */
const Onboard = {
  i: 0,
  setup() {
    const root = document.getElementById("onboard");
    if (!document.documentElement.dataset.onboard) { root.remove(); return; }
    // Тот, кто уже входил (флаг мог не успеть записаться), приветствие не видит.
    if (Trial.registered()) { this.close(true); return; }
    const track = document.getElementById("ob-track");
    const slides = [...track.children];
    const dots = [...document.querySelectorAll("#ob-dots span")];
    const next = document.getElementById("ob-next");
    const sync = () => {
      const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      if (i === this.i && dots[i].classList.contains("is-on")) return;
      this.i = i;
      dots.forEach((d, k) => d.classList.toggle("is-on", k === i));
      next.classList.toggle("is-gone", i === slides.length - 1);
      document.getElementById("ob-skip").classList.toggle("is-gone", i === slides.length - 1);
    };
    track.addEventListener("scroll", () => requestAnimationFrame(sync), { passive: true });
    const go = i => track.scrollTo({ left: i * track.clientWidth, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    next.addEventListener("click", () => go(Math.min(slides.length - 1, this.i + 1)));
    document.getElementById("ob-skip").addEventListener("click", () => go(slides.length - 1));
    document.getElementById("ob-later").addEventListener("click", () => this.close());
    document.getElementById("ob-signup").addEventListener("click", () => { this.close(false, true); Auth.open("signup"); });
    document.getElementById("ob-login").addEventListener("click", () => { this.close(false, true); Auth.open("login"); });
    addEventListener("keydown", e => {
      if (!root.isConnected) return;
      if (e.key === "ArrowRight") go(Math.min(slides.length - 1, this.i + 1));
      if (e.key === "ArrowLeft") go(Math.max(0, this.i - 1));
    });
    sync();
  },
  close(silent, quiet) {
    const root = document.getElementById("onboard");
    delete document.documentElement.dataset.onboard;
    if (silent) { root && root.remove(); return; }
    Trial.begin();
    const done = () => { root.remove(); if (!quiet) Trial.tip(); };
    if (!root || prefersReducedMotion()) return root ? done() : null;
    document.documentElement.dataset.onboard = "closing";
    root.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(1.03)" }], { duration: 320, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" })
      .onfinish = () => { delete document.documentElement.dataset.onboard; done(); };
  },
};

/* ---------- Вход, регистрация, сброс пароля ---------- */
export const Auth = {
  mode: "login",
  setup() {
    const $ = id => document.getElementById(id);
    $("sync-open").addEventListener("click", () => this.open(Trial.registered() ? "login" : "signup"));
    $("login-cancel").addEventListener("click", () => $("login-dialog").close());
    $("login-form").addEventListener("submit", e => { e.preventDefault(); this.submit(); });
    $("auth-switch").addEventListener("click", () => this.setMode(this.mode === "signup" ? "login" : "signup"));
    $("auth-forgot").addEventListener("click", () => this.setMode("reset"));
    $("auth-eye").addEventListener("click", () => {
      const show = $("sync-pass").type === "password";
      $("sync-pass").type = show ? "text" : "password";
      $("auth-eye").textContent = show ? "Скрыть" : "Показать";
      $("auth-eye").setAttribute("aria-pressed", String(show));
    });
    $("auth-resend").addEventListener("click", () => this.resend());
    $("delacc-open").addEventListener("click", () => {
      $("delacc-sure").checked = false; $("delacc-yes").disabled = true; $("delacc-error").textContent = "";
      $("delacc-dialog").showModal();
    });
    $("delacc-sure").addEventListener("change", () => { $("delacc-yes").disabled = !$("delacc-sure").checked; });
    $("delacc-yes").addEventListener("click", () => this.deleteAccount());
  },

  open(mode) {
    const $ = id => document.getElementById(id);
    $("sync-error").textContent = "";
    $("sync-pass").value = "";
    $("sync-pass").type = "password"; $("auth-eye").textContent = "Показать";
    $("auth-resend").hidden = true;
    try { if (!$("sync-email").value) $("sync-email").value = localStorage.getItem("planner.lastEmail") || ""; } catch (e) {}
    $("auth-consent").checked = false;
    $("auth-legal").querySelectorAll("details").forEach(d => { d.open = false; });
    this.setMode(mode, true);
    $("login-dialog").showModal();
    // Курсор сразу в первое пустое поле (на телефоне — только если почты ещё нет, чтобы не прыгала клавиатура).
    if (mode !== "newpass" && !$("sync-email").value) $("sync-email").focus();
    else if (mode !== "reset" && !matchMedia("(pointer: coarse)").matches) $("sync-pass").focus();
    else $("login-title").focus({ preventScroll: true });
  },

  setMode(mode, instant) {
    const $ = id => document.getElementById(id);
    const prev = this.mode;
    this.mode = mode;
    const T = {
      login:   ["Вход", "Почта и пароль от вашего аккаунта.", "Войти", "Нет аккаунта? Создать"],
      signup:  ["Регистрация", "Почта и пароль — больше ничего не нужно. Всё, что уже записано на этом устройстве, перенесётся в аккаунт.", "Создать аккаунт", "Уже есть аккаунт? Войти"],
      reset:   ["Сброс пароля", "Укажите почту аккаунта — пришлём письмо со ссылкой. Откройте её на этом устройстве и задайте новый пароль.", "Отправить письмо", "Вспомнили? Войти"],
      newpass: ["Новый пароль", "Придумайте новый пароль — не короче 6 символов.", "Сохранить пароль", ""],
    }[mode];
    $("login-title").textContent = T[0];
    $("sync-login-hint").textContent = T[1];
    $("sync-signin").textContent = T[2];
    $("auth-switch").textContent = T[3];
    $("auth-switch").hidden = mode === "newpass";
    $("auth-forgot").hidden = mode !== "login";
    $("auth-email-row").hidden = mode === "newpass";
    $("auth-pass-row").hidden = mode === "reset";
    $("auth-pass-label").textContent = mode === "newpass" ? "Новый пароль" : "Пароль";
    $("sync-pass").autocomplete = mode === "login" ? "current-password" : "new-password";
    $("auth-legal").hidden = mode !== "signup";
    $("sync-error").textContent = "";
    $("auth-resend").hidden = true;
    // Смена режима внутри открытого окна — мягкое перетекание.
    if (!instant && prev !== mode && !prefersReducedMotion()) {
      $("login-form").animate([{ opacity: .4, transform: "translate3d(0,4px,0)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
    }
  },

  creds(needPass = true) {
    const email = document.getElementById("sync-email").value.trim();
    const password = document.getElementById("sync-pass").value;
    const err = document.getElementById("sync-error");
    if (this.mode !== "newpass" && !/^\S+@\S+\.\S+$/.test(email)) { err.textContent = "Введите почту."; return null; }
    if (needPass && password.length < 6) { err.textContent = "Пароль — не короче 6 символов."; return null; }
    err.textContent = "";
    return { email, password };
  },

  async client() {
    if (!Sync.client) await Sync.start();
    return Sync.client;
  },

  async submit() {
    const err = document.getElementById("sync-error");
    const btn = document.getElementById("sync-signin");
    const c = this.creds(this.mode !== "reset");
    if (!c) return;
    if (this.mode === "signup" && !document.getElementById("auth-consent").checked) {
      err.textContent = "Чтобы создать аккаунт, отметьте согласие с условиями и политикой.";
      const box = document.querySelector("#auth-legal .consent");
      if (!prefersReducedMotion()) box.animate([{ transform: "none" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "none" }], { duration: 300 });
      return;
    }
    const client = await this.client().catch(() => null);
    if (!client) { err.textContent = "Нет связи с сервером. Проверьте интернет."; return; }
    btn.disabled = true;
    try {
      if (this.mode === "login") await this.signIn(client, c);
      else if (this.mode === "signup") await this.signUp(client, c);
      else if (this.mode === "reset") await this.sendReset(client, c);
      else await this.setPassword(client, c);
    } finally { btn.disabled = false; }
  },

  async signIn(client, c) {
    const err = document.getElementById("sync-error");
    const { error } = await client.auth.signInWithPassword(c);
    if (error) {
      const unconfirmed = /confirm/i.test(error.message);
      err.textContent = unconfirmed
        ? "Почта ещё не подтверждена: откройте письмо и нажмите ссылку, потом войдите снова."
        : /rate|too many|seconds/i.test(error.message) ? "Слишком много попыток. Подождите минуту."
        : /fetch|network|failed/i.test(error.message) ? "Нет связи с сервером. Проверьте интернет."
        : "Неверная почта или пароль. Забыли пароль? Нажмите «Забыли пароль?» ниже.";
      document.getElementById("auth-resend").hidden = !unconfirmed;
      return;
    }
    try { localStorage.setItem("planner.lastEmail", c.email); } catch (e) {}
    document.getElementById("sync-pass").value = "";
    document.getElementById("login-dialog").close();
    toast("Вход выполнен. Синхронизирую…");
  },

  async signUp(client, c) {
    const err = document.getElementById("sync-error");
    const at = new Date().toISOString();
    const { data, error } = await client.auth.signUp({
      ...c, options: { emailRedirectTo: location.origin + location.pathname, data: { terms_version: LEGAL_VERSION, terms_accepted_at: at } },
    });
    if (error) {
      err.textContent = /registered|exists/i.test(error.message) ? "Аккаунт с этой почтой уже есть — войдите." : `Не удалось создать аккаунт: ${error.message}`;
      return;
    }
    localStorage.setItem("planner.consent", JSON.stringify({ version: LEGAL_VERSION, at }));
    try { localStorage.setItem("planner.lastEmail", c.email); } catch (e) {}
    document.getElementById("sync-pass").value = "";
    if (data.session) { document.getElementById("login-dialog").close(); toast("Аккаунт создан. Синхронизирую…"); return; }
    this.setMode("login");
    document.getElementById("sync-login-hint").textContent =
      `Письмо отправлено на ${c.email}. Нажмите в нём ссылку — вы войдёте автоматически. Или подтвердите почту и войдите здесь.`;
  },

  async resend() {
    const err = document.getElementById("sync-error");
    const email = document.getElementById("sync-email").value.trim();
    const client = await this.client().catch(() => null);
    if (!client) { err.textContent = "Нет связи с сервером. Проверьте интернет."; return; }
    const { error } = await client.auth.resend({ type: "signup", email, options: { emailRedirectTo: location.origin + location.pathname } });
    document.getElementById("auth-resend").hidden = true;
    err.textContent = error ? (/rate|limit|seconds/i.test(error.message) ? "Слишком часто. Подождите минуту." : `Не удалось отправить: ${error.message}`) : "";
    if (!error) toast("Письмо отправлено ещё раз.");
  },

  async sendReset(client, c) {
    const err = document.getElementById("sync-error");
    const { error } = await client.auth.resetPasswordForEmail(c.email, { redirectTo: location.origin + location.pathname });
    if (error) { err.textContent = /rate|limit|seconds/i.test(error.message) ? "Слишком часто. Подождите минуту и попробуйте снова." : `Не удалось отправить: ${error.message}`; return; }
    document.getElementById("sync-login-hint").textContent = `Если аккаунт с почтой ${c.email} есть, письмо уже в пути. Откройте ссылку из него на этом устройстве.`;
  },

  async setPassword(client, c) {
    const err = document.getElementById("sync-error");
    const { error } = await client.auth.updateUser({ password: c.password });
    if (error) { err.textContent = `Не удалось сменить пароль: ${error.message}`; return; }
    document.getElementById("sync-pass").value = "";
    document.getElementById("login-dialog").close();
    toast("Пароль изменён.");
  },

  // Вход по ссылке из письма: #access_token=…&refresh_token=…&type=signup|recovery
  async fromUrl(client) {
    const h = location.hash.slice(1);
    if (!/access_token=|error_description=/.test(h)) return;
    const p = new URLSearchParams(h);
    history.replaceState(null, "", location.pathname + location.search);
    if (p.get("error_description")) {
      const msg = p.get("error_description");
      setTimeout(() => toast(/expired|invalid/i.test(msg) ? "Ссылка устарела. Запросите новую." : msg), 600);
      return;
    }
    const { error } = await client.auth.setSession({ access_token: p.get("access_token"), refresh_token: p.get("refresh_token") });
    if (error) { setTimeout(() => toast("Ссылка устарела. Запросите новую."), 600); return; }
    if (p.get("type") === "recovery") setTimeout(() => this.open("newpass"), 400);
    else setTimeout(() => toast("Почта подтверждена — вы вошли."), 600);
  },

  onUser(user) {
    if (user) {
      localStorage.setItem("planner.registered", "1");
      const g = document.getElementById("gate");
      if (!g.hidden) toast("Готово! Всё, что вы записали, переносится в аккаунт.");
      if (document.documentElement.dataset.onboard) Onboard.close(true);
    }
    document.getElementById("delacc-open").hidden = !user;
    Trial.update();
  },

  async deleteAccount() {
    const $ = id => document.getElementById(id);
    const btn = $("delacc-yes");
    btn.disabled = true;
    const { error } = await Sync.client.rpc("delete_my_account").then(r => r, e => ({ error: e }));
    if (error) {
      btn.disabled = false;
      $("delacc-error").textContent = /admin/i.test(error.message || "") ? "Аккаунт администратора так удалить нельзя."
        : (error.code === "PGRST202" || /schema cache|does not exist/i.test(error.message || "")) ? "Удаление пока недоступно: база не обновлена."
        : `Не получилось: ${error.message || error}`;
      return;
    }
    // Сервер всё стёр — чистим и это устройство и начинаем с чистого листа.
    try { await Sync.client.auth.signOut({ scope: "local" }); } catch (e) {}
    Object.keys(localStorage).filter(k => k.startsWith("planner.")).forEach(k => localStorage.removeItem(k));
    try { if (DB.db) DB.db.close(); } catch (e) {}
    await new Promise(res => { const r = indexedDB.deleteDatabase("tagebuch"); r.onsuccess = r.onerror = r.onblocked = () => res(); });
    location.reload();
  },
};
window.Auth = Auth;

export function initAccount() {
  Legal.setup();
  Gate.setup();
  Auth.setup();
  Trial.setup();
  Onboard.setup();
  document.getElementById("delacc-open").hidden = true;
}

