"use strict";
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const eur = (n) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(n);

let state = null, selTruck = null, selJob = null, customerId = null, rpcId = 0, drawn = "";

function fail(message) {
  $("error").textContent = message || "";
  $("error").hidden = !message;
}

function log(name, start, ok) {
  const li = document.createElement("li");
  li.className = ok ? "" : "bad";
  li.textContent = `${name} · ${Math.round(performance.now() - start)} ms · ${ok ? "ok" : "error"}`;
  $("log").prepend(li);
  while ($("log").children.length > 8) $("log").lastChild.remove();
}

async function http(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error?.message || data?.error || `${path}: HTTP ${res.status}`);
  return data;
}

// Every action with a tool goes through the MCP endpoint.
async function mcp(name, args) {
  const start = performance.now();
  try {
    const res = await fetch("mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
    });
    let raw = await res.text();
    if ((res.headers.get("content-type") || "").includes("event-stream")) raw = raw.split("\n").filter((l) => l.startsWith("data:")).pop().slice(5);
    const msg = JSON.parse(raw);
    if (msg.error) throw new Error(msg.error.message);
    const result = msg.result;
    if (result.isError) throw new Error(result.content?.map((c) => c.text).join(" ") || "Tool error");
    log(name, start, true);
    return result.structuredContent;
  } catch (e) {
    log(name, start, false);
    throw e;
  }
}

async function act(button, fn) {
  if (button) button.disabled = true;
  try { fail(); await fn(); await refresh(); }
  catch (e) { fail(e.message); }
  finally { if (button) button.disabled = false; }
}

/* map */
const VIEWS = { idf: [[48.86, 2.35], 10], lyon: [[45.76, 4.85], 11] };
const map = window.L && L.map("map").setView(...VIEWS.idf);
let markers, route;
if (map) {
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap contributors" }).addTo(map);
  markers = L.layerGroup().addTo(map);
  route = L.layerGroup().addTo(map);
}
for (const area of ["idf", "lyon"]) $(`v-${area}`).onclick = () => {
  map?.setView(...VIEWS[area]);
  for (const a of ["idf", "lyon"]) $(`v-${a}`).setAttribute("aria-pressed", a === area);
};

const jobTech = (job) => job.appointment?.technicianId || job.plan.technicianId;

function drawMap() {
  if (!map) return;
  markers.clearLayers();
  route.clearLayers();
  const seen = {};
  for (const t of state.trucks) {
    const { lat, lon } = t.position;
    const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    // trucks sharing a spot are laid out on rings, in screen pixels
    let i = (seen[key] = (seen[key] ?? -1) + 1), ring = 0, size = 1;
    while (i >= size) { i -= size; ring++; size = ring * 8; }
    const angle = (2 * Math.PI * i) / size;
    // the selected truck sits on its true position, where the route line starts
    if (t.technicianId === selTruck) ring = 0;
    const icon = L.divIcon({
      className: "",
      html: `<div class="truck${t.working ? "" : " off"}${t.technicianId === selTruck ? " sel" : ""}"></div>`,
      iconSize: [16, 16],
      iconAnchor: [8 - ring * 18 * Math.cos(angle), 8 - ring * 18 * Math.sin(angle)],
    });
    L.marker([lat, lon], { icon, title: t.name, zIndexOffset: t.technicianId === selTruck ? 1000 : t.working ? 100 : 0 })
      .on("click", () => { selTruck = t.technicianId; selJob = null; render(); })
      .addTo(markers);
  }
  const job = state.jobs.find((j) => j.id === selJob);
  const to = job && (job.position || job.customerPosition || job.plan.customer.position || job.plan.customer);
  const from = job && state.trucks.find((t) => t.technicianId === jobTech(job))?.position;
  if (from && to?.lat && to?.lon) {
    L.polyline([[from.lat, from.lon], [to.lat, to.lon]], { color: "#e8710a", weight: 3 }).addTo(route);
    L.circleMarker([to.lat, to.lon], { radius: 7, color: "#e8710a" }).bindTooltip(esc(job.plan.customer.name)).addTo(route);
  }
}

