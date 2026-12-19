# Simulation: build context (key `sim`)

Read `CONTEXT.md` (hard rules, git, overlay contract), then this file, then your brief. Nothing else is required reading.

## What we build

Two views. `/` (`public/index.html`, `public/sim/game/`): a split-screen low-poly game that follows one truck on one real job per problem; the viewer picks a problem and a solution, then Start, Pause, Restart. Steps come from `public/data/sim/cases.json` (`pipeline/sim_cases.py`); the town is scenery. `/sim/` (`public/sim/index.html`): the two-year replay described below; `?only=<key>` ticks one solution.

Two-year replay: one WebGL canvas split in two halves, **Before** (left, recorded history) and **After** (right, same history with the ticked solutions). Same camera, same clock. Each half shows two low-poly islands, Paris and Lyon. Trucks leave the depot for the customer's postcode. Wasted trips are red and leave a red block at the postcode; blocks pile up, so after two years "Before" is covered with red towers and "After" is nearly clean. On-screen text stays minimal.

## Files and owners

| File | Owner session |
|---|---|
| `pipeline/sim_base.py`, `pipeline/geo/**`, `public/data/sim/base.json`, `public/data/sim/geo.json` | `sim-data` |
| `public/sim/scene.js` (may add `public/sim/scene-*.js`) | `sim-scene` |
| `public/sim/engine.js`, `public/sim/ui.js`, `public/sim/engine.test.mjs` | `sim-engine` |
| `public/index.html`, `public/sim/index.html`, `public/sim/game/**`, `public/sim/problems.js`, `public/sim/app.js`, `public/sim/sim.css`, `public/sim/vendor/**`, this file | lead (`sim`) |

Never edit another owner's file. Need a change in the interface? Message the lead session.

## Units

- `t`: simulation time in days (float) since 2024-12-01 00:00. Range `0 … days` (730).
- `speed`: simulated days per real second.
- Map coordinates: kilometres relative to the agency depot, `x` east, `z` south.

## `public/data/sim/base.json`

Columnar, sorted by `day`, then `start` (nulls last), then `id`. Index `i` in every `visits` array is the same visit.

```json
{
  "window": {"start": "2024-12-01", "end": "2026-11-30", "days": 730},
  "agencies": [
    {"key": "paris", "name": "Paris", "depot": "Gennevilliers"},
    {"key": "lyon", "name": "Lyon", "depot": "Vénissieux"}
  ],
  "types": ["breakdown", "return", "leak_check", "preventive", "install", "quote"],
  "results": ["solved", "part_to_order", "not_solved", "quote_to_do", "customer_absent"],
  "techs": ["E111"],
  "places": [[0, "75011", "Paris 11e", 8.1, 9.4]],
  "visits": {
    "id": ["INT-IDF-2024-00001"],
    "day": [1], "start": [500],
    "agency": [0], "place": [0], "type": [0], "tech": [0],
    "drive": [43], "site": [70],
    "result": [1], "origin": [-1], "eur": [0]
  }
}
```

- A visit is in the base when the truck really left: status completed or customer absent. Cancelled visits are out. Duplicate IDs are kept once.
- `start`: minutes after midnight, `null` in Lyon. `drive`: minutes, `null` in Lyon. `site`: minutes, `null` when not recorded.
- `places[k]` = `[agencyIndex, postcode, label, x_km, z_km]`. `place` is -1 if the postcode is unknown (count and report).
- `origin`: index of the first visit of a return, -1 when none or not recorded.
- `eur`: euros excluding VAT invoiced for that visit (sum of invoices linked to it), 0 when none.

## `public/data/sim/geo.json`

```json
{"paris": {"hex_km": 4, "cells": [[x, z, customers]]}, "lyon": {"hex_km": 4, "cells": [[x, z, customers]]}}
```

Hexagonal cells (pointy-top, `hex_km` = distance between neighbouring centres) covering the land around the served postcodes. The scene draws the islands from them.

## `public/sim/engine.js` (pure, no DOM, runs in Node)

```js
export const KEYS = ["parts", "combine", "billing", "winter"];
export const V = { NORMAL: 0, WASTE: 1, GONE: 2, MOVED: 3, ABSORB: 4, BILLED: 5 };
export async function loadAll(fetchJson)            // -> { base, geo, overlays } ; overlays[key] is null when the file is missing
export function createEngine(base, overlays)        // -> engine
```

