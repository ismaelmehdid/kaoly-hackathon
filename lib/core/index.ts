import catalogueJson from "./data/catalogue.json" with { type: "json" };
import contractsJson from "./data/contracts.json" with { type: "json" };
import customersJson from "./data/customers.json" with { type: "json" };
import factsJson from "./data/facts.json" with { type: "json" };
import fleetJson from "./data/fleet.json" with { type: "json" };
import modelJson from "./data/model.json" with { type: "json" };
import requestsJson from "./data/requests.json" with { type: "json" };
import techniciansJson from "./data/technicians.json" with { type: "json" };
import { predict, type PartModel } from "./model.ts";
import type {
  Agency, ContractPlan, Customer, CustomerHit, JobPlan, JobRequest, Machine, OpenRequest, PartSuggestion, Quote, QuoteLine, TechnicianRank,
} from "./types.ts";

export type * from "./types.ts";

// --- data, built by pipeline/core.py ---------------------------------------------------------------

interface Technician {
  id: string;
  name: string;
  agency: Agency;
  level: string;
  roster: Record<string, string>;
  jobs: [date: string, slot: string, postcode: string, machineId: string][];
  byType: Record<string, number>;
  byBrand: Record<string, number>;
  lyonVisits: number | null;
  van: Record<string, number>;
}
interface Contract { id: string; customerId: string; plan: ContractPlan; start: string; end: string; status: string }
interface CustomerRow { id: string; name: string; city: string; postcode: string; agency: Agency; haystack: string }
type MachineRow = Omit<Machine, "plan"> & { customerId: string };

const FIRST_DAY = "2026-12-01";
const LAST_DAY = "2026-12-05";
const technicians = techniciansJson as unknown as Technician[];
const requests = requestsJson as OpenRequest[];
const model = modelJson as unknown as PartModel;
const catalogue = new Map(
  Object.entries(catalogueJson as unknown as Record<string, [name: string, price: number, idf: number, lyon: number, reorderLevel: number]>),
);
const centroids = factsJson.centroids as unknown as Record<string, [lon: number, lat: number]>;
const typeMinutes = factsJson.minutes.idf as Record<string, number>;

const table = (text: string) => text.split("\n").map((line) => line.split("\t"));
const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();

function groupBy<T>(rows: Iterable<T>, key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

const customers = new Map<string, CustomerRow>(
  table(customersJson.rows).map(([id, name, city, postcode, agency]) => [
    id, { id, name, city, postcode, agency: agency as Agency, haystack: fold(`${name} ${city} ${id}`) },
  ]),
);
const contracts = new Map<string, Contract>(
  table(contractsJson.rows).map(([id, customerId, plan, start, end, status]) => [
    id, { id, customerId, plan: plan as ContractPlan, start, end, status },
  ]),
);
const symptoms = fleetJson.symptoms.split("\n");
const machines = new Map<string, MachineRow>(
  table(fleetJson.rows).map(([id, customerId, type, brand, model, place, contractId, symptom]) => [
    id,
    {
      id, customerId, type: fleetJson.types[+type], brand: fleetJson.brands[+brand], model, location: fleetJson.places[+place],
      contractId: contractId || null, lastSymptom: symptom ? symptoms[+symptom] : null,
    },
  ]),
);
const machinesOf = groupBy(machines.values(), (m) => m.customerId);
const contractsOf = groupBy(contracts.values(), (c) => c.customerId);

// --- lookups ---------------------------------------------------------------------------------------

function lookup<T>(map: Map<string, T>, id: string, what: string): T {
  const row = map.get(id);
  if (!row) throw new Error(`Unknown ${what}: ${id}`);
  return row;
}

function checkDate(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date)
    throw new Error(`Invalid date: ${date}, expected YYYY-MM-DD`);
  return date;
}

// An active contract has no end date in the source file: it runs until it is terminated or not renewed.
const isActive = (c: Contract, date: string) => c.status === "actif" && c.start <= date && (!c.end || date <= c.end);

function toMachine(row: MachineRow, date: string): Machine {
  const { customerId: _, ...machine } = row;
  const contract = row.contractId ? contracts.get(row.contractId) : undefined;
  return { ...machine, plan: contract && isActive(contract, date) ? contract.plan : "none" };
}

function toHit({ haystack: _, ...row }: CustomerRow, date: string): CustomerHit {
  return {
    ...row,
    machineCount: machinesOf.get(row.id)?.length ?? 0,
    activeContracts: (contractsOf.get(row.id) ?? []).filter((c) => isActive(c, date)).length,
  };
}

function technicianById(id: string): Technician {
  const technician = technicians.find((t) => t.id === id);
  if (!technician) throw new Error(`Unknown technician: ${id}`);
  return technician;
}

/** Every word of the query must appear in the name, city or id. Names starting with the query come first, duplicate CRM records without machines last. */
export function searchCustomers(query: string, limit = 10): CustomerHit[] {
  const text = fold(query);
  if (!text) return [];
  const words = text.split(" ");
  const found = [...customers.values()].filter((c) => words.every((w) => c.haystack.includes(w)));
  const rank = (c: CustomerRow) => (machinesOf.has(c.id) ? 0 : 3) + (c.haystack.startsWith(text) ? 0 : c.haystack.includes(text) ? 1 : 2);
  return found.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "fr")).slice(0, limit).map((c) => toHit(c, FIRST_DAY));
}

