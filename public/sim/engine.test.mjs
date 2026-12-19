// Engine self-check: node public/sim/engine.test.mjs
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { KEYS, V, createEngine, loadAll } from "./engine.js";

const combos = Array.from({ length: 16 }, (_, bits) => KEYS.filter((_, k) => bits & (1 << k)));
const near = (a, b, message) => assert.ok(Math.abs(a - b) < 0.01, `${message}: ${a} != ${b}`);
const visualOf = (engine, side, i) => { const list = engine.trips(side); return list.visual[list.visit.indexOf(i)]; };
const timeOf = (engine, side, i) => { const list = engine.trips(side); return list.time[list.visit.indexOf(i)]; };

function checkShape(engine) {
  for (const side of [0, 1]) {
    const { n, visit, time } = engine.trips(side);
    assert.equal(new Set(visit).size, n);
    for (let k = 1; k < n; k++) assert.ok(time[k - 1] <= time[k], "sorted by time");
    assert.equal(engine.monthly(side).length, 24);
    assert.equal(engine.monthly(side).reduce((sum, m) => sum + m.trips, 0), engine.totals(side).trips);
    assert.equal(engine.metricsAt(side, -1).trips, 0);
  }
}

// --- Rules on a small inline fixture ---
{
  const day = (date) => (Date.parse(date) - Date.parse("2024-12-01")) / 86400000;
  const rows = [ // id, day, start, type, drive, site, eur
    ["first", day("2025-01-06"), 480, 0, 30, 60, 100],
    ["return", day("2025-01-10"), 600, 1, 20, 40, 50],
    ["julyPlanned", day("2025-07-10"), 540, 3, 10, 90, 0],
    ["lyon", day("2025-07-10"), null, 0, null, 45, 10],
    ["julyDated", day("2025-07-11"), 540, 2, 10, 20, 0],
    ["plain", day("2026-11-30"), 1000, 0, 5, null, 0],
  ];
  const column = (c) => rows.map((row) => row[c]);
  const base = {
    window: { start: "2024-12-01", end: "2026-11-30", days: 730 },
    types: ["breakdown", "return", "leak_check", "preventive", "install", "quote"],
    visits: { id: column(0), day: column(1), start: column(2), type: column(3), drive: column(4), site: column(5), eur: column(6) },
  };
  const overlay = (events) => ({
    totals: { events: events.length, eur: events.reduce((s, e) => s + (e.eur || 0), 0), minutes: events.reduce((s, e) => s + (e.minutes || 0), 0) },
    events,
  });
  const overlays = {
    parts: overlay([{ visit_id: "return", effect: "remove_trip", minutes: 60, into_visit_id: "first" }]),
    combine: overlay([
      { visit_id: "return", effect: "remove_trip", minutes: 20, into_visit_id: "nowhere" },
      { visit_id: "ghost", effect: "remove_trip", minutes: 999, into_visit_id: "first" },
    ]),
    billing: overlay([
      { visit_id: "lyon", effect: "bill_part", eur: 5 },
      { visit_id: "lyon", effect: "bill_part", eur: 7 },
      { visit_id: "return", effect: "bill_part", eur: 3 },
    ]),
    winter: overlay([
      { visit_id: "julyPlanned", effect: "move_trip", minutes: 100 },
      { visit_id: "julyDated", effect: "move_trip", minutes: 30, to_date: "2025-11-03" },
    ]),
  };
  const engine = createEngine(base, overlays);
  const before = engine.totals(0);
  assert.deepEqual(before, { trips: 6, returns: 1, minutes: 330, eur: 160, peakMinutes: 130 });
  assert.equal(timeOf(engine, 0, 3), day("2025-07-10") + 0.5);

  for (const keys of combos) {
    engine.setActive(keys);
    checkShape(engine);
    const on = (key) => keys.includes(key);
    const gone = on("parts") || on("combine");
    const after = engine.totals(1);
    assert.deepEqual(engine.totals(0), before);
    assert.equal(after.trips, gone ? 5 : 6);
    assert.equal(after.returns, gone ? 0 : 1);
    assert.equal(after.minutes, 330 - (on("parts") ? 60 : on("combine") ? 20 : 0), "larger minutes, once");
    assert.equal(after.eur, 160 + (on("billing") ? 15 : 0), "bill kept on a removed visit");
    assert.equal(after.peakMinutes, on("winter") ? 0 : 130);
    assert.equal(visualOf(engine, 0, 1), V.WASTE);
    assert.equal(visualOf(engine, 1, 1), gone ? V.GONE : V.WASTE);
    assert.equal(visualOf(engine, 1, 0), on("parts") ? V.ABSORB : V.NORMAL);
    assert.equal(visualOf(engine, 1, 2), on("winter") ? V.MOVED : V.WASTE);
    assert.equal(visualOf(engine, 1, 4), on("winter") ? V.NORMAL : V.WASTE);
    assert.equal(visualOf(engine, 1, 3), on("billing") ? V.BILLED : V.WASTE);
    assert.equal(Math.floor(timeOf(engine, 1, 4)), day(on("winter") ? "2025-11-03" : "2025-07-11"));
  }
  assert.deepEqual(engine.report().combine, { matched: 1, unmatched: ["ghost"], missingInto: ["nowhere"], totalsOk: true });
  assert.equal(engine.events(3).length, 2);
  assert.deepEqual(engine.events(5), []);

  const loaded = await loadAll(async (url) => {
    if (url.endsWith("base.json")) return base;
    if (url.endsWith("geo.json")) return {};
    if (url.endsWith("parts.json")) return overlays.parts;
    throw new Error("404");
  });
  assert.equal(loaded.overlays.winter, null);
  const partial = createEngine(loaded.base, loaded.overlays);
  partial.setActive(KEYS);
  assert.deepEqual([...partial.active], ["parts"]);
  console.log("fixture: ok");
}

