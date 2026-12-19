// Self-check of the page's part finder against every proven case:  node pipeline/billing_check.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findPart } from "../public/billing/find.js";

const load = (name) => JSON.parse(readFileSync(new URL(`../public/data/billing/${name}.json`, import.meta.url)));
const catalogue = load("catalogue");
for (const c of load("cases")) assert.equal(findPart(c.technician_note, catalogue).part?.ref, c.part_ref, c.job_sheet);
assert.equal(findPart("compresseur à remplacer COMP-FRI-149", catalogue).part, null);
assert.equal(findPart("remplacé ABCD-XYZ-999", catalogue).part, null);
assert.equal(findPart("contrôle OK", catalogue).part, null);
assert.equal(findPart("Compresseur hermétique Kalda 100 changé", catalogue).part?.ref, "COMP-KAL-100");
assert.equal(findPart("filtre déshydrateur remplacé", catalogue).part, null); // several references share this name
console.log("ok");
