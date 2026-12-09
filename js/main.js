import "./anim.js";
import "./admin.js";
import "./dialogs.js";
import "./scheduler.js";
import "./pwa.js";
import { initAccount } from "./account.js";
import { showFact } from "./facts.js";
import { FinishDialog } from "./finish-dialog.js";
import { GoalDialog } from "./goals.js";
import { setupDateStrip } from "./history.js";
import { Page } from "./page.js";
import { PageCal } from "./page-cal.js";
import { checkReminders, closePastDays } from "./reminders.js";
import { Search } from "./search.js";
import { Settings } from "./settings.js";
import { Store } from "./store.js";
import { Sync } from "./sync.js";
import { setupForm } from "./task-form.js";
import { render } from "./tasks.js";
import { TimePicker } from "./timepicker.js";
import { setupViews } from "./views.js";

/* ================= Старт ================= */

// Порядок важен: настройки и разделы — первыми, чтобы ошибка в списке задач
// не оставила приложение без навигации и настроек.
Settings.setup();
setupViews();
setupForm();
TimePicker.setup();
FinishDialog.setup();
GoalDialog.setup();
setupDateStrip();
Page.setup();
PageCal.init();
Search.setup();
Store.ready = Store.load().then(() => {
  closePastDays();
  Page.migrate();
  render();
  checkReminders();
  Page.render();
});

document.getElementById("hint-close").addEventListener("click", () => { document.getElementById("fact").hidden = true; });
showFact();
initAccount();
Sync.init();
document.getElementById("banner-close").addEventListener("click", () => { document.getElementById("banner").hidden = true; });

