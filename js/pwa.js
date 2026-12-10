if ("serviceWorker" in navigator && location.protocol !== "file:") {
  addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(reg => {
      // Проверять новую версию при каждом возвращении в приложение.
      document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(e => console.warn("SW", e));
    // Новая версия взяла управление — перезагрузить страницу один раз.
    // Только если до этого уже была старая версия и не открыта форма (чтобы не потерять ввод).
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloaded || !hadController || document.querySelector("dialog[open]")) return;
      reloaded = true; location.reload();
    });
  });
}

// Просим браузер не выгружать данные приложения при нехватке места (иначе задачи могут пропасть).
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
