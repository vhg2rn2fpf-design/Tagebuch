// Ежедневник — этап 1: экран задач на статичных данных.
// На этапе 2 эти данные переедут в localStorage по схеме из ТЗ (раздел 3).

const DAY_NAMES = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"]; // индекс = Date.getDay()

// Статичные данные (временно). Поля повторяют схему task из ТЗ.
const tasks = [
  { id: "t1", title: "Зарядка",                repeatDays: [1, 2, 3, 4, 5, 6, 0], startTime: "07:30", remindBefore: 5,  goal: "Здоровье" },
  { id: "t2", title: "Немецкий: 20 новых слов", repeatDays: [1, 3, 5],             startTime: "09:00", remindBefore: 10, goal: "Немецкий B1" },
  { id: "t3", title: "Глубокая работа",         repeatDays: [1, 2, 3, 4, 5],       startTime: "10:00", remindBefore: 15, goal: null },
  { id: "t4", title: "Прогулка",                repeatDays: [1, 2, 3, 4, 5, 6, 0], startTime: "13:00", remindBefore: 0,  goal: "Здоровье" },
  { id: "t5", title: "Чтение книги",            repeatDays: [1, 2, 3, 4, 5, 6, 0], startTime: "21:00", remindBefore: 10, goal: null },
  { id: "t6", title: "Дневник: итоги дня",      repeatDays: [1, 2, 3, 4, 5, 6, 0], startTime: "22:30", remindBefore: 5,  goal: null },
];

// Отметки «выполнено» на сегодня (временно, только в памяти).
const done = new Set(["t1"]);

function formatDays(days) {
  if (days.length === 7) return "каждый день";
  if (days.length === 5 && [1, 2, 3, 4, 5].every(d => days.includes(d))) return "по будням";
  // Порядок пн…вс
  return [1, 2, 3, 4, 5, 6, 0].filter(d => days.includes(d)).map(d => DAY_NAMES[d]).join(", ");
}

function formatReminder(min) {
  return min > 0 ? `🔔 за ${min} мин` : "без напоминания";
}

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function render() {
  const list = document.getElementById("task-list");
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();

  // Пока показываем все задачи; фильтр по дню недели — шаг 7 плана.
  const sorted = [...tasks].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  const next = sorted.find(t => !done.has(t.id) && toMinutes(t.startTime) >= nowMin);

  list.innerHTML = "";
  if (sorted.length === 0) {
    list.innerHTML = `<li class="empty">На сегодня задач нет</li>`;
  }

  for (const t of sorted) {
    const li = document.createElement("li");
    li.className = "task";
    if (done.has(t.id)) li.classList.add("is-done");
    if (next && next.id === t.id) li.classList.add("is-next");

    li.innerHTML = `
      <span class="task-time"></span>
      <div class="task-body">
        <p class="task-title"></p>
        <p class="task-meta">
          <span class="days"></span>
          <span class="remind"></span>
        </p>
      </div>
      <button class="check" type="button"></button>`;

    li.querySelector(".task-time").textContent = t.startTime;
    li.querySelector(".task-title").textContent = t.title;
    li.querySelector(".days").textContent = formatDays(t.repeatDays);
    li.querySelector(".remind").textContent = formatReminder(t.remindBefore);
    if (t.goal) {
      const g = document.createElement("span");
      g.className = "task-goal";
      g.textContent = t.goal;
      li.querySelector(".task-meta").append(g);
    }

    const btn = li.querySelector(".check");
    const isDone = done.has(t.id);
    btn.setAttribute("aria-pressed", String(isDone));
    btn.setAttribute("aria-label", `${isDone ? "Снять отметку" : "Отметить выполненной"}: ${t.title}`);
    btn.addEventListener("click", () => {
      // Временно: простое переключение. На этапе 3 будет «Начать → таймер → Завершить».
      done.has(t.id) ? done.delete(t.id) : done.add(t.id);
      render();
    });

    list.append(li);
  }

  document.getElementById("progress").textContent = `${done.size} из ${tasks.length} выполнено`;
}

function renderDate() {
  const s = new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
  document.getElementById("today-date").textContent = s;
}

renderDate();
render();
