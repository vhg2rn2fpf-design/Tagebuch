import { animRate } from "./anim.js";
import { prefersReducedMotion } from "./motion.js";
import { el } from "./utils.js";

/* ================= Прочее ================= */

let toastTimer;
export function toast(text, actionLabel, onAction) {
  const node = document.getElementById("toast");
  node.replaceChildren(el("span", null, text));
  if (actionLabel) {
    const b = el("button", "toast-action", actionLabel);
    b.type = "button";
    b.addEventListener("click", () => { hideToast(); clearTimeout(toastTimer); onAction(); });
    node.append(b);
  }
  node.getAnimations().forEach(a => a.cancel());
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, actionLabel ? 5000 : 3000);
}

// Уведомление уезжает вниз и тает.
function hideToast() {
  const node = document.getElementById("toast");
  if (node.hidden) return;
  if (prefersReducedMotion()) { node.hidden = true; return; }
  node.style.pointerEvents = "none";
  node.animate([{ opacity: 1, transform: "translate(-50%, 0)" }, { opacity: 0, transform: "translate(-50%, 16px)" }],
    { duration: 240 / animRate(), easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" })
    .onfinish = a => { node.hidden = true; node.style.pointerEvents = ""; node.getAnimations().forEach(x => x.cancel()); };
}

