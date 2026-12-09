import { animRate } from "./anim.js";
import { prefersReducedMotion } from "./motion.js";
import { checkTask, finishTask, startTask, undoTask } from "./run.js";
import { deleteDayWithUndo } from "./task-form.js";

/* ================= Свайпы, как в iPhone =================
 * Свайп только открывает кнопки под карточкой; действие — по нажатию на кнопку.
 *   planned: вправо → «Начать», влево → «Удалить»
 *   started: влево → «Завершить»
 *   done:    вправо → «Вернуть»
 */
export const SWIPE_ACTIONS = {
  planned: { lead: "start", trail: "delete" },
  reminder: { lead: "check", trail: "delete" },     // напоминание без таймера
  started: { trail: "finish" },
  done:    { lead: "undo" },
  future:  { trail: "delete" },
};
export const ACTION_LOOK = {
  start:  ["▶", "Начать"],
  check:  ["✓", "Выполнено"],
  finish: ["✓", "Завершить"],
  undo:   ["↺", "Вернуть"],
  delete: ["", "Удалить"],
};
const SWIPE_OPEN = 104;          // ширина открытой кнопки
export const EASE = "transform .34s cubic-bezier(.22, .9, .3, 1)";
let openRow = null;
export function getOpenRow() { return openRow; }
export function clearOpenRow(row) { if (!row || openRow === row) openRow = null; }              // открытая карточка (одна на экран)

function setX(li, card, x, animate) {
  card.style.transition = animate ? EASE : "none";
  card.style.transform = x ? `translateX(${x}px)` : "";
  li.dataset.swipe = x > 0 ? "right" : x < 0 ? "left" : "";
}

export function openSwipe(li, side) {
  if (openRow && openRow !== li) closeSwipe(openRow);
  const card = li.querySelector(".task-card");
  setX(li, card, side === "right" ? SWIPE_OPEN : -SWIPE_OPEN, true);
  li.classList.add("is-open");
  li.dataset.open = side;
  openRow = li;
}

export function closeSwipe(li) {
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

export function attachSwipe(li, card, status) {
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

export function runSwipeAction(li, kind) {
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
