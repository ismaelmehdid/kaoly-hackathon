"use strict";
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const eur = (n) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(n);

const day = (iso) => new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

let state = null, agency = "idf", selTruck = null, selJob = null, customerId = null, rpcId = 0, drawn = "";
let truckOpen = false, openedAt = 0;
const openDetails = new Set();

function fail(message) {
  // a modal dialog covers the page: the message goes inside it
  (document.querySelector("dialog[open]") || document.body).append($("error"));
  $("error").textContent = message || "";
  $("error").hidden = !message;
}

async function http(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error?.message || data?.error || `${path}: HTTP ${res.status}`);
  return data;
}

// Every action with a tool goes through the MCP endpoint.
async function mcp(name, args) {
  const res = await fetch("mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
  });
  let raw = await res.text();
  if ((res.headers.get("content-type") || "").includes("event-stream")) raw = raw.split("\n").filter((l) => l.startsWith("data:")).pop().slice(5);
  const msg = JSON.parse(raw);
  if (msg.error) throw new Error(msg.error.message);
  if (msg.result.isError) throw new Error(msg.result.content?.map((c) => c.text).join(" ") || "Tool error");
  return msg.result.structuredContent;
}

async function act(button, fn) {
  if (button) button.disabled = true;
  try { fail(); await fn(); await refresh(); }
  catch (e) { fail(e.message); }
  finally { if (button) button.disabled = false; }
}

/* map */
const ACCENT = getComputedStyle(document.documentElement).getPropertyValue("--accent");
const VIEWS = { idf: [[48.86, 2.35], 10], lyon: [[45.76, 4.85], 11] };
const map = window.L && L.map("map", { zoomControl: false }).setView(...VIEWS.idf);
let markers, route;
if (map) {
  L.control.zoom({ position: "bottomright" }).addTo(map);
  map.attributionControl.setPrefix(false);
  // CARTO's dark tiles need an API key: these are the OpenStreetMap ones, darkened in sim.css
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  markers = L.layerGroup().addTo(map);
  route = L.layerGroup().addTo(map);
}
function showAgency(area) {
  if (agency !== area) map?.setView(...VIEWS[area]);
  agency = area;
  for (const a of ["idf", "lyon"]) $(`v-${a}`).setAttribute("aria-pressed", a === area);
}
for (const area of ["idf", "lyon"]) $(`v-${area}`).onclick = () => {
  showAgency(area);
  if (!state) return;
  if (state.trucks.find((t) => t.technicianId === selTruck)?.agency !== area) selTruck = selJob = null;
  truckOpen = false;
  render();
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
      html: `<div class="pin${t.working ? "" : " off"}${t.technicianId === selTruck ? " sel" : ""}"></div>`,
      iconSize: [12, 12],
      iconAnchor: [6 - ring * 15 * Math.cos(angle), 6 - ring * 15 * Math.sin(angle)],
    });
    L.marker([lat, lon], { icon, title: t.name, zIndexOffset: t.technicianId === selTruck ? 1000 : t.working ? 100 : 0 })
      .on("click", () => openTruck(t.technicianId))
      .addTo(markers);
  }
  const job = state.jobs.find((j) => j.id === selJob);
  const to = job && (job.position || job.customerPosition || job.plan.customer.position || job.plan.customer);
  const from = job && state.trucks.find((t) => t.technicianId === jobTech(job))?.position;
  if (from && to?.lat && to?.lon) {
    L.polyline([[from.lat, from.lon], [to.lat, to.lon]], { color: ACCENT, weight: 2 }).addTo(route);
    L.circleMarker([to.lat, to.lon], { radius: 6, color: ACCENT }).bindTooltip(esc(job.plan.customer.name)).addTo(route);
  }
}

/* 3D city */
let city = null;
function showView(view) {
  $("city").hidden = view !== "city";
  $("map").hidden = view !== "map";
  for (const v of ["city", "map"]) $(`v-${v}`).setAttribute("aria-pressed", v === view);
  resize();
}
function resize() {
  if (!$("map").hidden) map?.invalidateSize();
  if (!$("city").hidden) city?.resize();
}
function drawCity() {
  if (!city) return;
  city.setTrucks(state.trucks.filter((t) => t.agency === agency));
  const jobs = state.jobs.filter((j) => j.plan.customer.agency === agency);
  // while a request is being decided its store is already marked; no van is on the way yet
  const customer = deciding?.customer.agency === agency && deciding.customer;
  if (customer) jobs.push({ id: "JOB-9999", status: "scheduled", plan: { customer, partRefs: [] }, appointment: null });
  city.setJobs(jobs);
  city.select(selTruck);
  city.think(customer ? { customerId: customer.id, ref: deciding.partRefs?.[0], technicians: deciding.technicians } : null);
}
for (const v of ["city", "map"]) $(`v-${v}`).onclick = () => showView(v);
(async () => {
  $("city").hidden = false; // the city measures its container when it is created
  try {
    const { createCity } = await import("./city.js");
    city = createCity($("city"), { onSelect: openTruck, onHover: (id) => { hoverTruck = id; if (state) drawTruck(); } });
    $("views").hidden = false;
    showView("city");
    if (state) render();
  } catch (e) { // no module or no WebGL: the page stays on the map
    $("city").hidden = true;
    console.warn(`City view unavailable: ${e.message}`);
  }
})();

