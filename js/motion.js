import { animRate } from "./anim.js";
import { DayStack } from "./daystack.js";

// Одноразовые анимации: какую строку подсветить при следующей отрисовке.
export const flash = { added: null, done: null, started: null };

export function prefersReducedMotion() {
  return document.documentElement.dataset.motion === "off";
}

// FLIP: запоминаем положение карточек до перерисовки (в координатах документа)…
export function snapshotRows(list) {
  const map = new Map();
  list.querySelectorAll(".task[data-id]").forEach(r => {
    const rect = r.getBoundingClientRect();
    map.set(r.dataset.id, { top: rect.top + scrollY, height: rect.height });
  });
  return map;
}

// …и после перерисовки плавно переводим их из старого положения в новое.
// Новая задача появляется над списком и «спускается» на своё место, раздвигая соседей.
export function playFlip(list, before, addedId) {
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
export function snapshotBelow() {
  return [document.getElementById("add-btn"), ...document.querySelectorAll("#upcoming .up-day")]
    .map(e => [DayStack.belowKey(e), e.getBoundingClientRect().top + scrollY]);
}
export function playBelow(before, added) {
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

// «Отменить»: строки раскрываются по высоте, и карточка въезжает обратно с той стороны, куда уехала.
export function animateRowsIn(sel, fromDate = null) {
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
export function animateRowOut(rows, remove) {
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
