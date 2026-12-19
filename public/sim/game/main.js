// One job as a split-screen game: menu, controls and live figures. 3D in world.js, timing in story.js.
import { createWorld } from "./world.js";
import { compile, stateAt } from "./story.js";

const $ = (id) => document.getElementById(id);
const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const put = (node, text) => { if (node.textContent !== text) node.textContent = text; };
const whole = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const euros = new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" });
const minutes = (x) => `${whole.format(x)} min`;

async function json(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

const STATS = [
  { label: "Trips", show: () => true, value: (s) => whole.format(s.trips) },
  { label: "Driving", show: (c) => c.agency === "paris", value: (s) => minutes(s.drive) },
  { label: "On site", show: () => true, value: (s) => minutes(s.work) },
  { label: "Billed", show: (c) => c.key === "billing", value: (s) => euros.format(s.eur) },
  { label: "In summer peak", show: (c) => c.key === "winter", value: (s) => minutes(s.peak) },
];

function caption(state, waiting) {
  const { step, p } = state;
  switch (step.do) {
    case "load": return `Loading ${step.ref}`;
    case "drive": return step.to === "depot" ? "Back to the depot" : step.min == null ? "Driving (time not recorded)" : `Driving ${whole.format(step.min * p)} of ${step.min} min`;
    case "work": return `${step.text}: ${whole.format(step.min * p)} of ${step.min} min`;
    case "wait": { const days = `${step.days} day${step.days === 1 ? "" : "s"}`; return waiting ? `The customer waits ${days}` : `${days} later`; }
    case "invoice": return "Invoice";
    default: return step.text;
  }
}

// What the solution changes on this job, from the recorded figures only.
function verdict(key, before, after) {
  const last = (film) => film.parts.at(-1).to;
  const b = last(before), a = last(after), out = [];
  if (b.trips > a.trips) out.push([`-${b.trips - a.trips}`, "trip"]);
  const saved = b.drive + b.work - a.drive - a.work;
  if (saved > 0) out.push([`-${whole.format(saved)}`, "recorded minutes"]);
  if (a.eur > b.eur) out.push([`+${euros.format(a.eur - b.eur)}`, "billed"]);
  if (key === "winter" && b.peak > a.peak) out.push([whole.format(b.peak - a.peak), "minutes out of July-August"]);
  return out;
}

async function main() {
  const { cases } = await json("/data/sim/cases.json");
  const overlays = Object.fromEntries(await Promise.all(cases.map(async ({ key }) => [key, await json(`/data/sim/${key}.json`).catch(() => null)])));
  const world = createWorld($("town"));
  const stage = document.querySelector(".game");
  const labelOf = (key) => overlays[key]?.label ?? key;

  let job = cases[0], films = null, t = 0, length = 0, playing = false, rate = 1, solvedBy = false;
  // The After film stops at an "ask" step until the Telegram question is answered; Before keeps playing.
  let gate = null, answered = false, lag = 0;
  const ask = make("section", "game-ask"), askWho = make("strong"), askText = make("p"), askNote = make("p", "muted");
  const yes = make("button", "", "Oui"), later = make("button", "secondary", "Pas terminé");
  const askButtons = make("div", "game-actions");
  askButtons.append(yes, later);
  ask.append(make("span", "", "Telegram"), askWho, askText, askButtons, askNote);
  ask.setAttribute("aria-live", "polite");
  ask.hidden = true;
  stage.append(ask);
  yes.addEventListener("click", () => { answered = true; ask.hidden = true; $("play").focus({ preventScroll: true }); });
  later.addEventListener("click", () => { askNote.textContent = "Still open. Nothing is invoiced until the technician answers."; });

  // ---------- menu ----------
  cases.forEach((c, i) => {
    const card = make("label", "game-card"), radio = make("input");
    Object.assign(radio, { type: "radio", name: "problem", value: c.key, checked: !i });
    const overlay = overlays[c.key];
    card.append(radio, make("strong", "", c.title), make("span", "", `${c.customer.name}, ${c.customer.place}`));
    if (overlay) card.append(make("em", "", `${whole.format(overlay.totals.events)} times in two years`));
    $("problems").append(card);

    const chip = make("label", "game-chip"), box = make("input");
    Object.assign(box, { type: "checkbox", name: "fix", value: c.key, checked: !i });
    chip.append(box, labelOf(c.key));
    $("fixes").append(chip);
  });
  const problems = [...document.querySelectorAll('[name="problem"]')], fixes = [...document.querySelectorAll('[name="fix"]')];
  const choose = (key) => {
    problems.forEach((r) => { r.checked = r.value === key; });
    fixes.forEach((b) => { b.checked = b.value === key; }); // the solution made for this problem; the viewer can change it
  };
  $("problems").addEventListener("change", (e) => choose(e.target.value));

  // ---------- one half of the screen ----------
  const halves = [...document.querySelectorAll(".game-half")].map((root) => {
    const head = make("header"), name = make("strong"), clock = make("span");
    head.append(name, clock);
    const stats = make("dl"), cells = STATS.map(({ label }) => {
      const cell = make("div"), value = make("dd");
      cell.append(make("dt", "", label), value);
      stats.append(cell);
      return { cell, value };
    });
    const bubble = make("div", "game-bubble"), text = make("p"), lines = make("table");
    bubble.append(text, lines);
    root.append(head, stats);
    stage.append(bubble);
    return { root, name, clock, cells, bubble, text, lines, shown: null };
  });

  function openMenu() {
    playing = false; films = null; ask.hidden = true;
    stage.dataset.mode = "menu";
    $("menu").hidden = false; $("hud").hidden = true;
    halves.forEach(({ bubble }) => { bubble.hidden = true; });
    world.reset();
    world.setPlace({ agency: job.agency, depotName: job.depot, customerName: job.customer.name });
  }

  function start() {
    job = cases.find((c) => c.key === problems.find((r) => r.checked).value);
    const ticked = fixes.filter((b) => b.checked).map((b) => b.value);
    solvedBy = ticked.includes(job.key);
    // A solution that does not address this problem leaves the recorded history as it was.
    films = [compile(job.before), compile(solvedBy ? job.after : job.before)];
    length = Math.max(...films.map((f) => f.seconds)) + 0.6;
    const asking = films[1].parts.find((part) => part.step.do === "ask");
    gate = asking ? asking.start + asking.seconds - 0.05 : null;
    askWho.textContent = job.customer.name;
    askText.textContent = asking?.step.fr ?? "";
    halves[0].name.textContent = "Before";
    halves[1].name.textContent = ticked.length ? `After: ${solvedBy ? labelOf(job.key) : ticked.map(labelOf).join(", ")}` : "After: no solution";
    halves.forEach(({ cells }) => cells.forEach(({ cell }, k) => { cell.hidden = !STATS[k].show(job); }));
    $("call").textContent = job.call ? `“${job.call.en}”` : job.machine;
    $("call").title = [job.call?.fr, job.machine, job.visits.join(", ")].filter(Boolean).join("\n");
    world.setPlace({ agency: job.agency, depotName: job.depot, customerName: job.customer.name });
    stage.dataset.mode = "play";
    $("menu").hidden = true; $("hud").hidden = false;
    restart();
    $("play").focus({ preventScroll: true });
  }

  function restart() {
    t = 0; lag = 0; answered = false; ask.hidden = true; askNote.textContent = "";
    world.reset(); $("verdict").hidden = true; setPlaying(true);
  }
  function setPlaying(on) {
    if (on && t - lag >= length) { restart(); return; }
    playing = on;
    put($("play"), on ? "Pause" : t > 0 && t - lag < length ? "Continue" : "Start");
  }

  function finish() {
    setPlaying(false);
    const gains = verdict(job.key, ...films), box = $("verdict");
    const figures = make("div", "game-gains");
    for (const [value, label] of gains) { const f = make("p"); f.append(make("b", "", value), ` ${label}`); figures.append(f); }
    if (!gains.length) figures.append(make("p", "", `No change. This problem needs “${labelOf(job.key)}”.`));
    // Moving or removing a past trip is always a simulation; only the unbilled amount is proven.
    const claim = job.key === "billing" ? "proven" : "simulated";
    const actions = make("div", "game-actions");
    const again = make("button", "", "Restart"), next = make("button", "secondary", "Next problem"), all = make("a", "btn", overlays[job.key] ? `See all ${whole.format(overlays[job.key].totals.events)}` : "Two years");
    all.href = `/sim/?only=${job.key}`;
    again.addEventListener("click", restart);
    next.addEventListener("click", () => { choose(cases[(cases.indexOf(job) + 1) % cases.length].key); start(); });
    actions.append(again, next, all);
    box.replaceChildren(figures, ...(gains.length ? [make("span", `claim ${claim}`, claim)] : []), actions);
    box.hidden = false;
  }

  $("menu").addEventListener("submit", (e) => { e.preventDefault(); start(); });
  $("play").addEventListener("click", () => setPlaying(!playing));
  $("restart").addEventListener("click", restart);
  $("change").addEventListener("click", openMenu);
  $("fast").addEventListener("click", () => {
    rate = rate === 1 ? 2 : 1;
    $("fast").setAttribute("aria-pressed", String(rate === 2));
  });
  addEventListener("keydown", (e) => {
    if (!films || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Space" && !e.target.closest?.("button, a, input")) { e.preventDefault(); setPlaying(!playing); }
    if (e.code === "KeyR") restart();
  });

  function drawHalf(half, state, i) {
    put(half.clock, state.clock);
    half.cells.forEach(({ value }, k) => put(value, STATS[k].value(state)));
    const { bubble } = half, { step } = state;
    const waiting = job.key === "parts"; // only here is the machine still broken between the visits
    put(half.text, caption(state, waiting));
    const tone = step.tone ?? (step.do === "wait" && waiting ? "bad" : "info");
    if (half.shown !== step) {
      half.shown = step;
      bubble.dataset.tone = tone;
      half.lines.replaceChildren(...(step.do === "invoice" ? [...step.lines, ["Total excl. VAT", step.total]] : []).map(([label, eur]) => {
        const row = make("tr");
        row.append(make("td", "", label), make("td", "num", euros.format(eur)));
        return row;
      }));
    }
    const { x, y, view } = world.bubbleAt(i), w = bubble.offsetWidth / 2, h = bubble.offsetHeight;
    const left = Math.min(view.x + view.w - w - 10, Math.max(view.x + w + 10, x));
    const top = Math.min(view.y + view.h - 90, Math.max(view.y + h + 78, y));
    bubble.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px) translate(-50%, -100%)`;
    bubble.hidden = false;
  }

  $("loading").remove();
  openMenu();

  let previous = performance.now();
  requestAnimationFrame(function frame(now) {
    const dt = Math.min((now - previous) / 1000, 0.05);
    previous = now;
    if (!films) world.update(dt, null);
    else {
      if (playing) t += dt * rate;
      const held = gate != null && !answered && t - lag >= gate;
      if (held) lag = t - gate;
      if (held && ask.hidden) { ask.hidden = false; yes.focus({ preventScroll: true }); }
      const states = films.map((film, i) => {
        const state = stateAt(film, i ? t - lag : t);
        state.solved = film.parts.slice(0, state.index + 1).some((part) => part.step.tone === "good");
        state.gain = film === films[1] && solvedBy && job.key === "billing";
        return state;
      });
      const ended = playing && t - lag >= length;
      world.update(playing ? dt * rate : 1e-5, states); // paused: the town stands still, the camera can still turn
      states.forEach((state, i) => drawHalf(halves[i], state, i));
      if (ended) finish();
    }
    requestAnimationFrame(frame);
  });
}

main().catch((err) => {
  console.error(err);
  const el = $("loading");
  if (el) el.textContent = `Could not start: ${err.message}`;
});
