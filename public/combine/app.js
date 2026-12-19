const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const num = (n) => n.toLocaleString("en-GB");
const hm = (m) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
const clock = (text) => { const [h, m] = text.split(":").map(Number); return h * 60 + m; };
const day = (iso) => new Date(`${iso}T12:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const fullDay = (iso) => new Date(`${iso}T12:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const load = async (name) => {
  const res = await fetch(`/data/combine/${name}.json`);
  if (!res.ok) throw new Error(`${name}.json: ${res.status}`);
  return res.json();
};
const [replay, data] = await Promise.all([load("replay"), load("due")]).catch((err) => {
  $("stats").innerHTML = `<p role="alert">Data did not load. ${esc(err.message)}</p>`;
  throw err;
});

const KIND = { breakdown: "Breakdown", return: "Return visit", preventive: "Preventive visit", leak: "Leak check", scheduled: "Preventive visit" };
const SLOTS = ["08:00-10:00", "10:00-12:00", "13:30-15:30", "15:30-17:30"];
const DAY_END = 18 * 60;
const items = new Map(Object.values(data.customers).flatMap((c) => c.due).map((d) => [d.id, d]));
const techs = new Map(data.techs.map((t) => [t.id, t]));

// --- Plan: the recorded schedule plus what the dispatcher did, kept in this browser ---
const KEY = "one-visit-combine-v1";
const empty = () => ({ jobs: [], added: {} });
let plan = empty();
try {
  const saved = JSON.parse(localStorage.getItem(KEY));
  if (saved && Array.isArray(saved.jobs) && saved.added && typeof saved.added === "object") plan = saved;
} catch { /* unreadable plan: start from the recorded schedule */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(plan)); } catch { /* private mode: plan lasts until reload */ } };

const taken = () => new Set(Object.values(plan.added).flat());
const allJobs = () => { const used = taken(); return [...data.schedule, ...plan.jobs].filter((j) => !used.has(j.id)); };
const addedTo = (job) => (plan.added[job.id] ?? []).map((id) => items.get(id)).filter(Boolean);
const driveOf = (agency) => data.minutes[agency].drive ?? 0;
const onSite = (job) => job.min + addedTo(job).reduce((sum, d) => sum + d.min, 0);
const length = (job) => driveOf(data.customers[job.customer].agency) + onSite(job);
const dayJobs = (tech, date) => allJobs().filter((j) => j.tech === tech && j.date === date).sort((a, b) => a.slot.localeCompare(b.slot));
const dayMin = (tech, date) => dayJobs(tech, date).reduce((sum, j) => sum + length(j), 0);

function dueFor(job) {
  const limit = new Date(`${job.date}T12:00Z`);
  limit.setUTCDate(limit.getUTCDate() + data.window_days);
  const last = limit.toISOString().slice(0, 10);
  const used = taken();
  return data.customers[job.customer].due.filter((d) => d.id !== job.id && !used.has(d.id) && !plan.added[d.id]?.length && d.due <= last);
}

// Same rule as the replay: 7-hour day, next job still reachable, finished by 18:00, technician has done this work.
function blocker(job, item) {
  const total = dayMin(job.tech, job.date) + item.min;
  if (total > data.day_limit_min) return `Day would be ${hm(total)}`;
  const start = clock(job.slot);
  const next = dayJobs(job.tech, job.date).find((j) => j.slot > job.slot);
  const end = start + onSite(job) + item.min;
  if (end > DAY_END) return "Ends after 18:00";
  if (next && end + driveOf(data.customers[next.customer].agency) > clock(next.slot.split("-")[1])) return `Too late for the ${next.slot} job`;
  const done = techs.get(job.tech).done;
  if (done && !done[item.kind === "leak" ? "leak" : "preventive"]) return "Technician has not done this work";
  return "";
}

// --- Figures ---
$("stats").innerHTML = replay.tiers.map((t) => `<div class="card stat">
  <div class="value">${num(t.visits)}</div>
  <div class="label">${esc(t.label)}</div>
  <div class="small">${num(Math.round(t.drive_min / 60))} h driving recorded</div>
  <span class="claim ${t.claim}">${t.claim}</span></div>`).join("");
$("scope").textContent = `Paris: ${num(replay.population)} planned visits, Dec 2024 – Nov 2026. Recorded driving, not proven savings. `
  + `${num(replay.shared_day.visits_sharing_a_technician_day)} of ${num(replay.tiers[3].visits)} share a technician day with another; each is tested alone. `
  + `Lyon: ${num(replay.lyon.within_30_days)} of ${num(replay.lyon.planned_visits)} within 30 days (count only, no driving or start times).`;