export function getCustomer(id: string, date = FIRST_DAY): Customer | null {
  checkDate(date);
  const customer = customers.get(id);
  return customer ? { ...toHit(customer, date), machines: (machinesOf.get(id) ?? []).map((m) => toMachine(m, date)) } : null;
}

export function listOpenRequests(): OpenRequest[] {
  return requests.map((r) => ({ ...r }));
}

// --- parts -----------------------------------------------------------------------------------------

export function suggestParts(machineId: string, symptom: string, technicianId?: string): PartSuggestion[] {
  const machine = lookup(machines, machineId, "machine");
  const { agency } = lookup(customers, machine.customerId, "customer");
  const van = technicianId ? technicianById(technicianId).van : {};
  return predict(model, { type: machine.type, brand: machine.brand, symptom }).map(({ ref, p }) => {
    const [name, price, idf, lyon, reorderLevel] = lookup(catalogue, ref, "part");
    const inVan = van[ref] ?? 0;
    const inWarehouse = agency === "idf" ? idf : lyon;
    const source = inVan > 0 ? "van" : inWarehouse > 0 ? "warehouse" : "order";
    return {
      ref, name, probability: p, price, inVan, inWarehouse, reorderLevel, source,
      reorder: source === "warehouse" && inWarehouse - 1 < reorderLevel,
    };
  });
}

// --- technicians -----------------------------------------------------------------------------------

