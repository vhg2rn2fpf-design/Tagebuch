import { completeTask } from "./run.js";
import { Store } from "./store.js";
import { addDays, dateKey, formatDuration, occursOn, parseDateKey } from "./utils.js";

// Ближайшая дата после `after` (не включая), когда задача повторяется.
export function nextTaskDate(task, after = new Date()) {
  if (task.once) return task.once > dateKey(after) ? parseDateKey(task.once) : null;
  for (let i = 1; i <= 21; i++) {
    const d = addDays(after, i);
    if (occursOn(task, d)) return d;
  }
  return null;
}

export function formatDateHuman(d) {
  const today = dateKey(), key = dateKey(d);
  if (key === today) return "сегодня";
  if (key === dateKey(addDays(new Date(), 1))) return "завтра";
  return d.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "long" });
}

export const FinishDialog = {
  setup() {
    this.dlg = document.getElementById("finish-dialog");
    this.form = document.getElementById("finish-form");
    this.f = this.form.elements;
    document.getElementById("finish-cancel").addEventListener("click", () => this.dlg.close());
    document.getElementById("finish-next").addEventListener("click", () => this.submitConclusion());
    document.getElementById("next-skip").addEventListener("click", () => this.done());
    document.getElementById("next-save").addEventListener("click", () => {
      const text = this.f.nextComment.value.trim();
      if (text && this.nextDate) {
        Store.ensureOccurrence(this.taskId, dateKey(this.nextDate)).comment = text;
        Store.save();
      }
      this.done();
    });
    this.form.addEventListener("submit", e => e.preventDefault());
    // Cmd/Ctrl+Enter — дальше.
    this.form.addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        (this.step === 1 ? document.getElementById("finish-next") : document.getElementById("next-save")).click();
      }
    });
  },

  open(taskId) {
    const t = Store.getTask(taskId);
    this.taskId = taskId;
    this.form.reset();
    document.getElementById("finish-error").textContent = "";
    document.getElementById("finish-title").textContent = `Как прошло «${t.title}»?`;
    const o = Store.findOccurrence(taskId, dateKey());
    const mins = Math.round((Date.now() - new Date(o.startedAt).getTime()) / 60000);
    document.getElementById("finish-note").textContent = `Заняло ${formatDuration(Math.max(1, mins))} из ${formatDuration(o.timerDuration)}.`;
    this.show(1);
    this.dlg.showModal();
    document.getElementById("finish-title").focus({ preventScroll: true });
  },

  show(step) {
    this.step = step;
    this.form.querySelectorAll(".step").forEach(s => { s.hidden = Number(s.dataset.step) !== step; });
  },

  submitConclusion() {
    const text = this.f.conclusion.value.trim();
    if (!text) {
      document.getElementById("finish-error").textContent = "Напишите вывод — хотя бы пару слов.";
      this.f.conclusion.focus();
      return;
    }
    this.conclusion = text;
    const t = Store.getTask(this.taskId);
    this.nextDate = nextTaskDate(t);
    const next = this.nextDate && Store.findOccurrence(t.id, dateKey(this.nextDate));
    // Комментарий на следующую дату уже есть — второй шаг не показываем.
    if (!this.nextDate || (next && next.comment)) { this.done(); return; }
    document.getElementById("next-note").textContent = `Следующий раз — ${formatDateHuman(this.nextDate)}, в ${t.startTime}.`;
    this.show(2);
  },

  done() {
    // Анимацию завершения запускаем, когда окно уже закрылось, — чтобы её было видно целиком.
    const id = this.taskId, text = this.conclusion;
    let ran = false;
    const go = () => { if (!ran) { ran = true; completeTask(id, text); } };
    this.dlg.addEventListener("close", go, { once: true });
    setTimeout(go, 600);
    this.dlg.close();
  },
};