// --- New job ---
let customer = "", selected = "";
const view = { tech: "", date: data.dates[0] };
$("date").innerHTML = data.dates.map((d) => `<option value="${d}">${day(d)} 2026</option>`).join("");
const searchable = Object.entries(data.customers).map(([id, c]) => [id, c, fold(`${c.name} ${c.city} ${id}`)]);

function showMatches() {
  const words = fold($("customer").value).split(/\s+/).filter(Boolean);
  if (!words.length || customer) return void ($("matches").innerHTML = "");
  const found = searchable.filter(([, , text]) => words.every((w) => text.includes(w)))
    .sort((a, b) => b[1].due.length - a[1].due.length).slice(0, 12);
  $("matches").innerHTML = found.map(([id, c]) => `<button type="button" class="pick" data-customer="${esc(id)}">
    ${esc(c.name)} <span class="muted small">${esc(c.city)} · ${esc(id)} · ${c.due.length} due</span></button>`).join("")
    || `<p class="muted small">No customer found</p>`;
}
const freeSlot = (tech, date) => SLOTS.find((s) => !dayJobs(tech, date).some((j) => j.slot === s));
function newJobBlocker() {
  if (!customer) return "Pick a customer";
  if (!$("tech").value) return "No technician available";
  const { agency } = data.customers[customer];
  const total = dayMin($("tech").value, $("date").value) + driveOf(agency) + data.minutes[agency][$("kind").value];
  if (total > data.day_limit_min) return `Day full: would be ${hm(total)}`;
  return freeSlot($("tech").value, $("date").value) ? "" : "No free slot";
}
function showTechs(keep) {
  const agency = customer && data.customers[customer].agency;
  const date = $("date").value;
  const options = data.techs.filter((t) => t.days.includes(date) && (!agency || t.agency === agency))
    .map((t) => [t, data.day_limit_min - dayMin(t.id, date)]).sort((a, b) => b[1] - a[1]);
  $("tech").innerHTML = options.map(([t, left]) => `<option value="${t.id}">${esc(t.name)} · ${left > 0 ? `${hm(left)} free` : "full"}</option>`).join("");
  if (options.some(([t]) => t.id === keep)) $("tech").value = keep;
}
function showForm() {
  const reason = newJobBlocker();
  $("create").disabled = !!reason;
  $("formNote").textContent = reason || `${freeSlot($("tech").value, $("date").value)} · ${hm(data.minutes[data.customers[customer].agency][$("kind").value])} on site (median)`;
}

// --- Due work and day plan ---
const findJob = (id) => allJobs().find((j) => j.id === id);
function showDue() {
  const job = findJob(selected);
  if (!job) return void ($("due").innerHTML = `<h2>Due at this customer</h2><p class="muted">Create or pick a job.</p>`);
  const c = data.customers[job.customer], due = dueFor(job);
  const DUE_TEXT = { scheduled: "Scheduled", preventive: "Owed", leak: "Due" };
  $("due").innerHTML = `<h2>Due within 30 days · ${esc(c.name)}</h2>
    <p class="muted small">${esc(c.city)} · ${c.plan ? `${esc(c.plan)} contract` : "No active contract"}</p>`
    + (due.map((d) => {
      const why = blocker(job, d);
      return `<div class="item"><div><strong>${KIND[d.kind]}</strong> · ${hm(d.min)}${d.what ? ` · ${esc(d.what)}` : ""}<br>
        <span class="small">${DUE_TEXT[d.kind]} ${fullDay(d.due)}</span> <span class="muted small">${esc(d.source)}</span>
        ${why ? `<br><span class="small" style="color:var(--before)">${esc(why)}</span>` : ""}</div>
        <button data-add="${esc(d.id)}" ${why ? "disabled" : ""}>Add to visit</button></div>`;
    }).join("") || `<p class="muted">Nothing ${addedTo(job).length ? "else " : ""}due.</p>`);
}
function showDay() {
  const t = techs.get(view.tech);
  if (!t) return void ($("dayTitle").textContent = "Day plan");
  const jobs = dayJobs(t.id, view.date), total = dayMin(t.id, view.date);
  const extra = jobs.flatMap(addedTo).reduce((sum, d) => sum + d.min, 0);
  const pct = (m) => Math.min(100, (m / data.day_limit_min) * 100);
  $("dayTitle").textContent = `${t.name} · ${day(view.date)}`;
  $("day").innerHTML = `<div class="track"><i style="width:${pct(total - extra)}%"></i><i class="new" style="width:${pct(extra)}%"></i></div>
    <p class="small" id="dayTotal">${hm(total)} of ${hm(data.day_limit_min)}${extra ? ` · ${hm(extra)} added` : ""}
    <span class="muted">· median times${t.agency === "Lyon" ? ", driving not recorded in Lyon" : `, ${data.minutes.Paris.drive} min drive per job`}</span></p>`
    + jobs.map((j) => `<div class="job ${j.id === selected ? "selected" : ""}">
      <div class="item" style="border:0;padding:0"><div><span class="mono">${j.slot}</span> <strong>${KIND[j.kind]}</strong> · ${esc(data.customers[j.customer].name)}
        <span class="muted small">${plan.jobs.includes(j) ? "New" : esc(j.id)}</span></div>
        <span><button class="link" data-job="${esc(j.id)}">Due work (${dueFor(j).length})</button>${plan.jobs.includes(j) ? `<button class="link" data-delete="${esc(j.id)}">Delete</button>` : ""}</span></div>
      ${addedTo(j).map((d) => `<div class="added">+ ${KIND[d.kind]} · ${hm(d.min)}<button class="link" data-remove="${esc(d.id)}" data-from="${esc(j.id)}">Remove</button></div>`).join("")}
    </div>`).join("") + (jobs.length ? "" : `<p class="muted">No jobs.</p>`);
}
function showReady() {
  const ready = allJobs().filter((j) => dueFor(j).some((d) => !blocker(j, d)));
  $("ready").innerHTML = ready.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot)).map((j) => `<button type="button" class="pick" data-job="${esc(j.id)}" aria-pressed="${j.id === selected}">
    ${esc(data.customers[j.customer].name)} <span class="muted small">${day(j.date)} · ${KIND[j.kind]}</span></button>`).join("") || `<p class="muted small">None.</p>`;
}
function render() { showTechs($("tech").value); showForm(); showDue(); showDay(); showReady(); }
function pickJob(id) {
  const job = findJob(id);
  if (!job) return;
  selected = id; view.tech = job.tech; view.date = job.date;
  render();
}

