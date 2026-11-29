"use strict";

// ---------- настройки календаря ----------

const CONFIG = {
  year: 2026,
  month: 11, // декабрь (месяцы в JS считаются с 0)
  days: 24,
};

// Заголовки "## ..." в markdown-файле -> команда в терминале.
// spoiler: текст кнопки, если секция спрятана под спойлер.
const DAY_SECTIONS = {
  "Тикет": { cmd: "cat ticket.txt" },
  "Код": { cmd: "cat legacy.py" },
  "Подсказка": { cmd: "hint --gentle", spoiler: "показать подсказку" },
  "Решение": { cmd: "git diff --solution", spoiler: "показать решение" },
  "Ревью": { cmd: "review --by senior-elf", spoiler: "показать ревью" },
};

const ALERT_SECTIONS = {
  "Инцидент": { cmd: "tail -n 20 /var/log/northpole/incident.log" },
  "Код": { cmd: "cat broken.py" },
  "Подсказка": { cmd: "hint --gentle", spoiler: "показать подсказку" },
  "Фикс": { cmd: "git diff --hotfix", spoiler: "показать фикс" },
  "Постмортем": { cmd: "cat postmortem.md", spoiler: "показать постмортем" },
};

const ALERT_LEVELS = {
  WARN: "lvl-warn",
  CRIT: "lvl-crit",
  SEC: "lvl-sec",
};

const ALERT_KINDS = { bug: "🐛", security: "🔐" };

const params = new URLSearchParams(location.search);
const PREVIEW = params.has("preview"); // ?preview открывает все дни и алерты

// ?date=2026-12-10 показывает сайт так, будто сейчас полночь этого дня.
const DATE_OVERRIDE = (() => {
  const text = params.get("date");
  if (!text || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = parseLocalDate(text);
  return Number.isNaN(date.getTime()) ? null : date;
})();

// ---------- даты ----------

function now() {
  return DATE_OVERRIDE ? new Date(DATE_OVERRIDE) : new Date();
}

// Полночь по локальному времени компьютера.
function unlockDate(day) {
  return new Date(CONFIG.year, CONFIG.month, day);
}

function isOpen(day) {
  return PREVIEW || now() >= unlockDate(day);
}

function isToday(day) {
  const current = now();
  return current.getFullYear() === CONFIG.year
    && current.getMonth() === CONFIG.month
    && current.getDate() === day;
}

function isWeekend(day) {
  const weekday = unlockDate(day).getDay();
  return weekday === 0 || weekday === 6;
}

// "2026-12-03" -> полночь по локальному времени.
// (new Date("2026-12-03") дал бы полночь по UTC.)
function parseLocalDate(text) {
  const [year, month, day] = text.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function timeUntil(date) {
  const ms = Math.max(0, date - now());
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  if (days > 0) return `${days}д ${hours}ч`;
  if (hours > 0) return `${hours}ч ${minutes}м`;
  return `${minutes}м`;
}

// ---------- утилиты ----------

const pad = (n, width = 2) => String(n).padStart(width, "0");

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[ch]);
}

// Протаскиваем ?preview и ?date по всем ссылкам сайта.
function withViewParams(url) {
  const extra = [];
  if (PREVIEW) extra.push("preview");
  if (DATE_OVERRIDE) extra.push(`date=${params.get("date")}`);
  if (extra.length === 0) return url;
  return url + (url.includes("?") ? "&" : "?") + extra.join("&");
}
const dayLink = (day) => withViewParams(`day.html?d=${day}`);
const alertLink = (id) => withViewParams(`alert.html?a=${id}`);
const indexLink = () => withViewParams("index.html");

async function fetchText(path) {
  try {
    const response = await fetch(path, { cache: "no-cache" });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

// ---------- отметки в localStorage ----------

function getSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key)) || []);
  } catch {
    return new Set();
  }
}

function setFlag(key, id, value) {
  const items = getSet(key);
  if (value) items.add(id); else items.delete(id);
  localStorage.setItem(key, JSON.stringify([...items]));
}

const DONE_KEY = "aor-done";
const ALERT_SEEN_KEY = "aor-alerts-seen";
const ALERT_RESOLVED_KEY = "aor-alerts-resolved";

const getDone = () => getSet(DONE_KEY);

// ---------- разбор markdown ----------

