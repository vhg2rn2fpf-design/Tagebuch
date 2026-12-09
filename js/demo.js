import { Store } from "./store.js";
import { render } from "./tasks.js";
import { uid } from "./utils.js";

export function addDemoData() {
  const health = { id: uid(), title: "Здоровье", parentId: null, comment: "" };
  const german = { id: uid(), title: "Немецкий B1", parentId: null, comment: "" };
  Store.data.goals.push(health, german);
  const all = [0, 1, 2, 3, 4, 5, 6];
  const demo = [
    ["Зарядка", all, "07:30", 5, 15, health.id],
    ["Немецкий: 20 новых слов", [1, 3, 5], "09:00", 10, 30, german.id],
    ["Глубокая работа", [1, 2, 3, 4, 5], "10:00", 15, 90, null],
    ["Прогулка", all, "13:00", 0, 30, health.id],
    ["Чтение книги", all, "21:00", 10, 30, null],
    ["Дневник: итоги дня", all, "22:30", 5, 10, null],
  ];
  for (const [title, repeatDays, startTime, remindBefore, duration, goalId] of demo) {
    Store.data.tasks.push({ id: uid(), title, repeatDays, once: null, startTime, remindBefore, duration, goalIds: goalId ? [goalId] : [] });
  }
  Store.save();
  render();
}


