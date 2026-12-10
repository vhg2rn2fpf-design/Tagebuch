import { prefersReducedMotion } from "./motion.js";
import { Store } from "./store.js";
import { fillSelect, openTaskForm } from "./task-form.js";
import { render } from "./tasks.js";
import { toast } from "./toast.js";
import { activeTasks, dateKey, el, formatRepeat, isActive, uid } from "./utils.js";

/* ================= Цели =================
 * Дерево: у цели есть parentId (null — верхний уровень). Задача может относиться к нескольким целям (goalIds);
 * привязка делается из окна цели.
 * Прогресс цели — выполненные из прошедших и сегодняшних выполнений её задач и задач всех подцелей. */
const collapsedGoals = new Set();

function childGoals(parentId) {
  return Store.data.goals.filter(g => (g.parentId || null) === parentId);
}

function goalDescendants(id) {
  const out = [];
  const walk = pid => childGoals(pid).forEach(g => { out.push(g.id); walk(g.id); });
  walk(id);
  return out;
}

// Цели в порядке дерева с глубиной — для выпадающих списков.
function goalsFlat(excludeId) {
  const skip = excludeId ? new Set([excludeId, ...goalDescendants(excludeId)]) : new Set();
  const out = [];
  const walk = (pid, depth) => childGoals(pid).forEach(g => {
    if (skip.has(g.id) || g.step) return;
    out.push({ g, depth });
    walk(g.id, depth + 1);
  });
  walk(null, 0);
  return out;
}

export function goalPath(id) {
  const parts = [];
  for (let g = Store.getGoal(id); g; g = g.parentId && Store.getGoal(g.parentId)) parts.unshift(g.title);
  return parts.join(" › ");
}

// Прогресс узла: отмеченные шаги и выполнения привязанных задач по расписанию внутри.
// Узлы с выключенным «Отдельно считать прогресс» не считаются и ничего не показывают.
function goalProgress(id) {
  const g = Store.getGoal(id);
  if (!g || g.noProgress) return { done: 0, total: 0 };
  let done = 0, total = 0;
  if (g.step) { total = 1; done = g.done ? 1 : 0; }
  const today = dateKey();
  const taskIds = new Set(Store.data.tasks.filter(t => (t.goalIds || []).includes(id)).map(t => t.id));
  if (taskIds.size) {
    for (const o of Store.data.occurrences) {
      if (!taskIds.has(o.taskId) || o.date > today) continue;
      if (o.status === "done") { done++; total++; }
      else if (o.status === "skipped") total++;
    }
  }
  for (const c of childGoals(id)) { const p = goalProgress(c.id); done += p.done; total += p.total; }
  return { done, total };
}

// Сворачивание/разворачивание ветки с плавной анимацией высоты.
function toggleGoal(id, wasCollapsed) {
  const ease = "cubic-bezier(.25, .9, .3, 1)";
  const find = () => document.querySelector(`#goal-tree .goal[data-id="${id}"] > .goal-tree`);
  if (wasCollapsed) {
    collapsedGoals.delete(id);
    renderGoals();
    const ul = find();
    if (ul && !prefersReducedMotion()) {
      const h = ul.getBoundingClientRect().height;
      ul.style.overflow = "hidden";
      ul.animate([{ height: "0px", opacity: 0 }, { height: h + "px", opacity: 1 }], { duration: 300, easing: ease })
        .finished.then(() => { ul.style.overflow = ""; }, () => {});
    }
    return;
  }
  const ul = find();
  collapsedGoals.add(id);
  if (!ul || prefersReducedMotion()) { renderGoals(); return; }
  ul.style.overflow = "hidden";
  ul.animate([{ height: ul.getBoundingClientRect().height + "px", opacity: 1 }, { height: "0px", opacity: 0 }], { duration: 260, easing: ease, fill: "forwards" })
    .finished.then(renderGoals, renderGoals);
}

