// Film totals must equal the recorded totals of each case. Run: node public/sim/game/story.test.mjs
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { compile, stateAt } from "./story.js";
const { cases } = JSON.parse(readFileSync(new URL("../../data/sim/cases.json", import.meta.url)));
for (const c of cases) for (const side of ["before", "after"]) {
  const film = compile(c[side]), end = stateAt(film, film.seconds), want = c.totals[side];
  assert.deepEqual([end.trips, end.drive, end.work, end.eur, end.peak, end.done], [want.trips, want.drive ?? 0, want.site, want.eur, want.peak, true], `${c.key} ${side}`);
  assert.equal(stateAt(film, 0).drive, 0);
}
console.log("ok");
