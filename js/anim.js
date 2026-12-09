/* ================= Скорость анимаций =================
 * На большом экране те же анимации проходят больший путь и кажутся быстрее,
 * поэтому на компьютере всё проигрывается медленнее (×1/0.65 ≈ в полтора раза).
 * Работает для CSS-анимаций, CSS-переходов и анимаций из JS (element.animate). */
export const animRate = () => (matchMedia("(min-width: 768px)").matches ? 0.65 : 1);
function slowDown(target) {
  const rate = animRate();
  if (rate === 1 || !target.getAnimations) return;
  for (const a of target.getAnimations({ subtree: true })) {
    if (!a._slowed) { a.playbackRate *= rate; a._slowed = true; }
  }
}
document.addEventListener("animationstart", e => slowDown(e.target));
document.addEventListener("transitionrun", e => slowDown(e.target));
const nativeAnimate = Element.prototype.animate;
Element.prototype.animate = function (...args) {
  const a = nativeAnimate.apply(this, args);
  const rate = animRate();
  if (rate !== 1) { a.playbackRate *= rate; a._slowed = true; }
  return a;
};
