import { prefersReducedMotion } from "./motion.js";
import { F } from "./task-form.js";
import { el } from "./utils.js";

/* ================= Барабан выбора времени ================= */

export const TimePicker = {
  hours: Array.from({ length: 24 }, (_, i) => i),
  minutes: Array.from({ length: 12 }, (_, i) => i * 5),

  setup() {
    this.root = document.getElementById("time-picker");
    this.wheels = {
      h: this.build(this.root.querySelector('[data-unit="h"]'), this.hours),
      m: this.build(this.root.querySelector('[data-unit="m"]'), this.minutes),
    };
  },

  build(node, values) {
    const items = values.map(v => {
      const it = el("div", "wheel-item", String(v).padStart(2, "0"));
      it.setAttribute("role", "option");
      it.addEventListener("click", () => this.scrollTo(wheel, values.indexOf(v), true));
      node.append(it);
      return it;
    });
    const wheel = { node, values, items, index: 0 };
    const itemH = () => items[0].offsetHeight || 36;

    let raf = 0, settle = 0;
    node.addEventListener("scroll", () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => this.paint(wheel));
      clearTimeout(settle);
      settle = setTimeout(() => this.commit(wheel), 90);
    }, { passive: true });

    node.addEventListener("keydown", e => {
      const step = { ArrowUp: -1, ArrowDown: 1, PageUp: -3, PageDown: 3 }[e.key];
      if (!step) return;
      e.preventDefault();
      this.scrollTo(wheel, Math.max(0, Math.min(values.length - 1, wheel.index + step)), true);
    });
    wheel.itemH = itemH;
    return wheel;
  },

  // Объём: элементы дальше от центра поворачиваются и бледнеют, как у барабана.
  paint(wheel) {
    const h = wheel.itemH();
    const center = wheel.node.scrollTop / h;
    wheel.items.forEach((it, i) => {
      const d = i - center;
      if (Math.abs(d) > 3) { it.style.transform = ""; return; }
      it.style.transform = `rotateX(${d * -18}deg) scale(${1 - Math.abs(d) * 0.06})`;
      it.style.opacity = String(1 - Math.min(Math.abs(d), 3) * 0.22);
    });
    const idx = Math.round(center);
    wheel.items.forEach((it, i) => it.classList.toggle("is-selected", i === idx));
  },

  commit(wheel) {
    const idx = Math.max(0, Math.min(wheel.values.length - 1, Math.round(wheel.node.scrollTop / wheel.itemH())));
    if (idx !== wheel.index && navigator.vibrate) navigator.vibrate(4);
    wheel.index = idx;
    const p = n => String(n).padStart(2, "0");
    F.startTime.value = `${p(this.hours[this.wheels.h.index])}:${p(this.minutes[this.wheels.m.index])}`;
    wheel.items.forEach((it, i) => it.setAttribute("aria-selected", String(i === idx)));
  },

  scrollTo(wheel, idx, smooth) {
    wheel.index = idx;
    wheel.node.scrollTo({ top: idx * wheel.itemH(), behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto" });
    if (!smooth) { this.paint(wheel); this.commit(wheel); }
  },

  set(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    this.scrollTo(this.wheels.h, h, false);
    // Минуты округляем до шага 5.
    this.scrollTo(this.wheels.m, Math.round(m / 5) % 12, false);
  },
};

