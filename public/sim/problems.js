// Live counters over each half: how often each problem has happened so far.
import { KEYS } from "./engine.js";

const PROBLEM = { parts: "Came back for a part", combine: "Separate trip nearby", billing: "Part not billed", winter: "Planned work in summer" };
const whole = new Intl.NumberFormat("en-GB");

export function createProblems(hosts, base, overlays, engine) {
  const { id, day, start } = base.visits;
  const index = new Map(id.map((visitId, i) => [visitId, i]));
  // Same clock as the trucks: Lyon has no start time and is counted at midday.
  const times = {};
  for (const key of KEYS) {
    if (!overlays[key]) continue;
    times[key] = overlays[key].events
      .map((e) => index.get(e.visit_id)).filter((i) => i !== undefined)
      .map((i) => day[i] + (start[i] == null ? 0.5 : start[i] / 1440)).sort((a, b) => a - b);
  }
  const keys = Object.keys(times);
  const cells = hosts.map((host) => Object.fromEntries(keys.map((key) => {
    const item = document.createElement("li");
    const value = document.createElement("b");
    item.append(value, ` ${PROBLEM[key]}`);
    host.append(item);
    return [key, { item, value, shown: null }];
  })));

  return function render(t) {
    for (const key of keys) {
      let lo = 0, hi = times[key].length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (times[key][m] <= t) lo = m + 1; else hi = m; }
      const solved = engine.active.has(key);
      cells.forEach((side, k) => {
        const cell = side[key], n = k && solved ? 0 : lo;
        if (cell.shown !== n) cell.value.textContent = whole.format(cell.shown = n);
        cell.item.classList.toggle("is-solved", Boolean(k && solved));
      });
    }
  };
}