/* part pictures, drawn by the city from its 3D models */
const KINDS = ["REGUL", "ELECV", "COMP", "POMPE", "VEVAP", "JOINT", "CONTA", "SONDE", "VCOND", "FLUID"];
const partImage = (ref) => (typeof city?.partImage === "function" && city.partImage(ref)) || null;
const picture = (ref) => { const src = partImage(ref); return src ? `<img class="part" src="${esc(src)}" alt="">` : ""; };

// "Pompe de vidange Frigonord 100" and "Pompe de vidange Kalda 107" are both a "Pompe de vidange"
function kindName(names) {
  const [first, ...rest] = names.map((n) => n.split(" "));
  let i = 0;
  while (i < first.length && rest.every((w) => w[i] === first[i])) i++;
  return first.slice(0, i).join(" ") || names[0];
}

function drawParts() {
  const stock = state.trucks.flatMap((t) => t.stock);
  const html = KINDS.map((kind) => {
    const items = stock.filter((s) => s.ref.split("-")[0] === kind);
    const image = items.length && picture(items[0].ref);
    return image ? `<li>${image}${esc(kindName([...new Set(items.map((s) => s.name))]))}</li>` : "";
  }).join("");
  $("parts-open").hidden = !html;
  $("parts").innerHTML = html;
}

/* truck card */
function openTruck(technicianId) {
  const job = state.jobs.find((j) => j.id === selJob);
  if (job && jobTech(job) !== technicianId) selJob = null;
  selTruck = technicianId;
  truckOpen = true;
  openedAt = performance.now();
  setTall(false); // on a phone the tall sheet covers the card
  render();
}

function closeTruck() {
  if (!truckOpen) return;
  truckOpen = false;
  if (!selJob) selTruck = null;
  render();
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) closeTruck(); });
let downAt = [0, 0];
addEventListener("pointerdown", (e) => { downAt = [e.clientX, e.clientY]; }, true);
addEventListener("click", (e) => {
  const dragged = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5; // panning the view keeps the card
  // the click that opened the card also ends up here
  if (!dragged && performance.now() - openedAt > 300 && !e.target.closest("#truck")) closeTruck();
});

let hoverTruck = null; // van under the pointer in the city
function drawTruck() {
  const shown = truckOpen ? selTruck : hoverTruck;
  const t = state.trucks.find((x) => x.technicianId === shown);
  $("truck").hidden = !t;
  $("truck").style.pointerEvents = truckOpen ? "" : "none"; // a card under the pointer would end the hover that opened it
  if (!t) return;
  const scroll = $("truck").querySelector("ul")?.scrollTop || 0;
  $("truck").innerHTML = `<div><h2>${esc(t.name)}</h2>
    <p class="muted">${esc(t.level)} · ${t.working ? `${esc(t.jobsThatDay)} job${t.jobsThatDay === 1 ? "" : "s"}` : "off"} on ${day(state.date)}</p></div>
    <ul>${t.stock.map((s) => `<li><span>${esc(s.name)}<span class="ref">${esc(s.ref)}</span></span><span class="${s.quantity < s.kitTarget ? "low" : ""}">${esc(s.quantity)}/${esc(s.kitTarget)}</span></li>`).join("")}</ul>`;
  $("truck").querySelector("ul").scrollTop = scroll;
}

/* job cards */
const source = (s, label = s) => `<span class="src ${esc(s)}">${esc(label)}</span>`;

