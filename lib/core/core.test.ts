// Run from the repository root: node --experimental-strip-types lib/core/core.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import modelJson from "./data/model.json" with { type: "json" };
import contractsJson from "./data/contracts.json" with { type: "json" };
import catalogueJson from "./data/catalogue.json" with { type: "json" };
import techniciansJson from "./data/technicians.json" with { type: "json" };
import { buildQuote, getCustomer, listOpenRequests, planJob, rankTechnicians, searchCustomers, suggestParts } from "./index.ts";
import { predict, type PartModel } from "./model.ts";
import type { ContractPlan, JobRequest, Machine } from "./types.ts";

const DATE = "2026-12-01";
const PART = "COMP-POL-100"; // €1,005.38 in catalogue_pieces.csv
const price = (ref: string) => (catalogueJson as unknown as Record<string, [string, number]>)[ref][1];

/** First real Paris machine on this plan, found through the contract file. */
function parisMachine(plan: ContractPlan): Machine {
  for (const line of contractsJson.rows.split("\n")) {
    const id = line.split("\t")[1];
    const machine = id.startsWith("CLI-") ? getCustomer(id, DATE)?.machines.find((m) => m.plan === plan) : undefined;
    if (machine) return machine;
  }
  throw new Error(`no ${plan} machine`);
}
const quote = (plan: ContractPlan, date = DATE) => buildQuote({ machineId: parisMachine(plan).id, date, partRefs: [PART] });
const SATURDAY = "2026-12-05";

test("classifier matches the reference outputs", () => {
  const cases = JSON.parse(readFileSync("public/data/parts/check.json", "utf8"));
  assert.ok(cases.length > 10);
  for (const c of cases) {
    const top = predict(modelJson as unknown as PartModel, c);
    assert.deepEqual(top.map((t) => t.ref), c.top3.map((t: [string, number]) => t[0]));
    top.forEach((t, i) => assert.ok(Math.abs(t.p - c.top3[i][1]) < 1e-5));
  }
});

test("quotes follow the contract table", () => {
  const labour = 1.5 * 92; // every Paris median is 61 to 90 minutes
  const none = quote("none");
  assert.equal(none.totalExclVat, Math.round((79 + labour + 1005.38) * 100) / 100);
  assert.equal(none.vat, 244.48);
  assert.equal(none.totalInclVat, 1466.86);
  assert.equal(quote("Essentiel").totalExclVat, Math.round((labour + 1005.38) * 100) / 100);
  assert.equal(quote("Confort").totalExclVat, 1005.38);
  const premium = quote("Premium");
  assert.equal(premium.totalInclVat, 0);
  assert.ok(premium.lines.every((l) => l.included && l.total === 0));
});

test("Saturday adds 50% to billed labour only", () => {
  const none = quote("none", SATURDAY);
  assert.equal(none.lines[1].unitPrice, 138);
  assert.equal(none.totalExclVat, Math.round((79 + 1.5 * 138 + 1005.38) * 100) / 100);
  assert.ok(none.basis.some((b) => b.startsWith("Saturday: +50% on labour")));
  assert.ok(!quote("none").basis.some((b) => b.startsWith("Saturday")));
});

test("Saturday changes nothing when the contract includes labour", () => {
  const weekday = quote("Confort"), saturday = quote("Confort", SATURDAY);
  assert.deepEqual({ ...saturday, basis: [] }, { ...weekday, basis: [] });
  assert.ok(!saturday.basis.some((b) => b.startsWith("Saturday")));
});

test("a contract that is not active covers nothing", () => {
  // CT-IDF-0001: Confort, ended 2025-04-30 and not renewed
  const linked = (id: string) => getCustomer(id, DATE)!.machines.filter((m) => m.contractId === "CT-IDF-0001");
  assert.ok(linked("CLI-10004").length > 0);
  assert.ok(linked("CLI-10004").every((m) => m.plan === "none"));
});

test("search ignores accents and case, and finds ids", () => {
  assert.equal(searchCustomers("PAUSA CAFE rungis")[0].id, "CLI-10000");
  assert.equal(searchCustomers("411ly0100")[0].agency, "lyon");
  assert.deepEqual(searchCustomers("  "), []);
  assert.equal(searchCustomers("pizz", 3).length, 3);
  assert.equal(searchCustomers("chez des amis colombes")[0].id, "CLI-12443"); // CLI-30051 is its duplicate, without machines
});

test("every open request plans end to end in both agencies", () => {
  const open = listOpenRequests();
  assert.deepEqual([...new Set(open.map((r) => r.agency))].sort(), ["idf", "lyon"]);
  for (const r of open) {
    const machine = getCustomer(r.customerId, r.date)!.machines.find((m) => m.id === r.machineId)!;
    const request: JobRequest = { ...r, symptom: machine.lastSymptom ?? "ne refroidit plus du tout" };
    const plan = planJob(request);
    assert.equal(plan.parts.length, 3);
    assert.deepEqual(plan.partRefs, [plan.parts[0].ref]);
    assert.equal(plan.technicianId, plan.technicians[0].id);
    for (const t of plan.technicians) {
      const source = techniciansJson.find((x) => x.id === t.id)!;
      assert.equal((source.roster as Record<string, string>)[r.date], "travail");
      assert.equal(source.agency, r.agency);
      assert.ok(t.score >= 0 && t.score <= 100 && t.reasons.length === 4);
    }
    assert.ok(plan.technicians.some((t) => t.id === r.assignedTechnicianId));
    assert.equal(plan.quote.plan, machine.plan);
  }
});

test("the caller's technician and parts are kept, and change the part source", () => {
  const r = listOpenRequests()[0];
  const request: JobRequest = { ...r, symptom: "ne refroidit plus" };
  const plan = planJob(request, { technicianId: r.assignedTechnicianId, partRefs: [PART] });
  assert.equal(plan.technicianId, r.assignedTechnicianId);
  assert.equal(plan.quote.lines[2].unitPrice, price(PART));
  for (const p of plan.parts) assert.equal(p.source, p.inVan > 0 ? "van" : p.inWarehouse > 0 ? "warehouse" : "order");
  assert.equal(planJob(request, { partRefs: [] }).quote.lines.length, 2);
});

test("the job being planned does not count as a nearby job for its current technician", () => {
  const r = listOpenRequests()[0];
  const rank = rankTechnicians({ ...r, symptom: "" }, []).find((t) => t.id === r.assignedTechnicianId)!;
  const jobs = techniciansJson.find((t) => t.id === r.assignedTechnicianId)!.jobs.filter((j) => j[0] === r.date);
  assert.equal(rank.jobsThatDay, jobs.length - 1);
});

test("bad input fails with a clear message", () => {
  const r = { ...listOpenRequests()[0], symptom: "givre" };
  assert.equal(getCustomer("CLI-0"), null);
  assert.throws(() => suggestParts("EQ-0", "givre"), /Unknown machine/);
  assert.throws(() => planJob(r, { technicianId: "E999" }), /E999/);
  assert.throws(() => planJob(r, { partRefs: ["NOPE"] }), /Unknown part/);
  assert.throws(() => planJob({ ...r, date: "2026-12-06" }), /No roster/);
  assert.throws(() => planJob({ ...r, customerId: "CLI-10000" }), /does not belong/);
  assert.throws(() => buildQuote({ machineId: r.machineId, date: "2026-02-31", partRefs: [] }), /Invalid date/);
});