// "# Заголовок" -> title, каждый "## Секция" -> { name, body }.
function parseMarkdown(markdown) {
  const titleMatch = markdown.match(/^# (.+)$/m);
  const parts = markdown.split(/^## (.+)$/m);
  const sections = [];
  for (let i = 1; i < parts.length; i += 2) {
    sections.push({ name: parts[i].trim(), body: parts[i + 1] || "" });
  }
  return { title: titleMatch ? titleMatch[1].trim() : "", sections };
}

const fetchDay = (day) => fetchText(`days/${pad(day)}.md`);
const fetchAlertText = (id) => fetchText(`alerts/${pad(id)}.md`);

// ---------- алерты ----------

// Список алертов с датами лежит в alerts/alerts.json.
// Будущие алерты нигде не показываются: в этом и сюрприз.
async function loadAlerts() {
  const text = await fetchText("alerts/alerts.json");
  if (!text) return [];
  try {
    return JSON.parse(text).map((alert) => ({ ...alert, firesAt: parseLocalDate(alert.date) }));
  } catch {
    return [];
  }
}

const isFired = (alert) => PREVIEW || now() >= alert.firesAt;
const alertCode = (id) => `INC-${pad(id, 3)}`;
const alertDateLabel = (alert) => `${pad(alert.firesAt.getDate())}.${pad(alert.firesAt.getMonth() + 1)}`;

function renderAlertItem(alert, seen, resolved) {
  const item = document.createElement("a");
  const isNew = !seen.has(alert.id) && !resolved.has(alert.id);
  item.className = `alert ${ALERT_LEVELS[alert.level] || ""}`;
  if (isNew) item.classList.add("new");
  if (resolved.has(alert.id)) item.classList.add("is-resolved");
  item.href = alertLink(alert.id);

  let mark = "";
  if (resolved.has(alert.id)) mark = '<span class="resolved">✓ resolved</span>';
  else if (isNew) mark = '<span class="badge">new</span>';

  item.innerHTML = `
    <div class="alert-head">
      <span class="lvl">[${escapeHtml(alert.level)}]</span>
      <span>${alertDateLabel(alert)}</span>
      <span>${alertCode(alert.id)}</span>
      ${mark}
    </div>
    <div class="alert-title">${ALERT_KINDS[alert.kind] || ""} <span data-alert-title="${alert.id}">…</span></div>`;
  return item;
}

function renderAlertsPanel(alerts) {
  const list = document.getElementById("alerts-list");
  const newCounter = document.getElementById("alerts-new");
  const fired = alerts.filter(isFired).sort((a, b) => b.firesAt - a.firesAt || b.id - a.id);
  const seen = getSet(ALERT_SEEN_KEY);
  const resolved = getSet(ALERT_RESOLVED_KEY);

  list.innerHTML = "";
  if (fired.length === 0) {
    list.innerHTML = `
      <div class="alerts-empty">
        <div class="prompt"><span class="ps1">$</span> tail -f alerts.log</div>
        всё спокойно… пока что<span class="cursor">_</span>
      </div>`;
  }
  fired.forEach((alert) => list.appendChild(renderAlertItem(alert, seen, resolved)));

  const newCount = fired.filter((a) => !seen.has(a.id) && !resolved.has(a.id)).length;
  newCounter.textContent = newCount > 0 ? `🔴 ${newCount} new` : "";

  fired.forEach((alert) => {
    fetchAlertText(alert.id).then((markdown) => {
      const el = list.querySelector(`[data-alert-title="${alert.id}"]`);
      if (el) el.textContent = markdown ? parseMarkdown(markdown).title : "инцидент расследуется…";
    });
  });
}

// ---------- главная ----------

function renderStatus() {
  const status = document.getElementById("status");
  const current = now();
  const start = unlockDate(1);
  const end = unlockDate(CONFIG.days + 1);
  const doneCount = getDone().size;
  let text;
  if (PREVIEW) text = "<b>режим preview</b>: открыто всё, включая будущие алерты";
  else if (current < start) text = `до старта: <b>${timeUntil(start)}</b>`;
  else if (current < end) text = `сегодня день <b>${current.getDate()}</b> из ${CONFIG.days}`;
  else text = "календарь завершён 🎄 все тикеты открыты";
  if (DATE_OVERRIDE) {
    const label = `${pad(current.getDate())}.${pad(current.getMonth() + 1)}.${current.getFullYear()}`;
    text = `<b>⏱ просмотр на дату ${label}</b> · ${text}`;
  }
  status.innerHTML = `${text} · сделано: <b>${doneCount}</b>/${CONFIG.days}`;
}

function renderCell(day, done) {
  const open = isOpen(day);
  const cell = document.createElement(open ? "a" : "div");
  cell.className = "cell " + (open ? "open" : "locked");
  if (isToday(day)) cell.classList.add("today");
  if (done.has(day)) cell.classList.add("done");
  if (open) cell.href = dayLink(day);

  const bar = `
    <div class="cell-bar">
      <span class="dots"><i></i><i></i><i></i></span>
      <span>day_${pad(day)}.py</span>
      ${isWeekend(day) ? '<span class="weekend" title="выходной">🍪</span>' : ""}
    </div>`;

  let body;
  if (!open) {
    body = `
      <div class="num">${pad(day)}</div>
      <div class="locked-msg">🔒 Permission denied</div>
      <div class="eta" data-eta="${day}">unlock in ${timeUntil(unlockDate(day))}</div>`;
  } else {
    let footer = "";
    if (done.has(day)) footer = '<div class="done-mark">✓ done</div>';
    else if (isToday(day)) footer = '<div class="today-label">&gt; сегодня<span class="cursor">_</span></div>';
    body = `
      <div class="num">${pad(day)}</div>
      <div class="title" data-title="${day}">…</div>
      ${footer}`;
  }

  cell.innerHTML = bar + `<div class="cell-body">${body}</div>`;
  return cell;
}

function countOpenDays() {
  let count = 0;
  for (let day = 1; day <= CONFIG.days; day++) if (isOpen(day)) count++;
  return count;
}

async function renderIndex() {
  const grid = document.getElementById("grid");
  const done = getDone();
  renderStatus();

  for (let day = 1; day <= CONFIG.days; day++) {
    grid.appendChild(renderCell(day, done));
  }

  // Подтягиваем заголовки открытых дней.
  for (let day = 1; day <= CONFIG.days; day++) {
    if (!isOpen(day)) continue;
    fetchDay(day).then((markdown) => {
      const el = grid.querySelector(`[data-title="${day}"]`);
      if (el) el.textContent = markdown ? parseMarkdown(markdown).title : "эльфы ещё пишут…";
    });
  }

  const alerts = await loadAlerts();
  renderAlertsPanel(alerts);

  // Обновляем таймеры; если открылся день или сработал алерт, перерисовываем страницу.
  const openDaysAtLoad = countOpenDays();
  const firedAtLoad = alerts.filter(isFired).length;
  setInterval(() => {
    if (countOpenDays() !== openDaysAtLoad || alerts.filter(isFired).length !== firedAtLoad) {
      location.reload();
      return;
    }
    renderStatus();
    grid.querySelectorAll("[data-eta]").forEach((el) => {
      el.textContent = `unlock in ${timeUntil(unlockDate(Number(el.dataset.eta)))}`;
    });
  }, 30000);
}

// ---------- общие части страниц дня и алерта ----------

function renderSection(section, sectionMap) {
  const meta = sectionMap[section.name] || { cmd: section.name };
  const html = marked.parse(section.body);
  const block = document.createElement("section");
  block.className = "block";
  const prompt = `<div class="prompt"><span class="ps1">elf@northpole:~$</span> ${escapeHtml(meta.cmd)}</div>`;
  block.innerHTML = meta.spoiler
    ? `${prompt}<details><summary>${escapeHtml(meta.spoiler)}</summary><div class="md">${html}</div></details>`
    : `${prompt}<div class="md">${html}</div>`;
  return block;
}

function renderToggleButton(key, id, labels) {
  const button = document.createElement("button");
  button.className = "done-btn";
  const update = () => {
    const isSet = getSet(key).has(id);
    button.classList.toggle("is-done", isSet);
    button.textContent = isSet ? labels.on : labels.off;
  };
  button.addEventListener("click", () => {
    setFlag(key, id, !getSet(key).has(id));
    update();
  });
  update();
  return button;
}

function highlightCode(root) {
  if (window.hljs) root.querySelectorAll("pre code").forEach((el) => hljs.highlightElement(el));
}

// ---------- страница дня ----------

function renderDayNav(day) {
  const nav = document.getElementById("nav");
  const links = [`<a href="${indexLink()}">← cd ..</a>`];
  if (day > 1) links.push(`<a href="${dayLink(day - 1)}">‹ day_${pad(day - 1)}</a>`);
  if (day < CONFIG.days) {
    links.push(isOpen(day + 1)
      ? `<a href="${dayLink(day + 1)}">day_${pad(day + 1)} ›</a>`
      : `<span class="disabled">day_${pad(day + 1)} 🔒</span>`);
  }
  nav.innerHTML = links.join("");
}

async function renderDay() {
  const root = document.getElementById("day");
  const day = Number.parseInt(params.get("d"), 10);

  if (!(day >= 1 && day <= CONFIG.days)) {
    root.innerHTML = `<p class="error">bash: day: такого дня нет. <a href="${indexLink()}">cd ..</a></p>`;
    return;
  }

  renderDayNav(day);
  document.title = `day_${pad(day)} · Advent of Refactoring`;

  if (!isOpen(day)) {
    root.innerHTML = `
      <h1><span class="dim">day_${pad(day)}.py</span>🔒 Permission denied</h1>
      <p>Этот тикет откроется через <b>${timeUntil(unlockDate(day))}</b>. Эльфы ещё не дописали легаси.</p>`;
    return;
  }

  const markdown = await fetchDay(day);
  if (!markdown) {
    root.innerHTML = `
      <h1><span class="dim">day_${pad(day)}.py</span>No such file or directory</h1>
      <p>Эльфы ещё пишут этот день. Загляни попозже.</p>`;
    return;
  }

  const { title, sections } = parseMarkdown(markdown);
  document.title = `day_${pad(day)}: ${title} · Advent of Refactoring`;
  root.innerHTML = `<h1><span class="dim">day_${pad(day)}.py</span>${escapeHtml(title)}</h1>`;
  sections.forEach((section) => root.appendChild(renderSection(section, DAY_SECTIONS)));
  root.appendChild(renderToggleButton(DONE_KEY, day, {
    on: "[x] сделано",
    off: "[ ] отметить как сделанное",
  }));
  highlightCode(root);
}

// ---------- страница алерта ----------

async function renderAlert() {
  const root = document.getElementById("alert");
  document.getElementById("nav").innerHTML = `<a href="${indexLink()}">← cd ..</a>`;

  const id = Number.parseInt(params.get("a"), 10);
  const alert = (await loadAlerts()).find((a) => a.id === id);

  // Несуществующий и ещё не сработавший алерт выглядят одинаково, чтобы не спойлерить.
  if (!alert || !isFired(alert)) {
    root.innerHTML = `
      <h1><span class="dim">incident</span>No such incident</h1>
      <p>Всё спокойно. Пока что.</p>`;
    return;
  }

  const markdown = await fetchAlertText(id);
  if (!markdown) {
    root.innerHTML = `
      <h1><span class="dim">${alertCode(id)}</span>Инцидент расследуется…</h1>
      <p>Эльфы ещё пишут отчёт. Загляни попозже.</p>`;
    return;
  }

  setFlag(ALERT_SEEN_KEY, id, true);

  const { title, sections } = parseMarkdown(markdown);
  const level = escapeHtml(alert.level);
  document.title = `${alertCode(id)}: ${title} · Advent of Refactoring`;
  root.innerHTML = `
    <h1>
      <span class="dim"><span class="lvl ${ALERT_LEVELS[alert.level] || ""}">[${level}]</span> ${alertCode(id)} · ${alertDateLabel(alert)}</span>
      ${ALERT_KINDS[alert.kind] || ""} ${escapeHtml(title)}
    </h1>`;
  sections.forEach((section) => root.appendChild(renderSection(section, ALERT_SECTIONS)));
  root.appendChild(renderToggleButton(ALERT_RESOLVED_KEY, id, {
    on: "[x] resolved",
    off: "[ ] отметить как resolved",
  }));
  highlightCode(root);
}

// ---------- запуск ----------

const PAGES = { index: renderIndex, day: renderDay, alert: renderAlert };
PAGES[document.body.dataset.page]?.();

// При возврате кнопкой «Назад» браузер может показать страницу из кэша (bfcache)
// со старыми отметками «сделано» и «resolved». В этом случае перерисовываем её.
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
