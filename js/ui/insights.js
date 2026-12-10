// Insights: your reading, honestly measured on this device — a daily goal, streaks, a year at a
// glance, your own pace, and when you'll finish what you're reading if you keep this up.
import { store } from "../data/store.js";
import { h, icon, fmt } from "./dom.js";
import { coverEl } from "./home.js";
import { goalDialog } from "./palette.js";

export function goalRing(minutes, goal, size = 120) {
  const r = size / 2 - 9, c = 2 * Math.PI * r, p = goal ? Math.min(1, minutes / goal) : 0;
  return h("div.goal-ring", { style: { width: `${size}px`, height: `${size}px` }, html: `<svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" style="stroke: rgba(var(--hi), .09)" stroke-width="9"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="url(#gr${size})" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}" transform="rotate(-90 ${size / 2} ${size / 2})" style="transition:stroke-dashoffset 1s cubic-bezier(.2,.8,.2,1)"/>
    <defs><linearGradient id="gr${size}" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#f4dc9a"/><stop offset="1" stop-color="#b8863f"/></linearGradient></defs></svg>
    <div class="goal-mid"><b>${minutes}</b><span>${goal ? `of ${goal} min` : "min today"}</span></div>` });
}

function heatmap() {
  const days = store.history(53 * 7 - (6 - new Date().getDay()));
  const lead = days[0].day.getDay();
  const cells = [...Array(lead).fill(null), ...days];
  const lvl = (m) => (m <= 0 ? 0 : m < 10 ? 1 : m < 25 ? 2 : m < 50 ? 3 : 4);
  const grid = h("div.heat", { role: "img", "aria-label": "Reading minutes per day over the past year" });
  const months = h("div.heat-months");
  let lastMonth = -1;
  for (let w = 0; w < Math.ceil(cells.length / 7); w++) {
    const col = h("div.heat-col");
    for (let d = 0; d < 7; d++) {
      const c = cells[w * 7 + d];
      col.append(c ? h("i", { class: `l${lvl(c.minutes)}`, title: `${c.day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${c.minutes ? fmt.minutes(c.minutes) : "no reading"}` }) : h("i.blank"));
    }
    const first = cells[w * 7]?.day || cells[w * 7 + 6]?.day;
    const m = first?.getMonth();
    months.append(h("span", m !== lastMonth && first && first.getDate() <= 7 ? first.toLocaleDateString(undefined, { month: "short" }) : ""));
    if (first && first.getDate() <= 7) lastMonth = m;
    grid.append(col);
  }
  return h("div.heat-wrap", months, grid, h("div.heat-legend", h("span.faint", "Less"), [0, 1, 2, 3, 4].map((l) => h("i", { class: `l${l}` })), h("span.faint", "More")));
}

export function renderInsights(page) {
  page.classList.add("insights");
  const s = store.settings, today = store.todayMinutes(), goal = s.dailyGoal;
  const year = store.history(365), yearMin = year.reduce((a, d) => a + d.minutes, 0), daysRead = year.filter((d) => d.minutes >= 1).length;
  const week = store.week().reduce((a, d) => a + d.minutes, 0);
  const goalDays = goal ? store.history(30).filter((d) => d.minutes >= goal).length : 0;
  const pace = store.pace();
  const lib = store.visibleLibrary();
  const finished = lib.filter((e) => e.finished).length;
  const sessions = store.stats.sessions || [];
  const focusMin = sessions.reduce((a, x) => a + (x.minutes || 0), 0);
  const yearWords = Math.round(Object.entries(store.stats.charsRead || {}).filter(([k]) => k >= year[0].key).reduce((a, [, c]) => a + c, 0) / 5.7);
  const short = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}`);

  page.append(h("div.page-head", h("div", h("h1.h1", "Insights"), h("p.muted", { style: { margin: "6px 0 0" } }, "Measured on this device, while a book is open and you're actually reading.")),
    h("button.btn.ghost.small", { html: `${icon("star", 16)} ${goal ? `Goal: ${goal} min a day` : "Set a daily goal"}`, onclick: () => goalDialog().then(() => { page.replaceChildren(); renderInsights(page); }) })));

  page.append(h("section.ins-top",
    h("div.glass.ins-goal", goalRing(today, goal, 132), h("div", h("p.h3", goal ? (today >= goal ? "Goal met today" : `${goal - today} min to go`) : "Today"),
      h("p.muted.small", goal ? `You've met your goal on ${goalDays} of the last 30 days.` : "Set a daily goal and this ring fills as you read."),
      h("button.btn.primary.small", { style: { marginTop: "10px" }, html: `${icon("play", 15)} Read now`, onclick: () => { const c = lib.filter((e) => e.lastOpened && !e.finished).sort((a, b) => b.lastOpened - a.lastOpened)[0]; location.hash = c ? `#/read/${encodeURIComponent(c.id)}` : "#/library"; } }))),
    h("div.ins-stats",
      stat(store.streak(), "day streak", `Best: ${store.bestStreak()} days`),
      stat(short(week), "read this week", `${short(yearMin)} this year`),
      stat(pace ? `${pace}` : "—", "words a minute", pace ? "Your pace, from the last 30 days" : "Read a little more to learn your pace"),
      stat(finished, finished === 1 ? "book finished" : "books finished", `${daysRead} days with reading this year`),
      stat(sessions.length, sessions.length === 1 ? "focus session" : "focus sessions", `${short(focusMin)} of focused reading`),
      stat(yearWords >= 10000 ? `${Math.round(yearWords / 1000)}k` : yearWords, "words read", "this year, on this device"))));

  page.append(h("section.glass.card-pad", h("div.sec-head", h("h2.h2", "The year in reading"), h("span.muted.small", `${daysRead} days · ${fmt.minutes(yearMin)}`)), heatmap()));

  const reading = lib.filter((e) => e.progress > 0 && !e.finished && !e.drawer).sort((a, b) => (b.lastOpened || 0) - (a.lastOpened || 0)).slice(0, 8);
  if (reading.length) {
    const perDay = Math.max(10, Math.round(week / 7) || goal || 20);
    page.append(h("section.glass.card-pad", h("div.sec-head", h("h2.h2", "When you'll finish"), h("span.muted.small", `at ${perDay} min a day${pace ? `, ${pace} wpm` : ""}`)),
      h("div.finish-list", reading.map((e) => {
        const left = store.minutesFor((1 - e.progress) * (e.length || 0)), days = Math.ceil(left / perDay);
        const when = new Date(Date.now() + days * 864e5);
        return h("button.finish-row", { onclick: () => { location.hash = `#/read/${encodeURIComponent(e.id)}`; } }, coverEl(e, { badge: false }),
          h("div.grow", h("b", e.title), h("div.progress", h("i", { style: { width: fmt.pct(e.progress) } })), h("small.muted", `${fmt.pct(e.progress)} · ${fmt.minutes(left)} left`)),
          h("div.finish-when", h("b", days <= 1 ? "Today" : days < 7 ? when.toLocaleDateString(undefined, { weekday: "long" }) : when.toLocaleDateString(undefined, { month: "short", day: "numeric" })), h("small.faint", days <= 1 ? "one sitting" : `${days} days`)));
      }))));
  }
  return () => {};
}
const stat = (big, label, sub) => h("div.glass.ins-stat", h("b", String(big)), h("span", label), h("small.faint", sub));