$("customer").addEventListener("input", () => { customer = ""; showMatches(); render(); });
$("date").addEventListener("change", render);
$("tech").addEventListener("change", showForm);
$("kind").addEventListener("change", showForm);
$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (newJobBlocker()) return;
  const tech = $("tech").value, date = $("date").value, kind = $("kind").value;
  const job = { id: `NEW-${Date.now()}`, date, tech, kind, customer, slot: freeSlot(tech, date), min: data.minutes[data.customers[customer].agency][kind] };
  plan.jobs.push(job);
  save();
  pickJob(job.id);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const { customer: ref, job, add, remove, from, delete: gone } = b.dataset;
  if (ref) {
    customer = ref; $("customer").value = data.customers[ref].name; showMatches(); showTechs(); render();
  } else if (job) pickJob(job);
  else if (add) {
    const target = findJob(selected), item = items.get(add);
    if (!target || !item || blocker(target, item)) return;
    (plan.added[selected] ??= []).push(add);
    save(); render();
  } else if (remove) {
    plan.added[from] = plan.added[from].filter((id) => id !== remove);
    save(); render();
  } else if (gone) {
    plan.jobs = plan.jobs.filter((j) => j.id !== gone);
    delete plan.added[gone];
    if (selected === gone) selected = "";
    save(); render();
  }
});
$("reset").addEventListener("click", () => {
  if ((plan.jobs.length || taken().size) && !confirm("Remove your jobs and added work?")) return;
  plan = empty(); selected = ""; save(); render();
});

// --- Replay ---
const EXAMPLE = "INT-IDF-2026-04463";
const visitCell = (v) => `<span class="mono pair">${esc(v.id)}</span><br>${esc(v.start)} · ${esc(v.tech_name || v.tech || "No technician recorded")}<br>
  <span class="small">${{ depannage: "Breakdown", revisite: "Return visit", controle_etancheite: "Leak check", preventive: "Preventive visit", installation: "Installation", visite_devis: "Quote visit" }[v.type]} · ${v.site} min on site</span><br>
  <span class="muted small">${esc(v.note)}</span>`;
const replayText = replay.visits.map((v) => fold(`${v.name} ${v.city} ${v.customer} ${v.earlier.id} ${v.planned.id}`));
function showReplay() {
  const words = fold($("search").value).split(/\s+/).filter(Boolean);
  const rows = replay.visits.filter((_, i) => words.every((w) => replayText[i].includes(w)));
  $("count").textContent = `${num(rows.length)} of ${num(replay.visits.length)}`;
  $("rows").innerHTML = rows.map((v) => `<tr class="${v.planned.id === EXAMPLE ? "real" : ""}"><td>${esc(v.name)}<br><span class="muted small">${esc(v.city)} · ${esc(v.customer)}</span></td>
    <td>${visitCell(v.earlier)}</td><td>${visitCell(v.planned)}</td><td class="num">${v.days}</td><td class="num">${v.planned.drive}</td></tr>`).join("");
}
$("search").addEventListener("input", showReplay);
$("example").addEventListener("click", () => { $("search").value = EXAMPLE; showReplay(); });

render();
showReplay();
