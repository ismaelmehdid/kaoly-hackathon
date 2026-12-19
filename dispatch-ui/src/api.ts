export type Agency = "idf" | "lyon";
type Position = { lat: number; lon: number };
type Customer = { id: string; name: string; agency: Agency };
export type Part = { ref: string; name: string; probability: number; source: Source };
export type Technician = { id: string; name: string; score: number; reasons: string[] };
type Appointment = { technicianId: string; technicianName: string; date: string; slot: string };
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
    customer: Customer;
    machine: { type: string; brand: string; model: string };
    parts: Part[];
    partRefs: string[];
    technicianId: string;
    technicians: Technician[];
  };
  orders: { id: string; ref: string; name: string; quantity: number; expectedDate: string }[];
  appointment: Appointment | null;
  quote: { lines: { label: string; quantity: number; total: number; included: boolean }[]; vat: number; totalInclVat: number } | null;
  signedBy: string | null;
  timeline: { at: string; step: string; detail: string }[];
};
export type State = { date: string; trucks: Truck[]; jobs: Job[]; feed: { total: number; ingested: number } };
// POST /api/poll/live: one line per step, sent as soon as the server has finished it
export type LiveStep = { ms: number } & (
  | { step: "received"; customer: Customer; text: string }
  | { step: "parts"; parts: Part[]; partRefs: string[] }
  | { step: "technicians"; date: string; technicians: Technician[] }
  | { step: "stock"; stock: { ref: string; source: Source; expectedDate?: string }[] }
  | { step: "appointment"; appointment: Appointment }
  | { step: "done"; job: Job | null });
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
