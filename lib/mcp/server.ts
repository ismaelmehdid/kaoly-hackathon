// MCP over streamable HTTP, stateless, JSON responses only. Serves both protocol eras:
// 2026-07-28 (per-request _meta, server/discover) and the older initialize handshake.
import {
  buildQuote, getCustomer, listOpenRequests, planJob, rankTechnicians, searchCustomers, suggestParts,
} from "../core/index.ts";
import {
  DATE_PATTERN, InputError, isObject, jobDate, jobRequest, json, optStr, partRefs, str, type Args,
} from "./validate.ts";

const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const META = "io.modelcontextprotocol/";
export const SERVER_INFO = { name: "brevane-dispatch", version: "1.0.0" };

const text = (description: string) => ({ type: "string", description });
const customerId = text("Customer id from search_customers: CLI-xxxxx (Paris) or 411LYxxxx (Lyon).");
const machineId = text("Machine id EQ-xxxxxx from get_customer.");
const symptom = text("The breakdown in the customer's own words, in French.");
const date = { type: "string", pattern: DATE_PATTERN, description: "Job date, 2026-12-01 to 2026-12-05." };
const refs = { type: "array", items: { type: "string" }, maxItems: 10, description: "Catalogue part references kept on the job." };
const technicianId = text("Technician matricule from rank_technicians.");
const request = {
  customerId, machineId, symptom, date,
  priority: { type: "string", enum: ["P1", "P2", "P3"], description: "P1 is the most urgent." },
};
const REQUIRED = ["customerId", "machineId", "symptom", "priority", "date"];

const schema = (properties: Args, required: string[] = []) =>
  ({ type: "object", properties, required, additionalProperties: false });

interface Tool {
  description: string;
  inputSchema: ReturnType<typeof schema>;
  run: (a: Args) => Args;
}

const TOOLS: Record<string, Tool> = {
  search_customers: {
    description: "Find Brévane customers by name, city or id; call this first to get a customerId.",
    inputSchema: schema({ query: text("Part of the customer name, city or id."), limit: { type: "integer", minimum: 1, maximum: 10 } }, ["query"]),
    run: (a) => {
      const limit = a.limit ?? 10;
      if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 10) throw new InputError('"limit" must be an integer from 1 to 10');
      return { customers: searchCustomers(str(a, "query"), limit as number) };
    },
  },
  get_customer: {
    description: "Get one customer with their machines and the contract plan active for each machine on a date.",
    inputSchema: schema({ customerId, date: { type: "string", format: "date", description: "Date the contract is evaluated on, YYYY-MM-DD." } }, ["customerId"]),
    run: (a) => {
      const id = str(a, "customerId");
      const day = optStr(a, "date");
      if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new InputError('"date" must be YYYY-MM-DD');
      const customer = getCustomer(id, day);
      if (!customer) throw new Error(`unknown customer ${id}`);
      return { customer };
    },
  },
  list_open_requests: {
    description: "List the real breakdowns already scheduled for 1-5 December 2026, with the technician Brévane's dispatcher chose.",
    inputSchema: schema({}),
    run: () => ({ requests: listOpenRequests() }),
  },
  suggest_parts: {
    description: "Predict the three parts a breakdown most likely needs from the machine and symptom, with price and stock.",
    inputSchema: schema({ machineId, symptom, technicianId }, ["machineId", "symptom"]),
    run: (a) => ({ parts: suggestParts(str(a, "machineId"), str(a, "symptom", 1000), optStr(a, "technicianId")) }),
  },
  rank_technicians: {
    description: "Rank the technicians working that day in the customer's agency for a breakdown, best first, with reasons.",
    inputSchema: schema({ ...request, partRefs: refs }, REQUIRED),
    run: (a) => {
      const job = jobRequest(a);
      const kept = partRefs(a) ?? suggestParts(job.machineId, job.symptom).slice(0, 1).map((p) => p.ref);
      return { technicians: rankTechnicians(job, kept) };
    },
  },
  build_quote: {
    description: "Price a breakdown repair (travel, labour, parts, VAT) under the machine's contract; the quote lines are in French.",
    inputSchema: schema({ machineId, date, partRefs: refs }, ["machineId", "date", "partRefs"]),
    run: (a) => {
      const kept = partRefs(a);
      if (!kept) throw new InputError('"partRefs" is required');
      return { quote: buildQuote({ machineId: str(a, "machineId"), date: jobDate(a), partRefs: kept }) };
    },
  },
  plan_job: {
    description: "Do the whole path for one breakdown: ranked technicians, parts with their source, and the French quote.",
    inputSchema: schema({ ...request, technicianId, partRefs: refs }, REQUIRED),
    run: (a) => ({ ...planJob(jobRequest(a), { technicianId: optStr(a, "technicianId"), partRefs: partRefs(a) }) }),
  },
};

