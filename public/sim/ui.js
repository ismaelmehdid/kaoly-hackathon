// Simulation panel: tick boxes, before/after table, two-year result, clock controls. Interface: pipeline/sim_context.md.
//
// onSolutions() is called after each tick, once the engine is updated.
//
// Extra classes used here, styled in sim.css:
//   #solutions: sim-solution (label), sim-solution-off (file missing), sim-solution-name, sim-solution-figure
//   #metrics:   sim-diff (difference cell), sim-diff-value
//   #result:    sim-result (one figure), sim-result-value, sim-result-label, sim-result-empty
//   #months:    sim-months (added to #months: flex row), sim-month (flex-grow = days in the month),
//               sim-month-future (not played yet), sim-bar + sim-bar-before (problems) | sim-bar-after (problems solved), side by side (height set in %)
//   #notes:     sim-note
import { KEYS } from "./engine.js";

const FALLBACK_LABEL = { parts: "Load right part", combine: "Combine nearby visits", billing: "Bill every part", winter: "Plan work in winter" };
const STRENGTH = ["simulated", "measured", "proven"]; // weakest first
const SPEEDS = [0.2, 1, 4, 8, 16];
const DEFAULT_SPEED = 8;

const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const signed = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0, signDisplay: "negative" });
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const count = (value) => signed.format(value);
const hours = (minutes) => `${signed.format(minutes / 60)} h`;
const euros = (value) => `${value <= -0.5 ? "-" : ""}€${whole.format(Math.abs(value))}`;

const ROWS = [
  { field: "trips", label: "Trips", format: count },
  { field: "returns", label: "Return trips", format: count },
  { field: "minutes", label: "Hours recorded", format: hours },
  { field: "eur", label: "Billed on visits", format: euros },
  { field: "peakMinutes", label: "July-August planned hours", format: hours },
];

const RESULTS = [
  { field: "trips", label: "trips avoided", format: (value) => whole.format(-value) },
  { field: "minutes", label: "recorded hours they took", format: (value) => `${whole.format(-value / 60)} h` },
  { field: "eur", label: "of fitted parts never billed", format: euros },
  { field: "peakMinutes", only: "winter", label: "of planned work done in July-August", format: (value) => `${whole.format(-value / 60)} h` },
];

export function createClock(days) {
  const listeners = [];
  const changed = () => listeners.forEach((fn) => fn(clock));
  const clock = {
    t: 0,
    speed: DEFAULT_SPEED,
    playing: false,
    play() { if (clock.t >= days) clock.t = 0; clock.playing = true; changed(); },
    pause() { clock.playing = false; changed(); },
    seek(t) { clock.t = Math.min(days, Math.max(0, t)); changed(); },
    setSpeed(v) { clock.speed = v; changed(); },
    tick(dtSeconds) {
      if (!clock.playing) return;
      clock.t = Math.min(days, clock.t + dtSeconds * clock.speed);
      if (clock.t >= days) clock.pause();
    },
    onChange(fn) { listeners.push(fn); },
  };
  return clock;
}

