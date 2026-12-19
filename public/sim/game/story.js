// Turns the recorded steps of one job into a timed film. Pure, no DOM.
// Input format: public/data/sim/cases.json, built by pipeline/sim_cases.py.

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Screen seconds per step. Driving and work follow the recorded minutes.
const SECONDS = {
  load: () => 2.6,
  drive: (s) => (s.min == null ? 5 : clamp(s.min * 0.16, 4.5, 10)),
  work: (s) => clamp(s.min * 0.05, 3, 6.5),
  say: () => 2.4,
  ask: () => 1.2, // main.js holds the film at the end of this step until the question is answered
  wait: () => 3,
  invoice: () => 5,
};

const DATE = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const parse = (at) => Date.parse(at.length > 10 ? `${at.replace(" ", "T")}:00Z` : `${at}T00:00:00Z`);

export function compile(steps) {
  let start = 0, trips = 0, drive = 0, work = 0, eur = 0, peak = 0, ms = null, timed = false, season = null;
  const parts = steps.map((step) => {
    const seconds = SECONDS[step.do](step);
    const from = { trips, drive, work, eur, peak };
    if (step.season) season = step.season;
    if (step.do === "drive" && step.to === "customer") {
      trips += 1;
      from.trips = trips; // a trip counts as soon as the truck leaves
      if (step.at) { ms = parse(step.at); timed = step.at.length > 10; } else if (step.at === null) ms = null;
    }
    if (step.do === "drive") drive += step.min ?? 0;
    if (step.do === "work") work += step.min;
    if (step.do === "invoice") eur = step.total;
    if (season === "summer" && (step.do === "work" || step.do === "drive")) peak += step.min ?? 0;
    const part = { step, start, seconds, from, to: { trips, drive, work, eur, peak }, ms, timed, season };
    if (ms != null && step.do === "wait") ms = parse(step.until);
    else if (ms != null && step.min != null) ms += step.min * 60000;
    start += seconds;
    return part;
  });
  return { parts, seconds: start };
}

// Everything the screen needs at film time t.
export function stateAt(film, t) {
  const done = t >= film.seconds;
  let i = film.parts.findIndex((p) => t < p.start + p.seconds);
  if (i < 0) i = film.parts.length - 1;
  const part = film.parts[i], p = clamp((t - part.start) / part.seconds, 0, 1);
  const mix = (key) => part.from[key] + (part.to[key] - part.from[key]) * p;
  return {
    index: i, part, step: part.step, p, done, season: part.season,
    trips: part.from.trips, drive: mix("drive"), work: mix("work"), eur: mix("eur"), peak: mix("peak"),
    clock: clockText(part, p),
    at: placeAt(film, i),
  };
}

function clockText({ ms, timed, step, season }, p) {
  if (ms == null) return season === "winter" ? "October to April" : "";
  if (step.do === "wait") return DATE.format(ms + Math.floor(p * step.days) * 86400000);
  const now = ms + (step.min ?? 0) * p * 60000;
  return DATE.format(now) + (timed ? `, ${new Date(now).toISOString().slice(11, 16)}` : "");
}

// Where the truck stands while it is not driving.
function placeAt(film, i) {
  for (let k = i; k >= 0; k--) if (film.parts[k].step.do === "drive") return film.parts[k].step.to;
  return "depot";
}
