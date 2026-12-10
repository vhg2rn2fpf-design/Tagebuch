import { animRate } from "./anim.js";
import { renderGoals } from "./goals.js";
import { renderHistory, setStripMonth } from "./history.js";
import { prefersReducedMotion } from "./motion.js";
import { Page } from "./page.js";

/* ================= Разделы ================= */

let viewSwitch = null;

// «Ещё» в форме задачи: плавное раскрытие и сворачивание вместо рывка.
export function setupSmoothDetails(details) {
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

export function setupViews() {
  document.querySelectorAll(".tab[data-view]").forEach(tab => {
    tab.addEventListener("click", () => {
      if (tab.disabled) return;
      // Уже на Page — вкладка стала «+ Запись»: раскрыть или свернуть плашку записи.
      if (tab.classList.contains("is-active")) { if (tab.dataset.view === "page") { bounceIcon(tab); Page.compose(); } return; }
      const tabs = [...document.querySelectorAll(".tab[data-view]")];
      const prevTab = tabs.find(t => t.classList.contains("is-active"));
      const dir = prevTab && tabs.indexOf(tab) < tabs.indexOf(prevTab) ? -1 : 1;   // вправо по вкладкам — экран приходит справа
      document.querySelectorAll(".tab").forEach(t => t.classList.toggle("is-active", t === tab));
      bounceIcon(tab);
      const from = [...document.querySelectorAll(".view")].find(v => !v.hidden);
      const to = document.getElementById(`view-${tab.dataset.view}`);
      const show = () => {
        document.querySelectorAll(".view").forEach(v => { v.hidden = v !== to; v.style.animation = "none"; });
        if (tab.dataset.view === "history") { setStripMonth(0); renderHistory(); }
        if (tab.dataset.view === "goals") renderGoals();
        Page.compose(false, true);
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