function jobCard(job) {
  const { plan, quote: q, appointment: a } = job;
  const tech = plan.technicians.find((t) => t.id === jobTech(job));
  const kept = plan.parts.filter((p) => plan.partRefs.includes(p.ref));
  const next = { scheduled: ["visit", "Visit done"], quoted: ["approve", "Approve quote"], approved: ["sign", "Customer signs"] }[job.status];
  return `<article class="card job${job.id === selJob ? " sel" : ""}" data-id="${esc(job.id)}">
    <button class="name">${esc(plan.customer.name)}</button>
    <p class="muted">${esc(job.text || job.request.symptom)}</p>
    <div class="facts">
      <div><button data-truck="${esc(jobTech(job))}">${esc(a?.technicianName || tech?.name)}</button>${a ? `<span>${day(a.date)}, ${esc(a.slot)}</span>` : ""}</div>
      ${kept.map((p) => `<div><span class="name-part">${picture(p.ref)}${esc(p.name)}</span>${source(p.source, p.source === "order" ? "simulated order" : p.source)}</div>`).join("")}
      ${q ? `<div class="total"><span>Quote, incl. VAT</span><span>${eur(q.totalInclVat)}</span></div>` : ""}
    </div>
    ${next ? `<button class="btn" data-do="${next[0]}">${next[1]}</button>` : `<p class="muted">Signed by ${esc(job.signedBy)}</p>`}
    <details${openDetails.has(job.id) ? " open" : ""}>
      <summary>Details</summary>
      <p class="muted">${esc(job.id)} · ${esc(job.request.priority)} · ${job.source === "cron" ? "feed" : esc(job.source)} · ${esc(plan.machine.type)} ${esc(plan.machine.brand)} ${esc(plan.machine.model)}</p>
      <h3>Likely parts</h3>
      <ul class="lines">${plan.parts.map((p) => `<li><span>${esc(p.name)}<span class="ref">${esc(p.ref)} · ${source(p.source)}</span></span><span>${Math.round(p.probability * 100)}%</span></li>`).join("")}</ul>
      ${job.orders.map((o) => `<h3>Simulated order</h3><ul class="lines"><li><span>${esc(o.quantity)} × ${esc(o.name)}<span class="ref">${esc(o.supplier)}</span></span><span>${day(o.expectedDate)}</span></li></ul>`).join("")}
      <h3>Why this technician</h3>
      <ul>${(tech?.reasons || []).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
      ${q ? `<h3>Quote</h3><ul class="lines">${q.lines.map((l) => `<li><span>${esc(l.quantity)} × ${esc(l.label)}</span><span>${l.included ? "included" : eur(l.total)}</span></li>`).join("")}
        <li><span>VAT</span><span>${eur(q.vat)}</span></li><li><span>Total incl. VAT</span><span>${eur(q.totalInclVat)}</span></li></ul>` : ""}
      <h3>Timeline</h3>
      <ol class="steps">${job.timeline.map((s) => `<li>${esc(s.step)} <span class="muted">${esc(s.detail)}</span></li>`).join("")}</ol>
    </details>
  </article>`;
}

// redrawing a card must not close its details
$("jobs").addEventListener("toggle", (e) => {
  openDetails[e.target.open ? "add" : "delete"](e.target.closest(".job").dataset.id);
}, true);

function askName(label) {
  $("ask-label").textContent = label;
  $("ask-name").value = "";
  $("ask").returnValue = "";
  $("ask").showModal();
  return new Promise((done) => $("ask").addEventListener("close", () => done($("ask").returnValue === "ok" && $("ask-name").value.trim()), { once: true }));
}

$("jobs").addEventListener("click", async (e) => {
  const card = e.target.closest(".job");
  if (!card || e.target.closest("details")) return;
  const jobId = card.dataset.id;
  const truck = e.target.closest("[data-truck]");
  if (truck) {
    select(state.jobs.find((j) => j.id === jobId));
    return openTruck(truck.dataset.truck);
  }
  const button = e.target.closest("[data-do]");
  if (!button) {
    select(state.jobs.find((j) => j.id === jobId));
    return render();
  }
  if (button.dataset.do === "visit") return act(button, () => mcp("complete_visit", { jobId }));
  const approving = button.dataset.do === "approve";
  const name = await askName(approving ? "Approved by" : "Signed by");
  if (name) act(button, () => (approving ? mcp("approve_quote", { jobId, by: name }) : mcp("sign_quote", { jobId, signer: name })));
});

function select(job) {
  if (!job) return;
  selJob = job.id;
  selTruck = jobTech(job);
  showAgency(job.plan.customer.agency);
  drawn = "";
}

