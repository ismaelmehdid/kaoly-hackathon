// Simulation engine: recorded history ("Before") and the same history with ticked solutions ("After").
// Pure data, no DOM. Formats and rules: pipeline/sim_context.md.

export const KEYS = ["parts", "combine", "billing", "winter"];
export const V = { NORMAL: 0, WASTE: 1, GONE: 2, MOVED: 3, ABSORB: 4, BILLED: 5 };

const DAY_MS = 86400000;
const NOON = 0.5;

export async function loadAll(fetchJson = defaultFetch) {
  const optional = (url) => Promise.resolve().then(() => fetchJson(url)).catch(() => null);
  const [base, geo, ...files] = await Promise.all([
    fetchJson("/data/sim/base.json"),
    fetchJson("/data/sim/geo.json"),
    ...KEYS.map((key) => optional(`/data/sim/${key}.json`)),
  ]);
  const overlays = {};
  KEYS.forEach((key, k) => { overlays[key] = Array.isArray(files[k]?.events) ? files[k] : null; });
  return { base, geo, overlays };
}

async function defaultFetch(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

export function createEngine(base, overlays) {
  const visits = base.visits;
  const n = visits.id.length;
  const days = base.window.days;
  const startMs = Date.parse(base.window.start);
  const indexOf = new Map(visits.id.map((id, i) => [id, i]));
  const returnType = base.types.indexOf("return");
  const plannedTypes = ["preventive", "leak_check"].map((name) => base.types.indexOf(name));

  // Calendar lookups per day, so nothing below touches Date per visit.
  const months = [];
  const monthOfDay = new Int32Array(days);
  const peakDay = new Uint8Array(days);
  for (let d = 0; d < days; d++) {
    const name = new Date(startMs + d * DAY_MS).toISOString().slice(0, 7);
    if (months[months.length - 1] !== name) months.push(name);
    monthOfDay[d] = months.length - 1;
    peakDay[d] = name.endsWith("-07") || name.endsWith("-08") ? 1 : 0;
  }

  const baseTime = new Float64Array(n);
  const recorded = new Float64Array(n);
  const planned = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    baseTime[i] = visits.day[i] + (visits.start[i] == null ? NOON : visits.start[i] / 1440);
    recorded[i] = (visits.drive[i] ?? 0) + (visits.site[i] ?? 0);
    planned[i] = plannedTypes.includes(visits.type[i]) ? 1 : 0;
  }

  // Overlay events per visit, and the match report.
  const eventsOf = new Map();
  const reports = {};
  for (const key of KEYS) {
    const overlay = overlays[key];
    if (!overlay) continue;
    const entry = { matched: 0, unmatched: [], missingInto: [], totalsOk: totalsMatch(overlay) };
    for (const event of overlay.events) {
      const i = indexOf.get(event.visit_id);
      if (i === undefined) { entry.unmatched.push(event.visit_id); continue; }
      entry.matched++;
      let into = -1;
      if (event.into_visit_id) {
        into = indexOf.get(event.into_visit_id) ?? -1;
        if (into < 0) entry.missingInto.push(event.into_visit_id);
      }
      const item = {
        key, effect: event.effect, eur: event.eur || 0, minutes: event.minutes || 0,
        into, why: event.why || "", toDay: dayInWindow(event.to_date),
      };
      if (eventsOf.has(i)) eventsOf.get(i).push(item);
      else eventsOf.set(i, [item]);
    }
    reports[key] = entry;
  }

  // A target date outside the window would silently drop the trip: treat it as "no date".
  function dayInWindow(date) {
    const day = date ? Math.round((Date.parse(date) - startMs) / DAY_MS) : NaN;
    return day >= 0 && day < days ? day : -1;
  }

  const baseOrder = orderBy(baseTime);
  const active = new Set();
  const sides = [build(null), null];
  setActive([]);

  function setActive(keys) {
    active.clear();
    for (const key of keys) if (overlays[key]) active.add(key);
    sides[1] = build(active);
  }

  // ticked = null builds "Before".
  function build(ticked) {
    const visual = new Uint8Array(n);
    const minutes = Float64Array.from(recorded);
    const eur = Float64Array.from(visits.eur);
    const gone = new Uint8Array(n);
    const leftPeak = new Uint8Array(n);
    const absorbs = new Set();
    let time = baseTime;

    for (const [i, events] of eventsOf) {
      if (!ticked) { visual[i] = V.WASTE; continue; }
      let cut = 0, open = false, billed = false, moved = false, toDay = -1;
      for (const event of events) {
        if (!ticked.has(event.key)) { open = true; continue; }
        if (event.effect === "remove_trip") {
          gone[i] = 1;
          cut = Math.max(cut, event.minutes);
          if (event.into >= 0) absorbs.add(event.into);
        } else if (event.effect === "move_trip") {
          moved = true;
          if (event.toDay >= 0) toDay = event.toDay;
        } else if (event.effect === "bill_part") {
          billed = true;
          eur[i] += event.eur;
        }
      }
      minutes[i] -= Math.min(cut, recorded[i]);
      if (moved && toDay < 0) leftPeak[i] = 1;
      if (moved && toDay >= 0 && !gone[i]) {
        if (time === baseTime) time = Float64Array.from(baseTime);
        time[i] = toDay + (baseTime[i] % 1);
      }
      if (gone[i]) visual[i] = V.GONE;
      else if (open) visual[i] = V.WASTE;
      else if (moved && toDay < 0) visual[i] = V.MOVED;
      else if (billed) visual[i] = V.BILLED;
    }
    for (const i of absorbs) if (visual[i] === V.NORMAL) visual[i] = V.ABSORB;

    const order = time === baseTime ? baseOrder : orderBy(time);
    const list = { n, visit: order, time: new Float64Array(n), visual: new Uint8Array(n) };
    const sums = {};
    for (const name of ["trips", "returns", "minutes", "eur", "peakMinutes"]) sums[name] = new Float64Array(n + 1);
    const monthly = months.map((month) => ({ month, trips: 0, waste: 0, plannedMinutes: 0 }));

    for (let k = 0; k < n; k++) {
      const i = order[k];
      const day = Math.floor(time[i]);
      const trip = gone[i] ? 0 : 1;
      const plannedMinutes = planned[i] && !leftPeak[i] ? minutes[i] : 0;
      list.time[k] = time[i];
      list.visual[k] = visual[i];
      sums.trips[k + 1] = sums.trips[k] + trip;
      sums.returns[k + 1] = sums.returns[k] + (visits.type[i] === returnType ? trip : 0);
      sums.minutes[k + 1] = sums.minutes[k] + minutes[i];
      sums.eur[k + 1] = sums.eur[k] + eur[i];
      sums.peakMinutes[k + 1] = sums.peakMinutes[k] + (peakDay[day] ? plannedMinutes : 0);
      const month = monthly[monthOfDay[day]];
      month.trips += trip;
      month.waste += visual[i] === V.WASTE ? 1 : 0;
      month.plannedMinutes += plannedMinutes;
    }
    return { list, sums, monthly };
  }

  function metricsAt(side, t) {
    const { list, sums } = sides[side];
    let lo = 0, hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list.time[mid] <= t) lo = mid + 1; else hi = mid;
    }
    return {
      trips: sums.trips[lo], returns: sums.returns[lo], minutes: sums.minutes[lo],
      eur: sums.eur[lo], peakMinutes: sums.peakMinutes[lo],
    };
  }

  return {
    active,
    days,
    setActive,
    trips: (side) => sides[side].list,
    metricsAt,
    totals: (side) => metricsAt(side, days),
    monthly: (side) => sides[side].monthly,
    events: (i) => (eventsOf.get(i) ?? []).map(({ toDay, ...event }) => event),
    report: () => reports,
  };
}

function orderBy(time) {
  return Int32Array.from(time.keys()).sort((a, b) => time[a] - time[b] || a - b);
}

function totalsMatch({ totals, events }) {
  const sum = (field) => events.reduce((total, event) => total + (event[field] || 0), 0);
  return totals?.events === events.length
    && Math.abs((totals.eur || 0) - sum("eur")) < 0.01
    && Math.abs((totals.minutes || 0) - sum("minutes")) < 0.01;
}