const toolList = () => Object.entries(TOOLS).map(([name, { run, ...tool }]) => ({ name, ...tool }));

class RpcError extends Error {
  code: number;
  status: number;
  data?: unknown;
  constructor(code: number, message: string, status = 200, data?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

function callTool(params: Args) {
  const { name, arguments: args = {} } = params;
  if (typeof name !== "string" || !Object.hasOwn(TOOLS, name)) throw new RpcError(-32602, `Unknown tool: ${String(name)}`);
  if (!isObject(args)) throw new RpcError(-32602, '"arguments" must be an object');
  try {
    const result = TOOLS[name].run(args);
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result, isError: false };
  } catch (e) {
    // Tool errors go back to the model so it can correct the call.
    const known = e instanceof InputError || (e instanceof Error && e.constructor === Error);
    if (!known) console.error(e);
    return { content: [{ type: "text", text: known ? (e as Error).message : "internal error" }], isError: true };
  }
}

function checkModern(req: Request, method: string, params: Args, meta: Args) {
  const version = meta[`${META}protocolVersion`];
  const header = (name: string) => req.headers.get(name);
  const mismatch = (name: string) => new RpcError(-32020, `Header mismatch: ${name}`, 400);
  if (header("mcp-protocol-version") !== version) throw mismatch("MCP-Protocol-Version");
  if (version !== MODERN)
    throw new RpcError(-32022, "Unsupported protocol version", 400, { supported: [MODERN, ...LEGACY], requested: version });
  if (header("mcp-method") !== method) throw mismatch("Mcp-Method");
  if (method === "tools/call" && header("mcp-name") !== params.name) throw mismatch("Mcp-Name");
  if (!isObject(meta[`${META}clientCapabilities`])) throw new RpcError(-32602, "Missing clientCapabilities in _meta", 400);
}

function dispatch(method: string, params: Args, modern: boolean): Args {
  const cache = modern ? { ttlMs: 3_600_000, cacheScope: "public" } : {};
  switch (method) {
    case "tools/list":
      return { tools: toolList(), ...cache };
    case "tools/call":
      return callTool(params);
    case "server/discover":
      return { supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, ttlMs: 3_600_000, cacheScope: "public" };
  }
  if (!modern && method === "ping") return {};
  if (!modern && method === "initialize") {
    const asked = params.protocolVersion;
    if (typeof asked !== "string") throw new RpcError(-32602, '"protocolVersion" is required');
    return { protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER_INFO };
  }
  throw new RpcError(-32601, `Method not found: ${method}`, modern ? 404 : 200);
}

export async function handleMcp(req: Request): Promise<Response> {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  if (origin && URL.parse(origin)?.host !== host) return new Response(null, { status: 403 });

  let id: unknown = null;
  try {
    const message: unknown = await req.json().catch(() => {
      throw new RpcError(-32700, "Parse error", 400);
    });
    if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string")
      throw new RpcError(-32600, "Invalid request", 400);
    // Notifications (initialized, cancelled) need no work here.
    if (message.id === undefined) return new Response(null, { status: 202 });
    id = message.id;

    const params = message.params ?? {};
    if (!isObject(params)) throw new RpcError(-32602, '"params" must be an object');
    const meta = isObject(params._meta) ? params._meta : {};
    const modern = meta[`${META}protocolVersion`] !== undefined;
    if (modern) checkModern(req, message.method, params, meta);

    const result = dispatch(message.method, params, modern);
    return json({
      jsonrpc: "2.0", id,
      result: modern ? { resultType: "complete", ...result, _meta: { [`${META}serverInfo`]: SERVER_INFO } } : result,
    });
  } catch (e) {
    if (!(e instanceof RpcError)) console.error(e);
    const { code, message, status, data } = e instanceof RpcError ? e : new RpcError(-32603, "Internal error", 500);
    return json({ jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined && { data }) } }, status);
  }
}
