export type Agency = "idf" | "lyon";
type Position = { lat: number; lon: number };
export type Stock = { ref: string; name: string; quantity: number; kitTarget: number };
export type Truck = {
  technicianId: string; name: string; agency: Agency; level: string; working: boolean;
  position: Position; jobsThatDay: number; stock: Stock[];
};
export type Source = "van" | "warehouse" | "order";
export type Job = {
  id: string; source: "manual" | "api" | "cron"; text: string; status: "scheduled" | "quoted" | "approved" | "signed";
  request: { priority: string; symptom: string };
  position: Position | null;
  plan: {
    customer: { id: string; name: string; agency: Agency };
    machine: { type: string; brand: string; model: string };
    parts: { ref: string; name: string; probability: number; source: Source }[];
    partRefs: string[];
    technicianId: string;
    technicians: { id: string; name: string; reasons: string[] }[];
  };
  orders: { id: string; ref: string; name: string; quantity: number; expectedDate: string }[];
  appointment: { technicianId: string; technicianName: string; date: string; slot: string } | null;
  quote: { lines: { label: string; quantity: number; total: number; included: boolean }[]; vat: number; totalInclVat: number } | null;
  signedBy: string | null;
  timeline: { at: string; step: string; detail: string }[];
};
export type State = { date: string; trucks: Truck[]; jobs: Job[]; feed: { total: number; ingested: number } };
export type CustomerHit = { id: string; name: string; city: string };
export type Machine = { id: string; type: string; brand: string; model: string; location: string };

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
