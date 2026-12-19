const $ = (id) => document.getElementById(id);
const KEY = "winter-plan-v1";
// The data ends in November 2026, so October and November are those of 2027.
const PLAN_MONTHS = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-10", "2027-11"];
const KIND = { preventive: "Preventive visit", leak_check: "Leak check" };
const AGENCIES = ["Paris", "Lyon"];

const monthName = (m, year = true) =>
  new Date(`${m}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", ...(year && { year: "numeric" }), timeZone: "UTC" });
const num = (n) => Math.round(n).toLocaleString("en-GB");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const duration = (min) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;

async function load(name) {
  const response = await fetch(`/data/winter/${name}.json`);
  if (!response.ok) throw new Error(`${name}.json: ${response.status}`);
  return response.json();
}

let items = [];
let occupancy;
let plan = {};

function readPlan() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) ?? {};
    const ids = new Set(items.map((i) => i.id));
    return Object.fromEntries(Object.entries(saved).filter(([id, m]) => ids.has(id) && PLAN_MONTHS.includes(m)));
  } catch {
    return {};
  }
}

function savePlan() {
  try {
    localStorage.setItem(KEY, JSON.stringify(plan));
  } catch {
    $("count").textContent = "Plan not saved: browser storage is blocked.";
  }
  renderMonths();
}

function renderStats(summary) {
  const { summer, p1_wait: wait } = summary;
  const stat = (value, label, claim, title) => `<div class="card stat" title="${esc(title)}">
    <div class="value">${value}</div><div class="label">${label}</div><span class="claim ${claim}">${claim}</span></div>`;
  $("stats").innerHTML =
    stat(`${num(summer.hours)} h`, `${summer.visits} planned visits, Paris, Jul–Aug 2026`, "proven", `${summer.definition} Driving and on-site time.`) +
    stat(`${num(wait.summer_median_hours)} h`, "Median P1 wait, Paris, Jul–Aug", "measured", `${wait.note} ${wait.summer_visits} visits.`) +
    stat(`${num(wait.rest_median_hours)} h`, "Median P1 wait, Paris, other months", "measured", `${wait.rest_visits} visits. ${wait.excluded_start_before_request} visits that start before their request are excluded.`) +
    stat(`${num(summary.august_leave_pct)}%`, "Paris technician days on leave, August", "measured", "From the technician roster.");
}

function chart(name, agency) {
  const W = 480, H = 200, left = 34, top = 16, bottom = 22, max = 125;
  const y = (pct) => top + (H - top - bottom) * (1 - pct / max);
  const step = (W - left) / 12;
  const bars = { rects: "", labels: "" };
  agency.months.forEach((m, i) => {
    const summer = ["07", "08"].includes(m.month.slice(5));
    const x = left + i * step + 4;
    bars.rects += `<g><title>${monthName(m.month)}: ${num(m.hours)} h of ${num(m.capacity_hours)} h</title>
      <rect class="bar${summer ? " summer" : ""}" x="${x}" y="${y(m.occupancy_pct)}" width="${step - 8}" height="${y(0) - y(m.occupancy_pct)}" rx="2"/></g>`;
    bars.labels += `<text class="val" x="${x + step / 2 - 4}" y="${y(m.occupancy_pct) - 4}" text-anchor="middle">${num(m.occupancy_pct)}</text>
      <text x="${x + step / 2 - 4}" y="${H - 6}" text-anchor="middle">${monthName(m.month, false)}</text>`;
  });
  const values = agency.months.map((m) => `${monthName(m.month)} ${num(m.occupancy_pct)}%`).join(", ");
  return `<div class="card"><div class="head"><strong>${name}</strong><span class="muted small">average ${num(agency.average_pct)}% · ${esc(agency.basis)}</span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${name} occupancy: ${values}">
      ${bars.rects}<line class="limit" x1="${left}" x2="${W}" y1="${y(100)}" y2="${y(100)}"/>${bars.labels}
      <text x="0" y="${y(100) + 4}">100%</text><text x="0" y="${y(0) + 4}">0%</text></svg></div>`;
}

function renderMonths() {
  const used = {};
  for (const i of items) if (plan[i.id]) used[plan[i.id] + i.agency] = (used[plan[i.id] + i.agency] ?? 0) + i.minutes / 60;
  $("months").innerHTML = PLAN_MONTHS.map((m) => `<div class="month"><strong>${monthName(m)}</strong>${AGENCIES.map((a) => {
    const spare = occupancy.agencies[a].months.find((x) => x.month.slice(5) === m.slice(5)).spare_hours;
    const hours = used[m + a] ?? 0;
    return `<div><span>${a}</span><span>${num(hours)} / ${num(spare)} h</span></div>
      <progress max="${spare}" value="${Math.min(hours, spare)}" aria-label="${a}, ${monthName(m)}"></progress>`;
  }).join("")}</div>`).join("");
  const assigned = Object.keys(plan).length;
  $("export").textContent = `Export CSV (${assigned})`;
  $("export").disabled = $("clear").disabled = assigned === 0;
}

function shown() {
  const words = $("q").value.toLowerCase().split(/\s+/).filter(Boolean);
  const [agency, kind, status] = [$("agency").value, $("kind").value, $("status").value];
  return items.filter((i) => (!agency || i.agency === agency) && (!kind || i.kind === kind)
    && (!status || (status === "none" ? !plan[i.id] : plan[i.id] === status))
    && words.every((w) => i.search.includes(w)));
}

const monthOptions = (selected) => PLAN_MONTHS.map((m) => `<option value="${m}"${m === selected ? " selected" : ""}>${monthName(m)}</option>`).join("");

function renderRows() {
  const rows = shown();
  $("count").textContent = `${rows.length} of ${items.length} jobs · ${num(rows.reduce((s, i) => s + i.minutes, 0) / 60)} h`;
  $("apply").disabled = rows.length === 0;
  $("rows").innerHTML = rows.map((i) => `<tr>
    <td class="wrap">${esc(i.customer)}</td><td>${esc(i.city)}</td><td>${KIND[i.kind]}</td><td class="wrap">${esc(i.machine)}</td>
    <td><span class="mono">${esc(i.contract)}</span><br><span class="muted small">${esc(i.plan)}</span></td>
    <td>${i.last ?? "No record"}${i.scheduled ? `<br><span class="muted small">Booked ${i.scheduled}</span>` : ""}</td>
    <td class="num">${duration(i.minutes)}</td>
    <td><select data-id="${esc(i.id)}" aria-label="Month for ${esc(i.customer)}"><option value="">–</option>${monthOptions(plan[i.id])}</select></td></tr>`).join("")
    || `<tr><td colspan="8" class="muted">No job matches.</td></tr>`;
}

function exportCsv() {
  const cell = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const head = ["month", "agency", "customer_id", "customer", "city", "work", "machine", "contract", "plan", "last_done", "booked", "estimated_minutes"];
  const rows = items.filter((i) => plan[i.id])
    .sort((a, b) => plan[a.id].localeCompare(plan[b.id]) || a.agency.localeCompare(b.agency))
    .map((i) => [plan[i.id], i.agency, i.client_ref, i.customer, i.city, KIND[i.kind], i.machine, i.contract, i.plan, i.last, i.scheduled, i.minutes]);
  const csv = "\ufeff" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  link.download = "winter-plan.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function start() {
  const [summary, occ, work] = await Promise.all(["summary", "occupancy", "work"].map(load));
  occupancy = occ;
  items = work.items.map((i) => ({ ...i, search: [i.customer, i.city, i.machine, i.contract, i.client_ref].join(" ").toLowerCase() }));
  plan = readPlan();

  renderStats(summary);
  $("charts").innerHTML = AGENCIES.map((a) => chart(a, occ.agencies[a])).join("");
  const t = work.totals;
  $("owed").textContent = `${t.preventive_visits} preventive visits, ${t.leak_checks} overdue leak checks, about ${num(t.hours)} h`;
  const unknown = t.contract_machines_with_unknown_charge;
  $("basis").textContent = `Assigned / spare hours. Spare = same month last season. Lyon: driving not recorded, so real spare time is lower. `
    + `Refrigerant charge unknown on ${unknown.Lyon} Lyon and ${unknown.Paris} Paris contract machines: not listed.`;
  $("status").innerHTML = `<option value="">All months</option><option value="none">Not assigned</option>${monthOptions()}`;
  $("bulk").innerHTML = monthOptions();
  renderMonths();
  renderRows();

  for (const id of ["q", "agency", "kind", "status"]) $(id).addEventListener("input", renderRows);
  $("rows").addEventListener("change", (event) => {
    const { id } = event.target.dataset;
    if (event.target.value) plan[id] = event.target.value;
    else delete plan[id];
    savePlan();
  });
  $("apply").addEventListener("click", () => {
    for (const i of shown()) plan[i.id] = $("bulk").value;
    renderRows();
    savePlan();
  });
  $("clear").addEventListener("click", () => {
    if (!confirm(`Remove the month from ${Object.keys(plan).length} jobs?`)) return;
    plan = {};
    renderRows();
    savePlan();
  });
  $("export").addEventListener("click", exportCsv);
}

start().catch((error) => {
  $("stats").innerHTML = `<div class="card" role="alert">Data could not be loaded. ${esc(error.message)}</div>`;
});
