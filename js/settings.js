import { renderHistory } from "./history.js";
import { Store } from "./store.js";
import { render } from "./tasks.js";
import { el } from "./utils.js";

/* ================= Настройки ================= */

const LIGHT_SHADES = [
  { id: "light",  name: "Светло-серый", bg: "#f6f5f2", card: "#ffffff" },
  { id: "gray",   name: "Серый",        bg: "#e4e4e8", card: "#f4f4f6" },
  { id: "pastel", name: "Пастельный",   bg: "pastel",  card: "#ffffff" },
  { id: "white",  name: "Белый",        bg: "#ffffff", card: "#ffffff" },
];
const DARK_SHADES = [
  { id: "gray",  name: "Серый",        bg: "#2c2c30", card: "#3a3a3f" },
  { id: "dark",  name: "Тёмно-серый",  bg: "#1c1c1e", card: "#2a2a2d" },
  { id: "black", name: "Чёрный",       bg: "#000000", card: "#141416" },
];
const ACCENTS = [
  ["Синий", "#2f6fed"], ["Фиолетовый", "#7b5cf0"], ["Розовый", "#e0529c"],
  ["Красный", "#e5484d"], ["Оранжевый", "#f07c2b"], ["Жёлтый", "#e8b100"],
  ["Зелёный", "#2e9e5b"], ["Бирюзовый", "#12a5a0"], ["Графит", "#5f6b7a"],
];

