// Run: node --experimental-strip-types scripts/mcp-check.mjs
import assert from "node:assert/strict";
import * as customers from "../app/api/customers/route.ts";
import * as customer from "../app/api/customers/[id]/route.ts";
import * as requests from "../app/api/requests/route.ts";
import * as plan from "../app/api/plan/route.ts";
import * as mcp from "../app/api/mcp/route.ts";
import * as telegram from "../app/api/telegram/route.ts";

const BASE = "http://check.invalid";
let passed = 0, notReady = 0, failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log("ok       ", name);
  } catch (e) {
    if (e.notReady) { notReady++; console.log("NOT READY", name, "(lib/core is still a stub)"); }
    else { failed++; console.log("FAIL     ", name, "\n", e.message); }
  }
}

async function read(response, status = 200) {
  const text = await response.text();
  if (/"not ready"|^not ready$|\\"not ready|"text":"not ready"/.test(text)) throw Object.assign(new Error("not ready"), { notReady: true });
  assert.equal(response.status, status, `status ${response.status}, body ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const get = (path) => new Request(BASE + path);
const post = (path, body, headers = {}) => new Request(BASE + path, {
  method: "POST", headers: { "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const rpc = (method, params, headers) => mcp.POST(post("/api/mcp", { jsonrpc: "2.0", id: 1, method, params }, headers));
const byId = (id, query = "") => customer.GET(get(`/api/customers/${id}${query}`), { params: Promise.resolve({ id }) });
const jobOf = (open) => ({
  customerId: open.customerId, machineId: open.machineId, priority: open.priority, date: open.date,
  symptom: "Le frigo ne descend plus en température",
});
// A syntactically valid body for checks that never reach real data.
const SHAPE = { customerId: "x", machineId: "x", symptom: "x", priority: "P1", date: "2026-12-01" };

let open;
await check("GET /api/requests", async () => {
  const list = await read(await requests.GET());
  assert.ok(list.length > 0);
  for (const k of ["id", "date", "customerId", "machineId", "priority", "assignedTechnicianId"]) assert.ok(list[0][k], k);
  open = list[0];
});
const needOpen = () => {
  if (!open) throw Object.assign(new Error("not ready"), { notReady: true });
  return open;
};

await check("GET /api/customers?q=", async () => {
  const hits = await read(await customers.GET(get(`/api/customers?q=${encodeURIComponent(needOpen().customerName)}`)));
  assert.ok(hits.length >= 1 && hits.length <= 10);
  assert.ok(hits.some((h) => h.id === open.customerId));
});
await check("GET /api/customers without q is empty", async () => {
  assert.deepEqual(await read(await customers.GET(get("/api/customers"))), []);
});
await check("GET /api/customers/[id]", async () => {
  const found = await read(await byId(needOpen().customerId, `?date=${open.date}`));
  assert.ok(found.machines.some((m) => m.id === open.machineId));
});
await check("GET unknown customer is 404", async () => {
  assert.ok((await read(await byId("CLI-00000000"), 404)).error);
});
await check("GET customer with bad date is 400", async () => {
  await read(await byId("x", "?date=tomorrow"), 400);
});
await check("POST /api/plan", async () => {
  const job = await read(await plan.POST(post("/api/plan", { request: jobOf(needOpen()) })));
  assert.ok(job.parts.length && job.technicians.length && job.technicianId && job.quote.lines.length);
});
await check("POST /api/plan rejects bad input with 400", async () => {
  for (const body of ["{", {}, { request: { ...SHAPE, date: "2026-12-06" } }, { request: { ...SHAPE, priority: "P4" } },
    { request: { ...SHAPE, symptom: " " } }, { request: SHAPE, partRefs: "PC-1" }])
    assert.ok((await read(await plan.POST(post("/api/plan", body)), 400)).error);
});
await check("POST /api/plan unknown machine is 400 or 404", async () => {
  const response = await plan.POST(post("/api/plan", { request: SHAPE }));
  if (response.status !== 400) await read(response, 404);
  else await read(response, 400);
});

await check("MCP initialize echoes the version", async () => {
  const { result } = await read(await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "1" } }));
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.deepEqual(result.capabilities, { tools: {} });
  assert.ok(result.serverInfo.name && result.serverInfo.version);
});
await check("MCP notification, ping, errors, GET, Origin", async () => {
  const note = await mcp.POST(post("/api/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }));
  assert.equal(note.status, 202);
  assert.equal(await note.text(), "");
  assert.deepEqual((await read(await rpc("ping"))).result, {});
  assert.equal((await read(await rpc("nope"))).error.code, -32601);
  assert.equal((await read(await rpc("tools/call", { name: "nope" }))).error.code, -32602);
  assert.equal((await read(await mcp.POST(post("/api/mcp", "{")), 400)).error.code, -32700);
  assert.equal(mcp.GET().status, 405);
  assert.equal((await rpc("ping", {}, { origin: "https://evil.invalid" })).status, 403);
});
await check("MCP tools/list", async () => {
  const { result } = await read(await rpc("tools/list"));
  assert.deepEqual(result.tools.map((t) => t.name), ["search_customers", "get_customer", "list_open_requests",
    "suggest_parts", "rank_technicians", "build_quote", "plan_job"]);
  for (const t of result.tools) assert.ok(t.description && t.inputSchema.type === "object" && !("run" in t));
});
await check("MCP 2026-07-28 request, discover and header checks", async () => {
  const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const headers = { "mcp-protocol-version": "2026-07-28", "mcp-method": "server/discover" };
  const { result } = await read(await rpc("server/discover", { _meta }, headers));
  assert.equal(result.resultType, "complete");
  assert.ok(result.supportedVersions.includes("2026-07-28") && result.ttlMs && result.cacheScope);
  assert.equal((await read(await rpc("tools/list", { _meta }, headers), 400)).error.code, -32020);
});
await check("MCP bad tool arguments give isError", async () => {
  const { result } = await read(await rpc("tools/call", { name: "plan_job", arguments: {} }));
  assert.equal(result.isError, true);
});
await check("MCP tools/call plan_job on a real open request", async () => {
  const { result } = await read(await rpc("tools/call", { name: "plan_job", arguments: jobOf(needOpen()) }));
  assert.equal(result.isError, false, result.content[0].text);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(result.structuredContent.machine.id, open.machineId);
});
await check("MCP every other tool", async () => {
  const job = jobOf(needOpen());
  const call = async (name, args) => {
    const { result } = await read(await rpc("tools/call", { name, arguments: args }));
    assert.equal(result.isError, false, `${name}: ${result.content[0].text}`);
    return result.structuredContent;
  };
  await call("search_customers", { query: open.customerName });
  await call("get_customer", { customerId: open.customerId });
  await call("list_open_requests", {});
  const { parts } = await call("suggest_parts", { machineId: job.machineId, symptom: job.symptom });
  assert.ok((await call("rank_technicians", job)).technicians.length);
  assert.ok((await call("build_quote", { machineId: job.machineId, date: job.date, partRefs: [parts[0].ref] })).quote);
});

await check("Telegram adapter passes query, body and status through", async () => {
  const update = { message: { chat: { id: 1 }, text: "/start" } };
  const { messages } = await read(await telegram.POST(post("/api/telegram?simulate=1", update)));
  assert.equal(messages[0].method, "sendMessage");
  if (!process.env.TELEGRAM_BOT_TOKEN) assert.deepEqual(await read(await telegram.GET(get("/api/telegram"))), { configured: false });
});

console.log(`\n${passed} passed, ${notReady} waiting for lib/core, ${failed} failed`);
process.exit(failed ? 1 : notReady ? 2 : 0);