// Меню «+»: добавить задачу или шаг внутрь.
function openAddMenu(btn, parentId) {
  document.querySelector(".goal-menu")?.remove();
  const m = el("div", "goal-menu");
  const mk = (label, step) => {
    const b = el("button", null, label);
    b.type = "button";
    b.addEventListener("click", () => { m.remove(); GoalDialog.open(null, parentId, step); });
    return b;
  };
  m.append(mk("+ Добавить задачу", false), mk("✓ Добавить шаг", true));
  const r = btn.getBoundingClientRect();
  m.style.top = r.bottom + scrollY + 4 + "px";
  m.style.right = Math.max(8, document.documentElement.clientWidth - r.right) + "px";
  document.body.append(m);
  const off = e => { if (!m.contains(e.target)) { m.remove(); removeEventListener("pointerdown", off, true); } };
  setTimeout(() => addEventListener("pointerdown", off, true), 0);
}

function goalRow(g) {
  const kids = childGoals(g.id);
  const li = el("li", g.step ? "goal is-step" : "goal");
  li.dataset.id = g.id;
  const row = el("div", g.done ? "goal-row is-done" : "goal-row");
  row.tabIndex = 0;
  row.setAttribute("role", "button");

  if (g.step) {
    const ck = el("button", g.done ? "goal-check is-on" : "goal-check", g.done ? "✓" : "");
    ck.type = "button";
    ck.setAttribute("aria-label", g.done ? "Снять отметку" : "Отметить выполненным");
    ck.addEventListener("click", e => {
      e.stopPropagation();
      g.done = !g.done;
      Store.save();
      renderGoals();
    });
    row.append(ck);
  } else {
    const tog = el("button", "goal-toggle");
    tog.type = "button";
    if (kids.length) {
      const collapsed = collapsedGoals.has(g.id);
      tog.textContent = "›";
      tog.classList.toggle("is-open", !collapsed);
      tog.setAttribute("aria-label", collapsed ? "Развернуть" : "Свернуть");
      tog.addEventListener("click", e => { e.stopPropagation(); toggleGoal(g.id, collapsed); });
    } else {
      tog.classList.add("is-leaf");
      tog.tabIndex = -1;
      tog.setAttribute("aria-hidden", "true");
    }
    row.append(tog);
  }

  const body = el("div", "goal-body");
  body.append(el("p", "goal-title", g.title));
  if (g.comment) body.append(el("p", "goal-comment", g.comment));
  const p = g.step ? { total: 0 } : goalProgress(g.id);
  if (p.total) {
    const bar = el("div", "goal-bar");
    const fill = el("span");
    fill.style.width = `${Math.round(p.done / p.total * 100)}%`;
    bar.append(fill);
    body.append(bar);
  }
  row.append(body);
  if (p.total) row.append(el("span", "goal-pct", `${Math.round(p.done / p.total * 100)}%`));

  if (!g.step) {
    const add = el("button", "goal-add-sub", "+");
    add.type = "button";
    add.title = "Добавить задачу или шаг";
    add.setAttribute("aria-label", `Добавить в «${g.title}»`);
    add.addEventListener("click", e => { e.stopPropagation(); openAddMenu(add, g.id); });
    row.append(add);
  }

  row.addEventListener("click", () => { if (!GoalDrag.justDropped) GoalDialog.open(g.id); });
  GoalDrag.attach(row, g.id);
  row.addEventListener("keydown", e => { if (e.key === "Enter") GoalDialog.open(g.id); });
  li.append(row);

  if (kids.length && !collapsedGoals.has(g.id)) {
    const ul = el("ul", "goal-tree");
    ul.append(...kids.map(goalRow));
    li.append(ul);
  }
  return li;
}

export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function renderGoals() {
  const tree = document.getElementById("goal-tree");
  document.getElementById("goal-hint").hidden = Store.data.goals.length < 2;
  const roots = childGoals(null);
  tree.replaceChildren(...roots.map(goalRow));
  if (!roots.length) {
    const empty = el("li", "empty");
    empty.append(el("p", null, "Целей пока нет. Цель — то, к чему ведут задачи и шаги: «Здоровье», «Немецкий B1»."));
    const b = el("button", "link-btn", "Добавить первую цель");
    b.type = "button";
    b.addEventListener("click", () => GoalDialog.open(null, null));
    empty.append(b);
    tree.append(empty);
  }
}