/* render and refresh */
function render() {
  $("feed").textContent = `${state.feed.ingested}/${state.feed.total}`;
  $("poll").disabled = Boolean(deciding) || state.feed.ingested >= state.feed.total;
  drawMap();
  drawCity();
  drawParts();
  drawTruck();
  const jobs = [...state.jobs].sort((a, b) => b.id.localeCompare(a.id));
  const focused = document.activeElement?.closest(".job")?.dataset.id;
  $("jobs").innerHTML = jobs.map(jobCard).join("");
  if (focused) $("jobs").querySelector(`[data-id="${CSS.escape(focused)}"] .name`)?.focus({ preventScroll: true });
}

async function refresh() {
  const next = await http("api/state");
  const text = JSON.stringify(next);
  if (text === drawn) return;
  drawn = text;
  if (deciding) next.jobs = next.jobs.filter((j) => j.source !== "cron" || deciding.known.has(j.id)); // the new job appears when its steps have been shown
  state = next;
  render();
}

/* live decision: the server sends each step as soon as it is computed */
let deciding = null; // what is known so far about the request on screen
const took = (ms) => (ms < 1 ? "< 1 ms" : `${Math.round(ms).toLocaleString("en-US")} ms`);
const choice = (name, value, share, kept, note = "") => `<li class="choice${kept ? " kept" : ""}"><span class="name-part">${name}</span><span>${value}</span>${note && `<small>${note}</small>`}<span class="meter"><i style="width:${Math.max(1, Math.round(share * 100))}%"></i></span></li>`;
const STEPS = {
  received: {
    hold: 900,
    html: (s) => `<header><b>${esc(s.customer.name)}</b><button data-close aria-label="Close">✕</button></header><p class="muted">${esc(s.text)}</p>`,
  },
  parts: {
    wait: "The model reads the request", hold: 2200,
    html: (s, d) => `<h3>Part <span>${took(s.ms)}</span></h3>
      <p class="muted">The model read: ${esc([d.machine?.type, d.machine?.brand].filter(Boolean).join(", "))} and the customer's words</p>
      <ul>${s.parts.map((p) => choice(`${picture(p.ref)}<span>${esc(p.name)}</span>`, `${Math.round(p.probability * 100)}%`, p.probability, s.partRefs.includes(p.ref))).join("")}</ul>`,
  },
  technicians: {
    wait: "Comparing technicians", hold: 2800,
    html: (s) => `<h3>Technician <span>${took(s.ms)}</span></h3>
      <p class="muted">${s.technicians.length} at work on ${day(s.date)}, scored out of 100 on part in van, experience, distance and workload</p>
      <ul>${s.technicians.slice(0, 4).map((t, i) => choice(esc(t.name), esc(t.score), t.score / 100, i === 0, t.reasons.map(esc).join(" · "))).join("")}</ul>`,
  },
  stock: {
    wait: "Reserving the part", hold: 900,
    html: (s) => `<h3>Stock <span>${took(s.ms)}</span></h3>${s.stock.map((p) => `<p>${p.source === "order" ? `Simulated order, expected ${day(p.expectedDate)}` : `Reserved in the ${esc(p.source)}`}</p>`).join("")}`,
  },
  appointment: {
    wait: "Finding a free slot", hold: 1200,
    html: (s) => `<h3>Appointment <span>${took(s.ms)}</span></h3><p>${esc(s.appointment.technicianName)}, ${day(s.appointment.date)}, ${esc(s.appointment.slot)}</p>`,
  },
};

async function* lines(path) {
  const res = await fetch(path, { method: "POST" });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let text = "", end = false; !end;) {
    const chunk = await reader.read();
    end = chunk.done;
    text += chunk.value || "";
    const parts = text.split("\n");
    text = parts.pop();
    for (const part of parts) yield JSON.parse(part);
  }
}

// Shows the steps in order. Computing takes milliseconds, so each one stays on screen long enough to read; the times shown are the real ones.
async function decide() {
  const live = $("live"), names = Object.keys(STEPS);
  live.hidden = $("reset").disabled = true;
  let job = null;
  try {
    for await (const step of lines("api/poll/live")) {
      if (step.step === "error") throw new Error(step.error);
      if (step.step === "done") { job = step.job; live.insertAdjacentHTML("beforeend", `<p class="muted" style="margin-top:14px">Decided in ${took(step.ms)}. Shown slower so you can follow it.</p>`); break; }
      const view = STEPS[step.step];
      if (step.step === "received") {
        deciding = { customer: step.customer, machine: step.machine, known: new Set(state.jobs.map((j) => j.id)) };
        live.innerHTML = "";
        live.hidden = false;
        $("list").scrollTop = 0;
        document.body.classList.add("deciding");
        selJob = selTruck = null;
        truckOpen = false;
        showAgency(step.customer.agency);
      } else Object.assign(deciding, step);
      live.querySelector(".wait")?.remove();
      live.insertAdjacentHTML("beforeend", view.html(step, deciding));
      render();
      const next = STEPS[names[names.indexOf(step.step) + 1]];
      if (next) live.insertAdjacentHTML("beforeend", `<h3 class="wait">${next.wait}</h3>`);
      live.lastElementChild.scrollIntoView({ block: "nearest", behavior: "smooth" });
      await new Promise((done) => setTimeout(done, view.hold));
    }
  } finally {
    live.querySelector(".wait")?.remove();
    deciding = null;
    $("reset").disabled = false;
    document.body.classList.remove("deciding");
    drawn = "";
  }
  return job;
}
$("live").addEventListener("click", (e) => { if (e.target.closest("[data-close]") && !deciding) $("live").hidden = true; });