`engine`:

- `setActive(keys)`: array of ticked keys. Recomputes everything "After". Cheap enough for a click.
- `active`: current `Set`.
- `trips(side)`: `side` is `0` Before, `1` After. Returns `{ n, visit: Int32Array, time: Float64Array, visual: Uint8Array }` sorted by `time` (days). `time` = day + start/1440; Lyon has no start time, so all Lyon visits of a day share `time = day + 0.5`. In After, a moved trip with a `to_date` appears at that date; GONE and MOVED (without `to_date`) entries stay in the list at their old time so the scene can show the absence.
- `metricsAt(side, t)` -> `{ trips, returns, minutes, eur, peakMinutes }` cumulated up to `t` (binary search on prefix sums).
- `totals(side)` = `metricsAt(side, days)`.
- `monthly(side)` -> array of 24 `{ month: "2024-12", trips, waste, plannedMinutes }`.
- `events(i)` -> overlay events on visit `i`: `[{ key, effect, eur, minutes, into, why }]`.
- `report()` -> per key `{ matched, unmatched: [ids], missingInto: [ids], totalsOk }`.

Rules:

- Before visual: `WASTE` if any loaded overlay has an event on the visit (ticked or not), else `NORMAL`.
- After visual, first match wins: ticked `remove_trip` -> `GONE`; still has an event from an unticked overlay -> `WASTE`; ticked `move_trip` -> `MOVED` (with `to_date`: shown normally at the new date); ticked `bill_part` -> `BILLED`; visit absorbs a ticked removed trip -> `ABSORB`; else `NORMAL`.
- After metrics: a removed trip counts 0 trips (and 0 returns if it was a return) and `minutes` falls by the event's `minutes`, never by more than recorded. A visit removed by two solutions is counted once, with the larger `minutes`. `bill_part` adds `eur`. `move_trip` changes neither trips nor minutes, only `peakMinutes`.
- `minutes` Before = drive + site, nulls as 0. `peakMinutes` = minutes of preventive visits and leak checks in July and August.
- With one solution ticked, the After–Before difference equals that overlay's `totals` (apart from unmatched events, which are reported).

## `public/sim/ui.js`

```js
export function createUI(root, engine, overlays, clock, onToggle) // root: document; fills the elements by id; calls engine.setActive then onToggle() when a box changes
// returns { render(t) }   called every frame, cheap: only writes text that changed
export function createClock(days)  // { t, speed, playing, play(), pause(), seek(t), setSpeed(v), tick(dtSeconds), onChange(fn) }
```

Element ids provided by `index.html`: `#solutions` (tick boxes), `#metrics` (before/after table), `#play`, `#speed`, `#date`, `#scrub` (input range) and `#months` (monthly bars above the scrubber), `#result` (two-year result, always visible), `#notes` (unmatched events count).

## `public/sim/scene.js`

```js
export function createScene(canvas, base, geo, engine)
// -> { update(t, dt, speed), refresh(), resize(), pick(clientX, clientY) -> { side, visit } | { side, place, count } | null, stats() }
```

- `refresh()` is called after `engine.setActive`. `update` must work after any jump in `t` (scrubber), forward or backward.
- `import * as THREE from "three"`: `index.html` has an import map to `/sim/vendor/three.module.min.js` (r170). Also there: `OrbitControls.js`, `BufferGeometryUtils.js`.

## Commands

```bash
python3 pipeline/sim_base.py            # rebuilds base.json and geo.json, offline
node public/sim/engine.test.mjs         # engine self-check on the real files
python3 -m http.server 8123 -d public   # preview
```

## Facts established

- Paris file: 41,277 rows, 326 repeated `intervention_id`, 1,012 customer absent, 787 cancelled. Lyon: 12,942 rows, 300 absent, 291 cancelled, no repeated IDs.
- Lyon codes: types `DEP RETOUR CTRL FLUIDE PREV INSTAL VISITE`; results `resolu`, `piece a commander`, `non resolu`, `devis a faire`.
- About 105 trips per working day over both agencies.
