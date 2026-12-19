export type Agency = "idf" | "lyon";
type Position = { lat: number; lon: number };
type Customer = { id: string; name: string; agency: Agency; city: string; postcode: string };
export type Part = { ref: string; name: string; probability: number; price: number; inVan: number; inWarehouse: number; reorderLevel: number; reorder: boolean; source: Source };
export type Technician = {
  id: string; name: string; level: string; score: number; reasons: string[];
  points: Record<"part" | "experience" | "distance" | "load", number>;
  partsInVan: string[]; typeExperience: number; distanceKm: number | null; jobsThatDay: number;
};
export type Quote = {
  plan: string; basis: string[]; totalExclVat: number; vat: number; totalInclVat: number;
  lines: { kind: "travel" | "labour" | "part"; label: string; quantity: number; unitPrice: number; total: number; included: boolean }[];
};
type Appointment = { technicianId: string; technicianName: string; date: string; slot: string; estimatedMinutes: number; waitsForOrder: boolean };
export type Stock = { ref: string; name: string; quantity: number; kitTarget: number };
export type Truck = {
  technicianId: string; name: string; agency: Agency; level: string; working: boolean;
  position: Position; jobsThatDay: number; stock: Stock[];
};
export type Source = "van" | "warehouse" | "order";
export type Job = {
  id: string; createdAt: string; source: "manual" | "api" | "cron"; text: string; status: "scheduled" | "quoted" | "approved" | "signed";
  request: { machineId: string; priority: "P1" | "P2" | "P3"; symptom: string; date: string };
  position: Position | null;
  plan: {
    customer: Customer;
    machine: { id: string; type: string; brand: string; model: string; location: string; contractId: string | null; plan: string };
    parts: Part[];
    partRefs: string[];
    technicianId: string;
    technicians: Technician[];
    quote: Quote;
  };
  orders: { id: string; ref: string; name: string; quantity: number; expectedDate: string }[];
  appointment: Appointment | null;
  quote: Quote | null;
  approvedBy: string | null;
  signedBy: string | null;
  timeline: { at: string; step: string; detail: string }[];
};
export type State = { date: string; trucks: Truck[]; jobs: Job[]; feed: { total: number; ingested: number } };
// POST /api/poll/live: one line per step, sent as soon as the server has finished it
export type PastVisit = {
  id: string; date: string; called: string; channel: string; words: string; technician: string;
  minutes: number | null; outcome: string; report: string; repair: boolean; parts: string[];
};
// The records behind one job, see dispatch/evidence.py
export type Evidence = {
  customer: { address: string; contact: string; phone: string; segment: string; siret: string; since: string | null } | null;
  machine: { serial: string; installed: string | null; refrigerant: string; chargeKg: string; leakCheck: string | null } | null;
  call: PastVisit | null;
  history: { of: "machine" | "customer"; total: number; visits: PastVisit[] };
  similar: {
    repairs: number; sameType: number; similar: number; fitted: Record<string, number>;
    examples: (PastVisit & { brand: string; customer: string })[];
  };
  day: { slot: string; postcode: string; machine: string | null; customer: string | null; thisJob: boolean }[];
};
export type LiveStep = { ms: number } & (
  | { step: "received" | "parts" | "technicians" | "stock" | "appointment" }
  | { step: "done"; job: Job | null });
export type CustomerHit = { id: string; name: string; city: string };
export type Machine = { id: string; type: string; brand: string; model: string; location: string; lastSymptom: string | null };
export type OpenRequest = { id: string; date: string; agency: Agency; customerId: string; customerName: string; machineId: string; priority: string };

export const technicianOf = (job: Job) => job.appointment?.technicianId ?? job.plan.technicianId;
export const day = (iso: string) =>
  new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
export const eur = (n: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(n);
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function http<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error?.message ?? data?.error ?? `${path}: HTTP ${res.status}`);
  return data;
}

let rpcId = 0;
// Every action with a tool goes through the MCP endpoint.
export async function mcp<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const msg = await http<{ error?: { message: string }; result: { isError?: boolean; content?: { text: string }[]; structuredContent: T } }>(
    "/mcp", { jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } });
  if (msg.error) throw new Error(msg.error.message);
  if (msg.result.isError) throw new Error(msg.result.content?.map((c) => c.text).join(" ") || "Tool error");
  return msg.result.structuredContent;
}

export const openRequests = () => mcp<{ requests: OpenRequest[] }>("list_open_requests", {}).then((out) => out.requests);

// `chats`: how many phones pressed Start in the bot
export type Telegram = { configured: boolean; username: string | null; chats: number };

export async function* pollLive(): AsyncGenerator<LiveStep> {
  const res = await fetch("/api/poll/live", { method: "POST" });
  if (!res.ok || !res.body) throw new Error(`/api/poll/live: HTTP ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let text = "", end = false; !end;) {
    const chunk = await reader.read();
    end = chunk.done;
    text += chunk.value ?? "";
    const lines = text.split("\n");
    text = lines.pop()!;
    for (const line of lines) {
      const step: LiveStep | { step: "error"; error: string } = JSON.parse(line);
      if (step.step === "error") throw new Error(step.error);
      yield step;
    }
  }
}