/* truck panel */
function drawTruck() {
  const t = state.trucks.find((x) => x.technicianId === selTruck);
  if (!t) return void ($("truck").innerHTML = `<h2>Truck</h2><p class="muted">No truck selected.</p>`);
  const jobs = state.jobs.filter((j) => jobTech(j) === t.technicianId);
  $("truck").innerHTML = `<h2>${esc(t.name)} <small>${esc(t.technicianId)} · ${esc(t.level)} · ${t.agency === "lyon" ? "Lyon" : "Paris/IDF"}${t.working ? "" : ` · not working on ${esc(state.date)}`}</small></h2>
    <p>Jobs on ${esc(state.date)}: ${esc(t.jobsThatDay)}. Created this session: ${jobs.map((j) => esc(j.id)).join(", ") || "none"}</p>
    <div class="scroll"><table><tr><th>Ref</th><th>Part</th><th class="n">Qty / kit</th></tr>
    ${t.stock.map((s) => `<tr class="${s.quantity < s.kitTarget ? "low" : ""}"><td>${esc(s.ref)}</td><td>${esc(s.name)}</td><td class="n">${esc(s.quantity)} / ${esc(s.kitTarget)}</td></tr>`).join("")}
    </table></div>`;
}

/* job cards */
function jobCard(job) {
  const { plan } = job;
  const tech = plan.technicians.find((t) => t.id === jobTech(job));
  const a = job.appointment;
  const q = job.quote;
  const next = { scheduled: ["visit", "Visit done"], quoted: ["approve", "Approve quote"], approved: ["sign", "Customer signs"] }[job.status];
  return `<article class="job${job.id === selJob ? " sel" : ""}" data-id="${esc(job.id)}" tabindex="0">
    <div class="row"><h2>${esc(job.id)} · ${esc(plan.customer.name)}</h2><span class="pill">${esc(job.status)}</span></div>
    <div class="muted">${esc(job.request.priority)} · ${esc(job.source)} · ${esc(plan.machine.type)} ${esc(plan.machine.brand)} ${esc(plan.machine.model)}</div>
    <blockquote>« ${esc(job.text || job.request.symptom)} »</blockquote>
    <h3>Predicted parts</h3>
    <table>${plan.parts.map((p) => `<tr><td>${esc(p.ref)}</td><td>${esc(p.name)}</td><td class="n">${Math.round(p.probability * 100)}%</td><td><span class="pill ${esc(p.source)}">${esc(p.source)}</span></td></tr>`).join("")}</table>
    <h3>Technician: ${esc(a?.technicianName || tech?.name)}</h3>
    <ul>${(tech?.reasons || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    ${job.orders.map((o) => `<p><span class="pill order">simulated</span> Order ${esc(o.id)}: ${esc(o.quantity)} × ${esc(o.ref)} ${esc(o.name)}, ${esc(o.supplier)}, expected ${esc(o.expectedDate)}</p>`).join("")}
    ${a ? `<p><b>Appointment</b> ${esc(a.date)} ${esc(a.slot)} · ${esc(a.estimatedMinutes)} min${a.waitsForOrder ? " · waits for the order" : ""}</p>` : ""}
    ${q ? `<h3>Quote</h3><table>${q.lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="n">${esc(l.quantity)} × ${eur(l.unitPrice)}</td><td class="n">${l.included ? "included" : eur(l.total)}</td></tr>`).join("")}
      <tr><td colspan="2">Total excl. VAT</td><td class="n">${eur(q.totalExclVat)}</td></tr><tr><td colspan="2">VAT</td><td class="n">${eur(q.vat)}</td></tr><tr><th colspan="2">Total incl. VAT</th><th class="n">${eur(q.totalInclVat)}</th></tr></table>` : ""}
    ${job.approvedBy ? `<p>Approved by ${esc(job.approvedBy)}${job.signedBy ? `, signed by ${esc(job.signedBy)}` : ""}</p>` : ""}
    <h3>Timeline</h3>
    <ol>${job.timeline.map((s) => `<li><b>${esc(s.step)}</b> ${esc(s.detail)}</li>`).join("")}</ol>
    ${next ? `<button data-do="${next[0]}">${next[1]}</button>` : ""}
  </article>`;
}

function askName(label) {
  $("ask-label").textContent = label;
  $("ask-name").value = "";
  $("ask").returnValue = "";
  $("ask").showModal();
  return new Promise((done) => $("ask").addEventListener("close", () => done($("ask").returnValue === "ok" && $("ask-name").value.trim()), { once: true }));
}

$("jobs").addEventListener("click", async (e) => {
  const card = e.target.closest(".job");
  if (!card) return;
  const jobId = card.dataset.id;
  const button = e.target.closest("[data-do]");
  if (!button) {
    select(state.jobs.find((j) => j.id === jobId));
    return render();
  }
  if (button.dataset.do === "visit") return act(button, () => mcp("complete_visit", { jobId }));
  const approving = button.dataset.do === "approve";
  const name = await askName(approving ? "Approved by" : "Customer's signature (name)");
  if (name) act(button, () => (approving ? mcp("approve_quote", { jobId, by: name }) : mcp("sign_quote", { jobId, signer: name })));
});

function select(job) {
  if (!job) return;
  selJob = job.id;
  selTruck = jobTech(job);
  $(`v-${job.plan.customer.agency}`).click();
  drawn = "";
}

/* render and refresh */
// State.model.measured is nested for the fine-tuned model, flat for the naive Bayes fallback
function modelLine({ name, baseModel, measured = {}, unavailable }) {
  const exact = measured.model?.exactReference ?? measured;
  const figures = [
    ["exact part in top 3", exact.top3],
    ["first", exact.top1],
    ["right kind of part in top 3", measured.model?.partFamily?.top3],
  ].filter(([, v]) => typeof v === "number").map(([label, v]) => `${label}: ${(v * 100).toFixed(1)}%`);
  const on = [measured.testJobs?.toLocaleString("en-US"), measured.measuredOn].filter(Boolean).join(" ");
  const short = baseModel ? baseModel.split("/").pop() + (/lora/i.test(name) ? " + LoRA" : "") : name;
  return [`Model: ${short}`, ...figures, (on || measured.on) && `measured on ${on || measured.on}`, unavailable && "fine-tuned model failed to load"].filter(Boolean).join(" · ");
}

function render() {
  const m = state.model;
  $("model").textContent = modelLine(m);
  $("meta").textContent = `${state.date} · state resets when the server restarts`;
  $("feed").textContent = `${state.feed.ingested} of ${state.feed.total} ingested`;
  $("poll").disabled = state.feed.ingested >= state.feed.total;
  drawMap();
  drawTruck();
  const jobs = [...state.jobs].sort((a, b) => b.id.localeCompare(a.id));
  $("jobs").innerHTML = jobs.map(jobCard).join("") || `<div class="box muted">No jobs yet. Take a request from the feed or send a new one.</div>`;
}

async function refresh() {
  const next = await http("api/state");
  const text = JSON.stringify(next);
  if (text === drawn) return;
  drawn = text;
  state = next;
  render();
}

async function tick() {
  try { await refresh(); if ($("error").dataset.poll) { delete $("error").dataset.poll; fail(); } }
  catch (e) { $("error").dataset.poll = "1"; fail(`Cannot read state: ${e.message}`); }
  setTimeout(tick, 2000);
}

$("poll").onclick = () => act($("poll"), async () => {
  // no MCP tool ingests the feed: the contract exposes it as POST api/poll
  const start = performance.now();
  try {
    const { ingested } = await http("api/poll", { limit: 1 });
    log("POST api/poll (HTTP)", start, true);
    select(ingested[0]);
  } catch (e) {
    log("POST api/poll (HTTP)", start, false);
    throw e;
  }
});

$("reset").onclick = () => act($("reset"), async () => { await http("api/reset", {}); selJob = selTruck = null; drawn = ""; });

/* new request */
let searchTimer;
$("q").oninput = () => {
  clearTimeout(searchTimer);
  customerId = null;
  $("send").disabled = $("machine").disabled = true;
  $("machine").innerHTML = "";
  const query = $("q").value.trim();
  if (query.length < 2) return void ($("hits").innerHTML = "");
  searchTimer = setTimeout(async () => {
    try {
      const out = await mcp("search_customers", { query, limit: 8 });
      if (query !== $("q").value.trim()) return;
      $("hits").innerHTML = out.customers.map((c) => `<li><button type="button" data-id="${esc(c.id)}">${esc(c.name)} · ${esc(c.city)} (${esc(c.id)})</button></li>`).join("") || "<li class='muted'>No match.</li>";
    } catch (e) { fail(e.message); }
  }, 300);
};

$("hits").onclick = async (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  try {
    fail();
    const c = await mcp("get_customer", { customerId: button.dataset.id });
    customerId = c.id;
    $("q").value = c.name;
    $("hits").innerHTML = "";
    $("machine").innerHTML = c.machines.map((m) => `<option value="${esc(m.id)}">${esc(m.type)} · ${esc(m.brand)} ${esc(m.model)} · ${esc(m.location)}</option>`).join("");
    $("send").disabled = $("machine").disabled = !c.machines.length;
  } catch (err) { fail(err.message); }
};

$("form").onsubmit = (e) => {
  e.preventDefault();
  const text = $("text").value.trim();
  if (!customerId || !text) return;
  act($("send"), async () => {
    const job = await mcp("dispatch_request", { source: "manual", customerId, machineId: $("machine").value, text, priority: $("priority").value });
    select(job);
    $("text").value = "";
  });
};

tick();
