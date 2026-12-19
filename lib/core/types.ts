// Contract between the core library, the HTTP/MCP layer and the UI. Owned by the orchestrator: do not change, ask.

export type Agency = "idf" | "lyon";
export type ContractPlan = "none" | "Essentiel" | "Confort" | "Premium";
export type Priority = "P1" | "P2" | "P3";

export interface CustomerHit {
  id: string; // CLI-xxxxx (Paris) or 411LYxxxx (Lyon)
  name: string;
  city: string;
  postcode: string;
  agency: Agency;
  machineCount: number;
  activeContracts: number;
}

export interface Machine {
  id: string; // EQ-xxxxxx
  type: string; // French, as in parc_equipements.csv
  brand: string;
  model: string;
  location: string;
  contractId: string | null;
  plan: ContractPlan; // plan of the machine's contract if it is active on the job date, else "none"
  lastSymptom: string | null; // customer's words on the last recorded breakdown of this machine, if any
}

export interface Customer extends CustomerHit {
  machines: Machine[];
}

/** A real breakdown already on the 1-5 December 2026 schedule. */
export interface OpenRequest {
  id: string; // PLAN-2026-xxxx
  date: string; // YYYY-MM-DD
  slot: string; // "08:00-10:00"
  agency: Agency;
  customerId: string;
  customerName: string;
  machineId: string;
  priority: Priority;
  assignedTechnicianId: string; // who Brévane's dispatcher chose
}

export interface JobRequest {
  customerId: string;
  machineId: string;
  symptom: string; // customer's words, French
  priority: Priority;
  date: string; // 2026-12-01 .. 2026-12-05, the days the roster and schedule cover
}

export interface PartSuggestion {
  ref: string; // always a reference in catalogue_pieces.csv
  name: string; // French catalogue name
  probability: number; // 0..1, from the classifier
  price: number; // catalogue selling price, EUR excl. VAT
  inVan: number; // quantity in the chosen technician's van, 0 if none
  inWarehouse: number; // quantity in the agency warehouse
  reorderLevel: number; // seuil_reappro
  source: "van" | "warehouse" | "order"; // where the part comes from for this job
  reorder: boolean; // taking one from the warehouse brings stock below reorderLevel
}

export interface TechnicianRank {
  id: string; // matricule
  name: string;
  level: string; // junior | confirmé | senior
  jobsThatDay: number;
  typeExperience: number; // completed visits on this machine type (Paris). Lyon: completed breakdown visits, type is not recorded
  brandExperience: number; // completed visits on this brand (Paris only, 0 in Lyon)
  distanceKm: number | null; // from the nearest of their jobs that day, or from the depot
  partsInVan: string[]; // suggested part refs they already carry
  score: number; // 0..100
  reasons: string[]; // short, human readable, one per score component
}

export interface QuoteLine {
  kind: "travel" | "labour" | "part";
  label: string; // French, customer facing
  quantity: number;
  unitPrice: number;
  total: number; // 0 when included in the contract
  included: boolean; // true when the contract covers this line
}

export interface Quote {
  plan: ContractPlan;
  estimatedMinutes: number; // median recorded on-site time for this kind of job
  lines: QuoteLine[];
  totalExclVat: number;
  vat: number; // 20 %
  totalInclVat: number;
  basis: string[]; // which rule produced each figure, short
}

export interface JobPlan {
  request: JobRequest;
  customer: CustomerHit;
  machine: Machine;
  parts: PartSuggestion[]; // top 3
  technicians: TechnicianRank[]; // best first, only people working that day in that agency
  technicianId: string; // chosen technician: the caller's choice, else the best ranked
  partRefs: string[]; // parts kept on the job: the caller's choice, else the top suggestion
  quote: Quote;
}

// Functions exported by lib/core/index.ts:
//   searchCustomers(query: string, limit?: number): CustomerHit[]
//   getCustomer(id: string, date?: string): Customer | null
//   listOpenRequests(): OpenRequest[]
//   suggestParts(machineId: string, symptom: string, technicianId?: string): PartSuggestion[]
//   rankTechnicians(request: JobRequest, partRefs: string[]): TechnicianRank[]
//   buildQuote(input: { machineId: string; date: string; partRefs: string[] }): Quote
//   planJob(request: JobRequest, choice?: { technicianId?: string; partRefs?: string[] }): JobPlan
// All are synchronous and pure over the bundled JSON. They throw Error with a clear message on unknown ids.
