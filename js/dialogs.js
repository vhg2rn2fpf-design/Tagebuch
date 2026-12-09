import { prefersReducedMotion } from "./motion.js";

/* ================= PWA: установка и офлайн ================= */
/* ================= Окна: плавное закрытие и без рамки фокуса после касания ================= */
// Касание/мышь — рамку фокуса не показываем; клавиатура (Tab) — показываем.
addEventListener("pointerdown", () => document.documentElement.classList.add("pointer-input"), true);
addEventListener("keydown", e => { if (e.key === "Tab") document.documentElement.classList.remove("pointer-input"); }, true);

(() => {
  const nativeClose = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.close = function (value) {
    if (!this.open || this.classList.contains("is-closing")) return;
    const done = () => {
      this.classList.remove("is-closing");
      nativeClose.call(this, value);
      // После закрытия не оставляем выделение на строке, с которой окно открыли.
      if (document.documentElement.classList.contains("pointer-input") && document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    };
    if (!this.classList.contains("sheet") || prefersReducedMotion()) return done();
    this.classList.add("is-closing");
    let finished = false;
    const fin = () => { if (!finished) { finished = true; done(); } };
    this.addEventListener("animationend", function h(e) { if (e.target === this) { this.removeEventListener("animationend", h); fin(); } });
    setTimeout(fin, 400);                       // на случай, если animationend не придёт
  };
  // Окно открывают снова, пока оно ещё закрывается, — сразу заканчиваем закрытие.
  const nativeShow = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    if (this.classList.contains("is-closing")) { this.classList.remove("is-closing"); nativeClose.call(this); }
    return nativeShow.call(this);
  };
  // Esc и кнопки формы method="dialog" — тоже через плавное закрытие.
  document.addEventListener("cancel", e => {
    if (e.target instanceof HTMLDialogElement) { e.preventDefault(); e.target.close(); }
  }, true);
  document.addEventListener("submit", e => {
    const f = e.target;
    if (e.defaultPrevented || f.method !== "dialog") return;
    const dlg = f.closest("dialog");
    if (!dlg) return;
    e.preventDefault();
    dlg.close(e.submitter ? e.submitter.value : undefined);
  });
})();