function distanceKm(from: string, to: string): number | null {
  const a = centroids[from], b = centroids[to];
  if (!a || !b) return null;
  const rad = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2
    + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Rank among the distinct values, 0 (worst) to 1 (best). Unknown values get the middle. */
function rankNormalise(values: (number | null)[], lowerIsBetter = false): number[] {
  const distinct = [...new Set(values.filter((v) => v !== null))].sort((a, b) => (lowerIsBetter ? b - a : a - b));
  return values.map((v) => (v === null ? 0.5 : distinct.length < 2 ? 1 : distinct.indexOf(v) / (distinct.length - 1)));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function rankTechnicians(request: JobRequest, partRefs: string[]): TechnicianRank[] {
  const { date } = request;
  if (checkDate(date) < FIRST_DAY || date > LAST_DAY) throw new Error(`No roster for ${date}: it covers ${FIRST_DAY} to ${LAST_DAY}`);
  const customer = lookup(customers, request.customerId, "customer");
  const machine = lookup(machines, request.machineId, "machine");
  if (machine.customerId !== customer.id) throw new Error(`Machine ${machine.id} does not belong to customer ${customer.id}`);
  const refs = [...new Set(partRefs)];
  refs.forEach((ref) => lookup(catalogue, ref, "part"));

  const rows = technicians.filter((t) => t.agency === customer.agency && t.roster[date] === "travail").map((t) => {
    // The job being planned may already be on the schedule: it must not count for the person it was given to.
    const jobs = t.jobs.filter((j) => j[0] === date && j[3] !== machine.id);
    const stops = jobs.length
      ? jobs.map((j) => ({ km: distanceKm(j[2], customer.postcode), from: `their ${j[1].slice(0, 5)} job` }))
      : [{ km: distanceKm(factsJson.depots[t.agency], customer.postcode), from: "the depot" }];
    const nearest = stops.reduce((a, b) => ((b.km ?? Infinity) < (a.km ?? Infinity) ? b : a));
    return {
      t, jobs: jobs.length, nearest,
      visits: t.agency === "idf" ? t.byType[machine.type] ?? 0 : t.lyonVisits,
      carried: refs.filter((ref) => t.van[ref] > 0),
    };
  });

  const parts = rankNormalise(rows.map((r) => r.carried.length));
  const experience = rankNormalise(rows.map((r) => r.visits));
  const distance = rankNormalise(rows.map((r) => r.nearest.km), true);
  const load = rankNormalise(rows.map((r) => r.jobs), true);
  return rows
    .map(({ t, jobs, nearest, visits, carried }, i): TechnicianRank => ({
      id: t.id, name: t.name, level: t.level, jobsThatDay: jobs,
      typeExperience: visits ?? 0, brandExperience: t.byBrand[machine.brand] ?? 0,
      distanceKm: nearest.km === null ? null : Math.round(nearest.km * 10) / 10,
      partsInVan: carried,
      // Nobody carrying a part is a tie at the bottom, not at the top.
      score: Math.round(30 * (carried.length ? parts[i] : 0) + 30 * experience[i] + 25 * distance[i] + 15 * load[i]),
      reasons: [
        refs.length ? `Carries ${carried.length} of ${refs.length} parts` : "No part selected",
        visits === null ? "Visit count unknown: shares initials with a colleague in the Lyon history"
          : t.agency === "idf" ? `${plural(visits, "visit")} on this machine type` : `${plural(visits, "breakdown visit")} (Lyon does not record machine type)`,
        nearest.km === null ? "Distance unknown" : `${Math.round(nearest.km)} km from ${nearest.from}`,
        `${jobs === 0 ? "No other job" : plural(jobs, "other job")} that day`,
      ],
    }))
    .sort((a, b) => b.score - a.score || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.id.localeCompare(b.id));
}

// --- quote -----------------------------------------------------------------------------------------

const RATES: Record<Agency, { label: string; travel: number; hour: number }> = {
  idf: { label: "Île-de-France", travel: 79, hour: 92 },
  lyon: { label: "Lyon", travel: 69, hour: 86 },
};
const COVERED: Record<ContractPlan, QuoteLine["kind"][]> = {
  none: [], Essentiel: ["travel"], Confort: ["travel", "labour"], Premium: ["travel", "labour", "part"],
};
const VAT = 0.2;
const SATURDAY = 1.5; // on labour, when it is billed
const cents = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

export function buildQuote({ machineId, date, partRefs }: { machineId: string; date: string; partRefs: string[] }): Quote {
  const row = lookup(machines, machineId, "machine");
  const { agency } = lookup(customers, row.customerId, "customer");
  const { plan } = toMachine(row, checkDate(date));
  const rate = RATES[agency];
  const estimatedMinutes = agency === "idf" ? typeMinutes[row.type] ?? factsJson.minutes.idfAll : factsJson.minutes.lyon;
  const hours = Math.max(1, Math.ceil(estimatedMinutes / 30) / 2);
  const saturday = new Date(`${date}T00:00:00Z`).getUTCDay() === 6 && !COVERED[plan].includes("labour");
  const line = (kind: QuoteLine["kind"], label: string, quantity: number, unitPrice: number): QuoteLine => {
    const included = COVERED[plan].includes(kind);
    return { kind, label, quantity, unitPrice, total: included ? 0 : cents(quantity * unitPrice), included };
  };
  const refs = [...new Set(partRefs)];
  const isFluid = (ref: string) => ref.startsWith("FLUID-");
  const lines = [
    line("travel", "Déplacement", 1, rate.travel),
    line("labour", "Main-d'œuvre", hours, saturday ? cents(rate.hour * SATURDAY) : rate.hour),
    ...refs.map((ref) => {
      const [name, price] = lookup(catalogue, ref, "part");
      return line("part", name, isFluid(ref) ? factsJson.fluidKg : 1, price);
    }),
  ];
  const totalExclVat = cents(lines.reduce((sum, l) => sum + l.total, 0));
  const vat = cents(totalExclVat * VAT);
  const covered = { none: "nothing", Essentiel: "travel", Confort: "travel and labour", Premium: "travel, labour and parts" }[plan];
  return {
    plan, estimatedMinutes, lines, totalExclVat, vat, totalInclVat: cents(totalExclVat + vat),
    basis: [
      plan !== "none" ? `Contract ${row.contractId}, ${plan}, active on ${date}: includes ${covered} (2026 contract terms)`
        : row.contractId ? `Contract ${row.contractId} is not active on ${date}: everything is billed` : "No contract on this machine: everything is billed",
      `Travel: €${rate.travel} flat fee, ${rate.label} (2026 rate card)`,
      `Labour: €${rate.hour}/h, per half-hour started, one-hour minimum (2026 rate card)`,
      ...(saturday ? [`Saturday: +50% on labour, €${cents(rate.hour * SATURDAY)}/h (2026 rate card)`] : []),
      agency === "idf" ? `Time: ${estimatedMinutes} min, median on-site time of completed Paris breakdowns on this machine type`
        : `Time: ${estimatedMinutes} min, median on-site time of completed Lyon breakdowns, all machine types`,
      ...(refs.length ? ["Parts: catalogue selling price"] : []),
      ...(refs.some(isFluid) ? [`Refrigerant: ${factsJson.fluidKg} kg, median quantity used per job in the history`] : []),
      "VAT: 20%",
    ],
  };
}

// --- the whole path --------------------------------------------------------------------------------

export function planJob(request: JobRequest, choice: { technicianId?: string; partRefs?: string[] } = {}): JobPlan {
  const { machineId, symptom, date, customerId } = request;
  const partRefs = [...new Set(choice.partRefs ?? suggestParts(machineId, symptom).slice(0, 1).map((p) => p.ref))];
  const ranked = rankTechnicians(request, partRefs);
  if (!ranked.length) throw new Error(`No technician of this agency works on ${date}`);
  const technicianId = choice.technicianId ?? ranked[0].id;
  if (!ranked.some((t) => t.id === technicianId))
    throw new Error(`Technician ${technicianId} does not work for this customer's agency on ${date}`);
  return {
    request,
    customer: toHit(lookup(customers, customerId, "customer"), date),
    machine: toMachine(lookup(machines, machineId, "machine"), date),
    parts: suggestParts(machineId, symptom, technicianId),
    technicians: ranked, technicianId, partRefs,
    quote: buildQuote({ machineId, date, partRefs }),
  };
}
