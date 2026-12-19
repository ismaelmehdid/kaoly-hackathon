import type { Customer, CustomerHit, JobPlan, JobRequest, OpenRequest, PartSuggestion, Quote, TechnicianRank } from "./types.ts";

export * from "./types.ts";

export function searchCustomers(query: string, limit = 10): CustomerHit[] { throw new Error("not ready"); }
export function getCustomer(id: string, date = "2026-12-01"): Customer | null { throw new Error("not ready"); }
export function listOpenRequests(): OpenRequest[] { throw new Error("not ready"); }
export function suggestParts(machineId: string, symptom: string, technicianId?: string): PartSuggestion[] { throw new Error("not ready"); }
export function rankTechnicians(request: JobRequest, partRefs: string[]): TechnicianRank[] { throw new Error("not ready"); }
export function buildQuote(input: { machineId: string; date: string; partRefs: string[] }): Quote { throw new Error("not ready"); }
export function planJob(request: JobRequest, choice: { technicianId?: string; partRefs?: string[] } = {}): JobPlan { throw new Error("not ready"); }