/* Перетаскивание целей: мышь — сразу после сдвига, палец — долгое нажатие.
 * Бросок на середину цели — сделать подцелью, на верх/низ строки — поставить перед/после,
 * в пустое место под деревом — на верхний уровень. В собственную ветку бросить нельзя. */
const GoalDrag = {
  state: null,
  justDropped: false,

  attach(row, id) {
    row.addEventListener("pointerdown", e => {
      if (e.button !== 0 || e.target.closest("button")) return;
      const st = { id, row, x0: e.clientX, y0: e.clientY, pointerId: e.pointerId, active: false, touch: e.pointerType !== "mouse" };
      this.state = st;
      if (st.touch) st.timer = setTimeout(() => this.start(e.clientX, e.clientY), 380);
      const move = ev => this.move(ev);
      const up = ev => { cleanup(); this.end(ev); };
      const cleanup = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    });
  },

  start(x, y) {
    const st = this.state;
    if (!st || st.active) return;
    st.active = true;
    if (navigator.vibrate) navigator.vibrate(10);
    const r = st.row.getBoundingClientRect();
    // «Призрак»: обёртка двигается за пальцем, а сама карточка внутри приподнимается (масштаб + тень).
    const ghost = el("div", "goal-ghost");
    const card = st.row.cloneNode(true);
    card.classList.add("goal-ghost-card");
    ghost.append(card);
    ghost.style.width = r.width + "px";
    ghost.style.left = r.left + "px";
    ghost.style.top = r.top + "px";
    st.dx = x - r.left; st.dy = y - r.top;
    document.body.append(ghost);
    st.ghost = ghost; st.card = card;
    if (!prefersReducedMotion()) {
      st.lift = card.animate([
        { transform: "none", boxShadow: "0 0 0 rgb(0 0 0 / 0)" },
        { transform: "scale(1.03) rotate(-0.6deg)", boxShadow: "0 14px 34px rgb(0 0 0 / .2)" },
      ], { duration: 200, easing: "cubic-bezier(.2, .9, .3, 1.15)", fill: "forwards" });
    }
    // Линия «сюда встанет» — одна, плавно переезжает между строками.
    const ind = el("div", "goal-drop-line");
    document.body.append(ind);
    st.ind = ind;
    st.row.closest(".goal").classList.add("is-dragging");
    document.body.classList.add("goal-dragging");
    st.blocked = new Set([st.id, ...goalDescendants(st.id)]);
    this.preventScroll = ev => ev.preventDefault();
    document.addEventListener("touchmove", this.preventScroll, { passive: false });
    this.place(x, y);
  },

  move(e) {
    const st = this.state;
    if (!st) return;
    const dist = Math.hypot(e.clientX - st.x0, e.clientY - st.y0);
    if (!st.active) {
      if (st.touch) { if (dist > 8) { clearTimeout(st.timer); this.state = null; } return; }   // палец двигается — это прокрутка
      if (dist > 5) this.start(e.clientX, e.clientY); else return;
    }
    e.preventDefault();
    this.place(e.clientX, e.clientY);
    // Автопрокрутка у краёв экрана.
    const edge = 70;
    if (e.clientY < edge) scrollBy(0, -12); else if (e.clientY > innerHeight - edge) scrollBy(0, 12);
  },

  // Двигает «призрак» и подсвечивает, куда упадёт цель.
  place(x, y) {
    const st = this.state;
    st.ghost.style.transform = `translate3d(${x - st.dx - parseFloat(st.ghost.style.left)}px, ${y - st.dy - parseFloat(st.ghost.style.top)}px, 0)`;
    const prev = st.target;
    st.target = null;
    let into = null, root = false, line = null;
    const under = document.elementFromPoint(x, y);
    const row = under && under.closest(".goal-row:not(.goal-ghost-card)");
    if (row) {
      const tid = row.closest(".goal").dataset.id;
      if (!st.blocked.has(tid)) {
        const r = row.getBoundingClientRect();
        const k = (y - r.top) / r.height;
        let mode = k < 0.25 ? "before" : k > 0.75 ? "after" : "into";
        if (mode === "into" && Store.getGoal(tid).step) mode = k < 0.5 ? "before" : "after";
        st.target = { id: tid, mode };
        if (mode === "into") into = row;
        else line = { left: r.left, width: r.width, top: (mode === "before" ? r.top - 5 : r.bottom + 3) + scrollY };
      }
    } else if (under && !under.closest(".tabs") && !under.closest("#goal-tree")) {
      st.target = { id: null, mode: "root" };
      root = true;
    }
    document.querySelectorAll(".goal-row.drop-into").forEach(n => { if (n !== into) n.classList.remove("drop-into"); });
    if (into) into.classList.add("drop-into");
    document.getElementById("goal-tree").classList.toggle("drop-root", root);
    // Линия: появляется на месте, дальше переезжает (transition в CSS).
    const ind = st.ind;
    if (line) {
      const pos = `translate3d(${line.left}px, ${line.top - 1.5}px, 0)`;
      if (!ind.classList.contains("is-on")) {
        ind.style.transition = "none";
        ind.style.transform = pos; ind.style.width = line.width + "px";
        ind.offsetWidth;
        ind.style.transition = "";
        ind.classList.add("is-on");
      } else { ind.style.transform = pos; ind.style.width = line.width + "px"; }
    } else ind.classList.remove("is-on");
    if (st.target && (!prev || prev.id !== st.target.id || prev.mode !== st.target.mode) && navigator.vibrate) navigator.vibrate(4);
  },

  end() {
    const st = this.state;
    this.state = null;
    if (!st) return;
    clearTimeout(st.timer);
    if (!st.active) return;
    document.removeEventListener("touchmove", this.preventScroll);
    document.body.classList.remove("goal-dragging");
    document.getElementById("goal-tree").classList.remove("drop-root");
    st.ind.remove();
    this.justDropped = true;
    setTimeout(() => { this.justDropped = false; }, 50);
    // Запоминаем, где были строки и «призрак», перерисовываем и плавно переводим всё на новые места (FLIP).
    const anim = !prefersReducedMotion();
    const before = new Map();
    if (anim) document.querySelectorAll("#goal-tree .goal[data-id] > .goal-row").forEach(r => before.set(r.parentNode.dataset.id, r.getBoundingClientRect()));
    const g = st.ghost.getBoundingClientRect();
    const fromLift = st.lift ? getComputedStyle(st.card).transform : "none";
    st.ghost.remove();
    const moved = !!st.target;
    if (st.target) this.drop(st.id, st.target);
    renderGoals();
    if (anim) this.flip(before, st, g, fromLift, moved);
  },

  flip(before, st, g, fromLift, moved) {
    const ease = "cubic-bezier(.25, .9, .3, 1)";
    const kids = new Set(goalDescendants(st.id));
    document.querySelectorAll("#goal-tree .goal[data-id] > .goal-row").forEach(row => {
      const id = row.parentNode.dataset.id;
      const r = row.getBoundingClientRect();
      if (id === st.id) {
        // Перетащенная цель «садится» из-под пальца на своё место.
        const dx = g.left - r.left, dy = g.top - r.top;
        row.animate([
          { transform: `translate3d(${dx}px, ${dy}px, 0) ${fromLift === "none" ? "" : fromLift}`, boxShadow: "0 14px 34px rgb(0 0 0 / .2)", zIndex: 5, position: "relative" },
          { transform: "none", boxShadow: "0 0 0 rgb(0 0 0 / 0)", zIndex: 5, position: "relative" },
        ], { duration: moved ? 320 : 280, easing: ease });
        return;
      }
      const b = before.get(id);
      const fade = kids.has(id) ? [{ opacity: .35 }, { opacity: 1 }] : null;
      if (!b) {
        row.animate([{ opacity: 0, transform: "translate3d(0, -6px, 0)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: 80, easing: ease, fill: "backwards" });
        return;
      }
      const dx = b.left - r.left, dy = b.top - r.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) { if (fade) row.animate(fade, { duration: 240, easing: "ease-out" }); return; }
      row.animate([
        { transform: `translate3d(${dx}px, ${dy}px, 0)`, ...(fade ? fade[0] : {}) },
        { transform: "none", ...(fade ? fade[1] : {}) },
      ], { duration: 320, easing: ease });
    });
  },

  drop(id, { id: tid, mode }) {
    const goals = Store.data.goals;
    const g = Store.getGoal(id);
    goals.splice(goals.indexOf(g), 1);
    if (mode === "root") {
      g.parentId = null;
      goals.push(g);
    } else if (mode === "into") {
      g.parentId = tid;
      collapsedGoals.delete(tid);
      goals.push(g);                                    // в конец подцелей
    } else {
      const t = Store.getGoal(tid);
      g.parentId = t.parentId || null;
      goals.splice(goals.indexOf(t) + (mode === "after" ? 1 : 0), 0, g);
    }
    Store.save();
    render();
  },
};

export const GoalDialog = {
  setup() {
    this.dlg = document.getElementById("goal-dialog");
    this.form = document.getElementById("goal-form");
    this.f = this.form.elements;
    document.getElementById("goal-add").addEventListener("click", () => this.open(null, null));
    document.getElementById("goal-cancel").addEventListener("click", () => this.dlg.close());
    document.getElementById("goal-delete").addEventListener("click", () => this.remove());
    document.getElementById("goal-pick-task").addEventListener("click", () => {
      const box = document.getElementById("goal-picker");
      box.hidden = !box.hidden;
      this.renderPicker();
    });
    document.getElementById("goal-new-task").addEventListener("click", () => {
      const id = this.commit();
      if (!id) return;
      this.dlg.close();
      renderGoals();
      openTaskForm(null, id);
    });
    document.getElementById("goal-again").addEventListener("click", () => {
      const parentId = this.f.parentId.value || null, step = this.step;
      if (!this.commit()) return;
      renderGoals();
      this.open(null, parentId, step);
    });
    this.form.addEventListener("submit", e => { e.preventDefault(); this.save(); });
  },

  open(id, parentId = null, step = false) {
    const g = id ? Store.getGoal(id) : null;
    this.step = g ? !!g.step : !!step;
    this.isRoot = g ? !g.parentId : !parentId;
    this.form.reset();
    document.getElementById("goal-error").textContent = "";
    const noun = this.step ? "шаг" : this.isRoot ? "цель" : "задача";
    const title = this.step ? ["Новый шаг", "Шаг"] : this.isRoot ? ["Новая цель", "Цель"] : ["Новая задача", "Задача"];
    document.getElementById("goal-dialog-title").textContent = g ? title[1] : title[0];
    document.getElementById("goal-delete").hidden = !g;
    document.getElementById("goal-again").hidden = !!g;
    this.f.goalId.value = g ? g.id : "";
    this.f.title.value = g ? g.title : "";
    this.f.comment.value = g ? g.comment || "" : "";
    this.f.trackProgress.checked = g ? !g.noProgress : true;
    document.getElementById("goal-track").hidden = this.step;
    document.getElementById("goal-linked").hidden = this.step;
    const opts = goalsFlat(g && g.id);
    fillSelect(this.f.parentId, ["", ...opts.map(o => o.g.id)], v => {
      if (!v) return "— верхний уровень —";
      const o = opts.find(x => x.g.id === v);
      return `${" ".repeat(o.depth)}${o.g.title}`;
    });
    this.f.parentId.value = g ? g.parentId || "" : parentId || "";

    // Задачи по расписанию: правим копию, сохраняем по «Сохранить».
    this.linked = new Set(g ? Store.data.tasks.filter(t => (t.goalIds || []).includes(g.id)).map(t => t.id) : []);
    document.getElementById("goal-picker").hidden = true;
    this.renderLinked();
    if (!this.dlg.open) this.dlg.showModal();
    this.f.title.focus({ preventScroll: true });
  },

  renderLinked() {
    const ul = document.getElementById("goal-tasks");
    ul.replaceChildren();
    const tasks = Store.data.tasks.filter(t => this.linked.has(t.id) && isActive(t));
    if (!tasks.length) ul.append(el("li", "goal-tasks-empty", "Пока нет задач."));
    for (const t of tasks) {
      const li = el("li");
      li.append(el("span", null, `${t.title} · ${formatRepeat(t)}, ${t.startTime}`));
      const x = el("button", "goal-unlink", "✕");
      x.type = "button";
      x.setAttribute("aria-label", `Отвязать «${t.title}»`);
      x.addEventListener("click", () => { this.linked.delete(t.id); this.renderLinked(); this.renderPicker(); });
      li.append(x);
      ul.append(li);
    }
  },

  renderPicker() {
    const box = document.getElementById("goal-picker");
    if (box.hidden) return;
    box.replaceChildren();
    const all = activeTasks().sort((a, b) => a.title.localeCompare(b.title, "ru"));
    if (!all.length) { box.append(el("p", "goal-tasks-empty", "Задач ещё нет.")); return; }
    for (const t of all) {
      const lab = el("label", "goal-pick");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = this.linked.has(t.id);
      cb.addEventListener("change", () => { cb.checked ? this.linked.add(t.id) : this.linked.delete(t.id); this.renderLinked(); });
      lab.append(cb, el("span", null, t.title), el("span", "goal-pick-meta", `${formatRepeat(t)}, ${t.startTime}`));
      box.append(lab);
    }
  },

  // Сохраняет цель и привязки; возвращает id или null, если не заполнено название.
  commit() {
    const title = this.f.title.value.trim();
    if (!title) { document.getElementById("goal-error").textContent = "Введите название цели."; this.f.title.focus(); return null; }
    let id = this.f.goalId.value;
    const parentId = this.f.parentId.value || null;
    const noProgress = !this.f.trackProgress.checked;
    if (id) Object.assign(Store.getGoal(id), { title, parentId, comment: this.f.comment.value.trim(), noProgress });
    else {
      id = uid();
      const ng = { id, title, parentId, comment: this.f.comment.value.trim(), noProgress };
      if (this.step) { ng.step = true; ng.done = false; }
      Store.data.goals.push(ng);
    }
    if (!this.step) for (const t of Store.data.tasks) {
      const has = (t.goalIds ||= []).includes(id);
      if (this.linked.has(t.id) && !has) t.goalIds.push(id);
      if (!this.linked.has(t.id) && has) t.goalIds = t.goalIds.filter(g => g !== id);
    }
    if (parentId) collapsedGoals.delete(parentId);
    Store.save();
    return id;
  },

  save() {
    if (!this.commit()) return;
    this.dlg.close();
    renderGoals();
    render();
  },

  // Удаление: подцели поднимаются на уровень выше, задачи переходят к родителю. Можно отменить.
  remove() {
    const id = this.f.goalId.value;
    const g = Store.getGoal(id);
    if (!g) return;
    const snapshot = { goals: Store.data.goals.map(x => ({ ...x })), tasks: Store.data.tasks.map(t => ({ ...t, goalIds: [...(t.goalIds || [])] })) };
    for (const c of Store.data.goals) if (c.parentId === id) c.parentId = g.parentId || null;
    for (const t of Store.data.tasks) {
      if (!(t.goalIds || []).includes(id)) continue;
      t.goalIds = t.goalIds.filter(x => x !== id);
      if (g.parentId && !t.goalIds.includes(g.parentId)) t.goalIds.push(g.parentId);
    }
    Store.data.goals = Store.data.goals.filter(x => x.id !== id);
    Store.save();
    this.dlg.close();
    renderGoals();
    render();
    toast(`Цель «${g.title}» удалена.`, "Отменить", () => {
      Store.data.goals = snapshot.goals;
      Store.data.tasks = snapshot.tasks;
      Store.save();
      renderGoals();
      render();
    });
  },
};