export function createUI(root, engine, overlays, clock, onSolutions = () => {}) {
  const at = (id) => root.getElementById(id);
  const element = (tag, className, text) => {
    const node = root.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  // Writes only what changed: render() runs every frame.
  const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const putClaim = (node, claim) => {
    put(node, claim ?? "");
    node.hidden = !claim;
    const className = claim ? `claim ${claim}` : "claim";
    if (node.className !== className) node.className = className;
  };

  const days = engine.days;
  const startMs = Date.parse(`${engine.monthly(0)[0].month}-01`);
  const available = KEYS.filter((key) => overlays[key]);

  // What each solution changes on its own, to know which claims stand behind a figure.
  const solo = {};
  for (const key of available) {
    engine.setActive([key]);
    solo[key] = difference(engine.totals(0), engine.totals(1));
  }
  engine.setActive(available);

  const claimFor = (field) => {
    const claims = [...engine.active].filter((key) => Math.abs(solo[key][field]) > 0.005).map((key) => overlays[key].claim);
    return STRENGTH.find((claim) => claims.includes(claim));
  };

  // Tick boxes
  const boxes = {};
  at("solutions").replaceChildren(...KEYS.map((key) => {
    const overlay = overlays[key];
    const label = element("label", overlay ? "sim-solution" : "sim-solution sim-solution-off");
    const box = element("input");
    box.type = "checkbox";
    box.checked = box.defaultChecked = Boolean(overlay);
    box.disabled = !overlay;
    boxes[key] = box;
    label.append(box, element("span", "sim-solution-name", overlay?.label ?? FALLBACK_LABEL[key]));
    if (overlay) {
      label.title = overlay.claim_note ?? "";
      label.append(element("span", "sim-solution-figure", ownFigure(overlay)), element("span", `claim ${overlay.claim}`, overlay.claim));
    } else {
      label.append(element("span", "sim-solution-figure", "not available"));
    }
    return label;
  }));
  at("solutions").addEventListener("change", () => {
    engine.setActive(available.filter((key) => boxes[key].checked));
    showSolutions();
    render(clock.t);
    onSolutions();
  });

  // Before / after table. #metrics may be a <table> or any container.
  const metrics = at("metrics");
  const table = metrics.tagName === "TABLE" ? metrics : element("table");
  const head = element("tr");
  head.append(...["", "Before", "After", "Difference"].map((text, k) => {
    const cell = element("th", k ? "num" : "", text);
    cell.scope = "col";
    return cell;
  }));
  const cells = ROWS.map(({ label }) => {
    const row = element("tr");
    const name = element("th", "", label);
    name.scope = "row";
    const before = element("td", "num");
    const after = element("td", "num");
    const diff = element("td", "num sim-diff");
    const value = element("span", "sim-diff-value");
    const claim = element("span", "claim");
    diff.append(claim, " ", value);
    row.append(name, before, after, diff);
    return { row, before, after, value, claim };
  });
  const thead = element("thead");
  thead.append(head);
  const tbody = element("tbody");
  tbody.append(...cells.map(({ row }) => row));
  table.replaceChildren(thead, tbody);
  if (table !== metrics) metrics.replaceChildren(table);

  // Monthly bars
  const months = engine.monthly(0).map(({ month, waste }, k, all) => {
    const start = (Date.parse(`${month}-01`) - startMs) / 86400000;
    const end = k + 1 < all.length ? (Date.parse(`${all[k + 1].month}-01`) - startMs) / 86400000 : days;
    const column = element("div", "sim-month");
    column.style.flexGrow = end - start;
    const before = element("div", "sim-bar sim-bar-before");
    const after = element("div", "sim-bar sim-bar-after");
    column.append(before, after);
    return { column, before, after, start, month, waste, future: null };
  });
  const highest = Math.max(1, ...months.map(({ waste }) => waste));
  at("months").classList.add("sim-months");
  at("months").replaceChildren(...months.map(({ column }) => column));

  // Clock controls
  const play = at("play");
  const scrub = at("scrub");
  let shownT = null;
  const speed = at("speed");
  scrub.min = 0;
  scrub.max = days;
  scrub.step = 0.05;
  speed.replaceChildren(...SPEEDS.map((value) => {
    const option = element("option", "", String(value));
    option.value = value;
    return option;
  }));
  const toggle = () => (clock.playing ? clock.pause() : clock.play());
  play.addEventListener("click", toggle);
  scrub.addEventListener("input", () => clock.seek(Number(scrub.value)));
  speed.addEventListener("change", () => clock.setSpeed(Number(speed.value)));
  root.addEventListener("keydown", (event) => {
    if (event.code !== "Space" || event.repeat) return;
    if (event.target.closest?.("button, a, select, textarea, input:not([type=range])")) return; // space already acts there
    event.preventDefault();
    toggle();
  });
  const showClock = () => {
    put(play, clock.playing ? "Pause" : "Play");
    speed.value = clock.speed;
  };
  clock.onChange(showClock);

  // Notes
  const unmatched = Object.entries(engine.report()).filter(([, { unmatched }]) => unmatched.length);
  const notes = [element("span", "sim-note", "Lyon: no start or driving time recorded, shown by day")];
  if (unmatched.length) {
    const total = unmatched.reduce((sum, [, { unmatched }]) => sum + unmatched.length, 0);
    const note = element("span", "sim-note", `${whole.format(total)} events not matched`);
    note.title = unmatched.map(([key, { unmatched: ids }]) => `${key}: ${ids.length} (${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ", …" : ""})`).join("\n");
    notes.unshift(note);
  }
  at("notes").replaceChildren(...notes);

  // Everything that depends on the ticks only, not on the clock.
  function showSolutions() {
    const change = difference(engine.totals(0), engine.totals(1));
    const figures = RESULTS.filter(({ field, only }) => claimFor(field) && (!only || engine.active.has(only))).map(({ field, only, label, format }) => {
      const figure = element("div", "sim-result");
      // A figure that belongs to one solution keeps that solution's own total and claim.
      const claim = only ? overlays[only].claim : claimFor(field);
      const value = only ? solo[only][field] : change[field];
      figure.append(element("span", "sim-result-value", format(value)), element("span", "sim-result-label", label), element("span", `claim ${claim}`, claim));
      return figure;
    });
    at("result").replaceChildren(...(figures.length ? figures : [element("div", "sim-result-empty", "Nothing ticked")]));
    ROWS.forEach(({ field }, k) => putClaim(cells[k].claim, claimFor(field)));
    engine.monthly(1).forEach(({ waste }, k) => {
      const { column, before, after, month, waste: wasteBefore } = months[k];
      before.style.height = `${(100 * wasteBefore) / highest}%`;
      after.style.height = `${(100 * (wasteBefore - waste)) / highest}%`;
      column.title = `${month}: ${wasteBefore} problems, ${wasteBefore - waste} solved`;
    });
  }

  function render(t) {
    const before = engine.metricsAt(0, t);
    const after = engine.metricsAt(1, t);
    ROWS.forEach(({ field, format }, k) => {
      const change = after[field] - before[field];
      const text = format(change);
      put(cells[k].before, format(before[field]));
      put(cells[k].after, format(after[field]));
      put(cells[k].value, change >= 0.5 ? `+${text}` : text);
    });
    for (const month of months) {
      const future = month.start > t;
      if (future !== month.future) month.column.classList.toggle("sim-month-future", month.future = future);
    }
    put(at("date"), dateFormat.format(startMs + Math.min(Math.floor(t), days - 1) * 86400000));
    if (t !== shownT) scrub.value = shownT = t;
  }

  showSolutions();
  showClock();
  render(clock.t);
  return { render };
}

function difference(before, after) {
  return Object.fromEntries(Object.keys(before).map((field) => [field, after[field] - before[field]]));
}

// One short figure per solution, from the totals its own script published.
function ownFigure({ totals, events }) {
  const effect = events[0]?.effect;
  if (effect === "bill_part") return euros(totals.eur);
  if (effect === "move_trip") return `${hours(totals.minutes)} to move`;
  return `${count(-totals.events)} trips`;
}
