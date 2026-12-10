import { animRate } from "./anim.js";
import { prefersReducedMotion } from "./motion.js";
import { Page } from "./page.js";
import { dateKey, el, parseDateKey } from "./utils.js";

/* Календарь на Page: месяц, дни с записями отмечены точкой, нажатие — открыть запись этого дня. */
export const PageCal = {
  month: null,
  init() {
    this.btn = document.getElementById("pg-cal-btn");
    this.box = document.getElementById("pg-cal");
    this.btn.addEventListener("click", () => (this.box.hidden ? this.open() : this.collapse()));
    document.getElementById("pg-cal-prev").addEventListener("click", () => this.shift(-1));
    document.getElementById("pg-cal-next").addEventListener("click", () => this.shift(1));
    // Календарь остаётся открытым при выборе дат; закрывается, когда страницу прокрутили вниз.
    let y0 = 0;
    window.addEventListener("scroll", () => {
      if (this.box.hidden || this.closing) { y0 = window.scrollY; return; }
      if (window.scrollY > y0 + 40 && window.scrollY > 80) this.collapse();
    }, { passive: true });
  },
  open() {
    const d = parseDateKey(Page.date);
    this.month = new Date(d.getFullYear(), d.getMonth(), 1);
    this.draw();
    this.box.hidden = false;
    this.btn.setAttribute("aria-expanded", "true");
    this.btn.classList.add("is-on");
    if (!prefersReducedMotion()) {
      const h = this.box.offsetHeight;
      this.box.style.overflow = "hidden";
      this.box.animate([{ height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px" }, { height: h + "px", opacity: 1 }],
        { duration: 380 / animRate(), easing: "cubic-bezier(.16, 1, .3, 1)" }).onfinish = () => { this.box.style.overflow = ""; };
    }
  },
  collapse() {
    if (this.box.hidden || this.closing) return;
    this.btn.setAttribute("aria-expanded", "false");
    this.btn.classList.remove("is-on");
    const end = () => { this.closing = false; this.box.hidden = true; this.box.style.overflow = ""; };
    if (prefersReducedMotion()) return end();
    this.closing = true;
    this.box.style.overflow = "hidden";
    const a = this.box.animate([{ height: this.box.offsetHeight + "px", opacity: 1 }, { height: "0px", opacity: 0, paddingTop: "0px", paddingBottom: "0px", marginBottom: "0px" }],
      { duration: 340 / animRate(), easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
    a.onfinish = () => { end(); a.cancel(); };
  },
  shift(n) { this.month = new Date(this.month.getFullYear(), this.month.getMonth() + n, 1); this.draw(); },
  draw() {
    const today = dateKey(), m = this.month, now = new Date();
    document.getElementById("pg-cal-title").textContent =
      m.toLocaleDateString("ru-RU", { month: "long", ...(m.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) }).replace(" г.", "");
    document.getElementById("pg-cal-next").disabled = m >= new Date(now.getFullYear(), now.getMonth(), 1);
    const withNotes = new Set(Page.live().map(n => n.date));
    const grid = document.getElementById("pg-cal-grid");
    const cells = [];
    const lead = (m.getDay() + 6) % 7;                         // неделя с понедельника
    for (let i = 0; i < lead; i++) cells.push(el("span"));
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    for (let n = 1; n <= days; n++) {
      const key = dateKey(new Date(m.getFullYear(), m.getMonth(), n));
      const b = el("button", "cal-day", String(n));
      b.type = "button";
      if (key > today) b.disabled = true;
      if (key === today) b.classList.add("is-today");
      if (withNotes.has(key)) b.classList.add("has-dot");
      if (key === Page.date && !Page.tag) b.classList.add("is-selected");
      b.addEventListener("click", () => {
        const dir = key < Page.date ? -1 : key > Page.date ? 1 : "fade";
        Page.tag = null;
        Page.date = key;
        this.draw();
        Page.render(dir);
      });
      cells.push(b);
    }
    grid.replaceChildren(...cells);
  },
};

