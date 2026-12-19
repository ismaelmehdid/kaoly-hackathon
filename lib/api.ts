import type { Customer, CustomerHit, JobPlan, JobRequest, OpenRequest } from "@/lib/core/types";

export interface PlanInput {
  request: JobRequest;
  technicianId?: string;
  partRefs?: string[];
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `${path.split("?")[0]} answered ${res.status}`);
  return body as T;
}

export const searchCustomers = (q: string, signal: AbortSignal) =>
  call<CustomerHit[]>(`/api/customers?q=${encodeURIComponent(q)}`, { signal });

export const getCustomer = (id: string, date: string, signal: AbortSignal) =>
  call<Customer>(`/api/customers/${encodeURIComponent(id)}?date=${date}`, { signal });

export const listRequests = (signal: AbortSignal) => call<OpenRequest[]>("/api/requests", { signal });

export const postPlan = (input: PlanInput, signal: AbortSignal) =>
  call<JobPlan>("/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