async function tick() {
  try { await refresh(); if ($("error").dataset.poll) { delete $("error").dataset.poll; fail(); } }
  catch (e) { $("error").dataset.poll = "1"; fail(`Server error: ${e.message}`); }
  setTimeout(tick, 2000);
}

$("poll").onclick = () => act($("poll"), async () => {
  // no MCP tool ingests the feed: the contract exposes it as POST api/poll
  select(await decide());
  await refresh();
  $("jobs").querySelector(".sel")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
});

$("reset").onclick = () => act($("reset"), async () => { await http("api/reset", {}); selJob = selTruck = null; truckOpen = false; $("live").hidden = true; openDetails.clear(); drawn = ""; });

const watcher = new ResizeObserver(resize);
for (const view of ["map", "city"]) watcher.observe($(view));
function setTall(tall) {
  document.body.classList.toggle("tall", tall);
  $("grip").setAttribute("aria-expanded", tall);
}
$("grip").onclick = () => setTall(!document.body.classList.contains("tall"));

/* install */
const mcpUrl = new URL("mcp", location.href).href;
const fill = (cls, value) => { for (const el of document.getElementsByClassName(cls)) el.textContent = value; };
fill("mcp-url", mcpUrl);
fill("mcp-command", `claude mcp add --transport http brevane-dispatch ${mcpUrl}`);
// opens Claude's own "Add custom connector" dialog, filled in
$("claude").href = `https://claude.ai/customize/connectors?${new URLSearchParams({ modal: "add-custom-connector", connectorName: "Brévane Dispatch", connectorUrl: mcpUrl })}`;

// embedded browsers block the clipboard API: copy from a selected field there
function copyBySelection(button, value) {
  const field = document.createElement("textarea");
  field.value = value;
  button.after(field); // inside the open dialog, where focus is allowed
  field.select();
  const done = document.execCommand("copy");
  field.remove();
  button.focus();
  return done;
}

async function copy(button, value) {
  const done = await navigator.clipboard?.writeText(value).then(() => true, () => false);
  if (!done && !copyBySelection(button, value)) return fail("Copy failed");
  fail();
  const label = button.textContent;
  button.textContent = "Copied";
  button.disabled = true;
  setTimeout(() => { button.textContent = label; button.disabled = false; }, 1500);
}
for (const b of document.querySelectorAll("[data-copy]")) b.onclick = () => copy(b, document.querySelector(`.${b.dataset.copy}`).textContent);
let setup = ""; // loaded before the click: Safari allows a copy only straight after one
for (const b of document.querySelectorAll("[data-agent]")) b.onclick = async () => {
  fail();
  $(b.dataset.agent).showModal();
  if (b.dataset.agent !== "code" || setup) return;
  $("setup").disabled = true;
  try {
    const res = await fetch("install");
    if (!res.ok) throw new Error(`install: HTTP ${res.status}`);
    setup = await res.text();
    $("setup").disabled = false;
  } catch (e) { fail(e.message); }
};
$("setup").onclick = () => copy($("setup"), setup);

/* new request */
$("add").onclick = () => { fail(); $("new").showModal(); };
$("cancel").onclick = () => $("new").close();
for (const id of ["new", "ask", "chatgpt", "code"]) $(id).addEventListener("close", () => document.body.append($("error")));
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
      $("hits").innerHTML = out.customers.map((c) => `<li><button type="button" data-id="${esc(c.id)}">${esc(c.name)} <span class="muted">${esc(c.city)}</span></button></li>`).join("") || "<li class='muted'>No match.</li>";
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
    $("form").reset();
    customerId = null;
    $("machine").innerHTML = "";
    $("machine").disabled = true;
    $("new").close();
  });
};

tick();