export const Settings = {
  KEY: "planner.settings",
  data: null,
  defaults: { mode: "auto", lightShade: "light", darkShade: "dark", accent: "#2f6fed", notifications: false, hintSeen: false, motion: "on", emoji: true },

  load() {
    try { this.data = { ...this.defaults, ...JSON.parse(localStorage.getItem(this.KEY) || "{}") }; }
    catch (e) { this.data = { ...this.defaults }; }
    // Миграция: «Valise» / оттенок «Rude» → режим «Rude» (Авто · Светлый · Тёмный · Rude).
    let mig = false;
    if ("style" in this.data) { if (this.data.style === "valise") this.data.mode = "rude"; delete this.data.style; mig = true; }
    if (this.data.lightShade === "rude" || this.data.darkShade === "rude") {
      this.data.mode = "rude";
      if (this.data.lightShade === "rude") this.data.lightShade = this.defaults.lightShade;
      if (this.data.darkShade === "rude") this.data.darkShade = this.defaults.darkShade;
      mig = true;
    }
    if (mig) this.save();
  },
  save() { localStorage.setItem(this.KEY, JSON.stringify(this.data)); },
  set(patch) { Object.assign(this.data, patch); this.save(); this.apply(); this.renderControls(); },

  isDark() {
    const m = this.data.mode;
    // Rude: белая или чёрная — по системе, как «Авто».
    return m === "dark" || ((m === "auto" || m === "rude") && matchMedia("(prefers-color-scheme: dark)").matches);
  },

  apply() {
    const h = document.documentElement;
    const dark = this.isDark();
    h.dataset.theme = dark ? "dark" : "light";
    h.dataset.shade = dark ? this.data.darkShade : this.data.lightShade;
    // Оттенок «Rude»: строгий стиль, белый фон + чёрный акцент (в тёмном — чёрный фон + белый акцент).
    const rude = this.data.mode === "rude";
    h.dataset.style = rude ? "rude" : "default";
    const accent = rude ? (dark ? "#f5f5f5" : "#0a0a0a") : this.data.accent;
    h.style.setProperty("--accent", accent);
    const m = this.data.motion;
    h.dataset.motion = (m === "off" || (m === "system" && matchMedia("(prefers-reduced-motion: reduce)").matches)) ? "off" : "on";
    h.style.setProperty("--on-accent", isLight(accent) ? (rude ? "#000000" : "#1c1c1e") : "#ffffff");
    // Цвет строки состояния браузера/iPhone = цвет фона.
    requestAnimationFrame(() => {
      document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.body).backgroundColor;
    });
  },

  setup() {
    this.load();
    this.apply();
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => this.apply());

    document.getElementById("emoji-switch").addEventListener("change", e => {
      this.set({ emoji: e.target.checked });
      if (typeof render === "function" && Store.data) { render(); renderHistory(); }
    });
    document.querySelectorAll("#mode-control [data-mode]").forEach(b =>
      b.addEventListener("click", () => this.set({ mode: b.dataset.mode })));
    document.querySelectorAll("#motion-control [data-motion]").forEach(b =>
      b.addEventListener("click", () => this.set({ motion: b.dataset.motion })));


    const swatch = (shade, key, theme) => {
      const b = el("button", "swatch");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.key = key; b.dataset.value = shade.id;
      const preview = el("span", "swatch-preview");
      const pastel = c => `color-mix(in srgb, var(--accent) ${c}, #ffffff)`;
      preview.style.setProperty("--pv-bg", shade.bg === "pastel" ? pastel("12%") : shade.bg);
      preview.style.setProperty("--pv-card", shade.bg === "pastel" ? pastel("4%") : shade.card);
      if (shade.accent) preview.style.setProperty("--accent", shade.accent);
      if (shade.strict) b.classList.add("is-strict");
      preview.append(el("span", "swatch-card"));
      b.append(preview, el("span", "swatch-name", shade.name));
      // Только выбираем оттенок. Режим меняется переключателем «Режим».
      b.addEventListener("click", () => this.set({ [key]: shade.id }));
      return b;
    };
    document.getElementById("light-shades").append(...LIGHT_SHADES.map(s => swatch(s, "lightShade", "light")));
    document.getElementById("dark-shades").append(...DARK_SHADES.map(s => swatch(s, "darkShade", "dark")));

    const accents = document.getElementById("accents");
    for (const [name, color] of ACCENTS) {
      const b = el("button", "accent-dot");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-label", name);
      b.title = name;
      b.dataset.value = color;
      b.style.setProperty("--c", color);
      b.addEventListener("click", () => this.set({ accent: color }));
      accents.append(b);
    }
    // Свой цвет
    const custom = el("label", "accent-dot custom");
    custom.title = "Свой цвет";
    const picker = el("input");
    picker.type = "color";
    picker.setAttribute("aria-label", "Свой цвет");
    picker.addEventListener("input", () => this.set({ accent: picker.value }));
    custom.append(picker);
    accents.append(custom);

    const sw = document.getElementById("notify-switch");
    sw.addEventListener("change", async () => {
      if (!sw.checked) { this.set({ notifications: false }); return; }
      if (!("Notification" in window)) { sw.checked = false; this.renderControls(); return; }
      let perm = Notification.permission;
      if (perm === "default") perm = await Notification.requestPermission();
      this.set({ notifications: perm === "granted" });
    });

    this.renderControls();
  },

  renderControls() {
    const d = this.data;
    const modes = [...document.querySelectorAll("#mode-control [data-mode]")];
    modes.forEach(b => b.setAttribute("aria-checked", String(b.dataset.mode === d.mode)));
    document.querySelector("#mode-control .seg-thumb").style.setProperty("--i", modes.findIndex(b => b.dataset.mode === d.mode));
    const rudeNow = d.mode === "rude";
    document.querySelectorAll(".setting.color-only").forEach(x => { x.hidden = rudeNow; });
    document.getElementById("mode-hint").textContent = rudeNow ? "Контрастная тема: днём белая с чёрным, ночью чёрная с белым — по системе. Фон и акцент задаёт тема." : "";
    const motions = [...document.querySelectorAll("#motion-control [data-motion]")];
    motions.forEach(b => b.setAttribute("aria-checked", String(b.dataset.motion === d.motion)));
    document.querySelector("#motion-control .seg-thumb").style.setProperty("--i", motions.findIndex(b => b.dataset.motion === d.motion));
    const sysReduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById("motion-hint").textContent = sysReduce
      ? "В системе включено «Уменьшить движение»: при варианте «Как в системе» анимаций не будет."
      : "";
    document.querySelectorAll(".swatch").forEach(b =>
      b.setAttribute("aria-checked", String(d[b.dataset.key] === b.dataset.value)));
    let matched = false;
    document.querySelectorAll(".accent-dot[data-value]").forEach(b => {
      const on = b.dataset.value.toLowerCase() === d.accent.toLowerCase();
      matched ||= on;
      b.setAttribute("aria-checked", String(on));
    });
    const custom = document.querySelector(".accent-dot.custom");
    custom.classList.toggle("is-on", !matched);
    custom.style.setProperty("--c", matched ? "transparent" : d.accent);
    custom.querySelector("input").value = d.accent;

    const sw = document.getElementById("notify-switch");
    const hint = document.getElementById("notify-hint");
    const supported = "Notification" in window;
    const perm = supported ? Notification.permission : "unsupported";
    sw.checked = d.notifications && perm === "granted";
    sw.disabled = !supported;
    hint.textContent =
      !supported ? "Этот браузер не поддерживает уведомления. На iPhone они заработают после установки приложения на экран «Домой»."
      : perm === "denied" ? "Уведомления запрещены в браузере. Разрешите их для этого сайта в настройках браузера."
      : sw.checked ? "Придут за N минут до начала, в момент начала и когда выйдет время таймера."
      : "Сейчас напоминания видны только баннером внутри приложения.";
    document.getElementById("emoji-switch").checked = !!d.emoji;
  },
};

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => {
    v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
}

