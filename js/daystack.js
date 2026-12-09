import { animRate } from "./anim.js";
import { prefersReducedMotion } from "./motion.js";
import { render } from "./tasks.js";
import { dateKey, el } from "./utils.js";

/* ================= Конец дня: звезда и стопка «День завершён» =================
 * Когда все задачи дня выполнены, карточки собираются в одну стопку, завтрашние выходят на первый план.
 * Нажатие на стопку раскрывает список, «Свернуть» — собирает обратно. Состояние — на сегодняшнюю дату. */
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C12.7 6.6 17.4 11.3 24 12C17.4 12.7 12.7 17.4 12 24C11.3 17.4 6.6 12.7 0 12C6.6 11.3 11.3 6.6 12 0Z"/></svg>';
export const DayStack = {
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