// --- Real files ---
const read = async (url) => JSON.parse(await readFile(new URL(`..${url}`, import.meta.url), "utf8"));
const files = await loadAll(read).catch((error) => {
  if (error.code !== "ENOENT") throw error;
  console.log("real files: base.json or geo.json not there yet, skipped");
});
if (files) {
  const { base, overlays } = files;
  const engine = createEngine(base, overlays);
  const before = engine.totals(0);
  const indexOf = new Map(base.visits.id.map((id, i) => [id, i]));
  const delta = () => {
    const after = engine.totals(1);
    return Object.fromEntries(Object.keys(before).map((name) => [name, +(after[name] - before[name]).toFixed(2)]));
  };
  console.log("before", before);

  for (const key of KEYS) {
    if (!overlays[key]) { console.log(key, "not available"); continue; }
    engine.setActive([key]);
    const matched = overlays[key].events.filter((event) => indexOf.has(event.visit_id));
    const sum = (effect, field) => matched.filter((e) => e.effect === effect).reduce((s, e) => s + e[field], 0);
    const change = delta();
    const report = engine.report()[key];
    console.log(key, change, { ...report, unmatched: report.unmatched.length, missingInto: report.missingInto.length });
    if (report.unmatched.length) console.log("  unmatched:", report.unmatched.slice(0, 10).join(" "));
    assert.ok(report.totalsOk, `${key}: totals differ from the sum of events`);
    near(-change.trips, matched.filter((e) => e.effect === "remove_trip").length, `${key} trips`);
    near(-change.minutes, sum("remove_trip", "minutes"), `${key} minutes`);
    near(change.eur, sum("bill_part", "eur"), `${key} eur`);
    if (key === "winter") near(-change.peakMinutes, sum("move_trip", "minutes"), "winter peak minutes");
  }

  let slowest = 0;
  for (const keys of combos) {
    const start = performance.now();
    engine.setActive(keys);
    slowest = Math.max(slowest, performance.now() - start);
    checkShape(engine);
  }
  console.log("all four", delta());
  console.log(`setActive: slowest ${slowest.toFixed(1)} ms on ${base.visits.id.length} visits`);
  assert.ok(slowest < 50, "setActive under 50 ms");
}
console.log("ok");
