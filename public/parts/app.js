import { predict } from "/parts/model.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const load = async (name) => {
  const r = await fetch(`/data/parts/${name}.json`);
  if (!r.ok) throw new Error(`${name}.json: ${r.status}`);
  return r.json();
};
const pct = (x) => `${Math.round(x * 100)}%`;
const num = (x) => x.toLocaleString("en-GB");
const euro = (x) => `€${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SITES = ["Gennevilliers", "Vénissieux"];
const KEY = "parts-pick-list-v1";

const readPicks = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
};
let picks = readPicks();
let model, stock, presets, metrics, facts;

const table = (heads, rows) => el("table", {},
  el("thead", {}, el("tr", {}, ...heads.map(([text, cls = ""]) => el("th", { className: cls, textContent: text })))),
  el("tbody", {}, ...rows));
const td = (content, cls = "") => el("td", { className: cls }, content);
const qty = (n) => td(String(n), n > 0 ? "num" : "num zero");
const job = () => presets.find((p) => p.id === $("job").value);
const van = () => stock.vans[$("tech").value];
// Quantity left once the parts already confirmed on this device are set aside.
const left = (ref, place) => {
  const index = SITES.indexOf(place);
  const base = index >= 0 ? stock.parts[ref][2 + index] : stock.vans[place].stock[ref]?.[0] ?? 0;
  return base - picks.filter((p) => p.ref === ref && p.from === place).length;
};
// A planned return means dispatch noted the part as received for that job; it is not in shelf stock.
const RECEIVED = "received";
const source = (ref) => {
  if (job()?.known_part === ref && job().status === "planifiee") return RECEIVED;
  const tech = $("tech").value;
  const site = van().site;
  return [tech, site, SITES.find((s) => s !== site)].find((place) => left(ref, place) > 0);
};
const sourceText = (from) => (from === RECEIVED ? "Received for this job" : SITES.includes(from) ? `${from} warehouse` : "Already in van");

function renderResult() {
  const j = job();
  const input = { type: $("type").value, brand: $("brand").value, symptom: $("symptom").value };
  const known = j?.known_part;
  const list = known ? [{ ref: known }] : predict(model, input);
  $("title").textContent = known ? "Part known from the first visit" : "Likely parts";
  const basis = $("basis");
  basis.replaceChildren();
  if (known) basis.textContent = j.status === "planifiee" ? "Received for this job" : "Waiting for delivery";
  else if (list.length) {
    if (van().site === "Vénissieux") basis.textContent = "Not tested on Lyon jobs";
    else if (input.type && !input.brand) basis.textContent = "Add the brand";
    else {
      const name = !input.type ? "Symptom only" : input.symptom.trim() ? "Machine type, brand and symptom" : "Machine type and brand only";
      const row = metrics.rows.find((r) => r.information === name);
      // Name what the figure is measured on, so 47% (type and brand) is not read against 70% (with symptom).
      const full = metrics.rows.at(-1);
      basis.append(`Right part in top 3, ${name.toLowerCase()}: ${pct(row.top3_all)}${row === full ? "" : ` · with all three: ${pct(full.top3_all)}`} `,
        el("span", { className: "claim measured", textContent: "measured" }));
    }
  }
  if (!list.length) {
    $("result").replaceChildren(el("p", { className: "muted", textContent: "Choose a job, or enter machine type and brand, or a symptom." }));
    return;
  }
  const tech = $("tech").value;
  const jobId = j?.id ?? "";
  const rows = list.map(({ ref, p }) => {
    const [name, price] = stock.parts[ref];
    const target = van().stock[ref]?.[1] ?? 0;
    const from = source(ref);
    const loaded = picks.some((x) => x.tech === tech && x.job === jobId && x.ref === ref);
    const button = el("button", { type: "button", textContent: loaded ? "Confirmed" : from ? "Confirm load" : "Out of stock", disabled: loaded || !from });
    button.setAttribute("aria-label", `${button.textContent} ${ref}`);
    button.onclick = () => {
      picks.push({ tech, job: jobId, client: j?.client ?? "", ref, from });
      savePicks();
    };
    const part = td(name);
    part.append(el("div", { className: "mono muted", textContent: ref }));
    const cells = [part];
    if (p !== undefined) {
      const cell = td(pct(p), "num");
      const fill = el("i");
      fill.style.width = pct(p);
      cell.append(el("div", { className: "bar" }, fill));
      cells.push(cell);
    }
    cells.push(td(euro(price), "num"), qty(left(ref, tech)), td(target ? "Yes" : "No", target ? "ok" : "zero"),
      ...SITES.map((s) => qty(left(ref, s))), td(button));
    return el("tr", {}, ...cells);
  });
  $("result").replaceChildren(table([["Part"], ...(known ? [] : [["Probability", "num"]]), ["Price excl. VAT", "num"], ["In van", "num"], ["Van kit"],
    ...SITES.map((s) => [s, "num"]), [""]], rows));
}

function renderPicks() {
  const tech = $("tech").value;
  const mine = picks.filter((p) => p.tech === tech);
  $("pickTitle").textContent = `Pick list, ${van().name} (${mine.length})`;
  $("export").disabled = !mine.length;
  $("picks").replaceChildren(mine.length ? table([["Part"], ["Take from"], ["Job"], [""]], mine.map((p) => {
    const part = td(stock.parts[p.ref][0]);
    part.append(el("div", { className: "mono muted", textContent: p.ref }));
    const remove = el("button", { type: "button", className: "secondary", textContent: "Remove" });
    remove.setAttribute("aria-label", `Remove ${p.ref}`);
    remove.onclick = () => { picks.splice(picks.indexOf(p), 1); savePicks(); };
    return el("tr", {}, part, td(sourceText(p.from)), td(p.client || "Manual entry"), td(remove));
  })) : el("p", { className: "muted", textContent: "Empty" }));
}

function savePicks() {
  localStorage.setItem(KEY, JSON.stringify(picks));
  render();
}
const render = () => { renderResult(); renderPicks(); };

function exportCsv() {
  const tech = $("tech").value;
  const rows = [["job", "client", "technician_id", "technician", "part_ref", "part_name", "quantity", "take_from"],
    ...picks.filter((p) => p.tech === tech).map((p) => [p.job, p.client, tech, van().name, p.ref, stock.parts[p.ref][0], 1, sourceText(p.from)])];
  const text = rows.map((r) => r.map((c) => `"${String(c).replaceAll('"', '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" }));
  el("a", { href: url, download: `pick-list-${tech}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function chooseJob() {
  const j = job();
  const manual = !j?.known_part;
  if (j) {
    $("type").value = j.type;
    $("brand").value = j.brand;
    $("symptom").value = j.symptom;
    $("tech").value = j.tech;
  }
  for (const id of ["type", "brand", "symptom"]) $(id).disabled = !manual;
  $("symptom").placeholder = j && manual ? "Not in the schedule: type it" : "la vitrine ne refroidit plus";
  render();
}

function renderStats() {
  const s = facts.simulated;
  const stat = (value, label, claim) => el("div", { className: "card stat" }, el("div", { className: "value", textContent: value }),
    el("div", { className: "label", textContent: label }), el("span", { className: `claim ${claim}`, textContent: claim }));
  $("stats").replaceChildren(
    stat(`${num(facts.paris.part_to_order)} of ${num(facts.paris.breakdowns)}`, "Paris breakdown visits ended with a part to order", "proven"),
    stat(`${num(facts.lyon.part_to_order)} of ${num(facts.lyon.breakdowns)}`, "Lyon breakdown visits ended with a part to order", "proven"),
    stat(pct(facts.paris.missing_not_in_kit), "of missing Paris parts are not in the van kit", "proven"),
    stat(`${num(s.returns)} of ${num(s.of_completed_returns)}`, `Paris returns where the part was in the top 3 (${num(s.hours)} h). Past stock unknown`, "simulated"));
  $("accuracy").replaceChildren(table([["Information used"], ["Top 3, all jobs", "num"], ["Top 3, missing-part jobs", "num"]],
    metrics.rows.map((r) => el("tr", {}, td(r.information), td(pct(r.top3_all), "num"), td(pct(r.top3_missing), "num")))));
  const high = metrics.top3_probability_check.at(-1);
  $("testNote").textContent = `Trained on ${num(metrics.train_jobs)} jobs before June 2026, tested on ${num(metrics.test_jobs)} later jobs (${num(metrics.test_missing_jobs)} missing-part). `
    + `When the top 3 add up to ${pct(high.from)} or more, they are right ${pct(high.correct)} of the time. No result claimed for Lyon.`;
}

try {
  [model, stock, presets, metrics, facts] = await Promise.all(["model", "stock", "presets", "metrics", "facts"].map(load));
  picks = picks.filter((p) => stock.parts[p?.ref] && stock.vans[p.tech]);
  const option = (value, text) => el("option", { value, textContent: text });
  $("type").append(option("", "Unknown"), ...stock.types.map((t) => option(t, t)));
  $("brand").append(option("", "Unknown"), ...stock.brands.map((b) => option(b, b)));
  for (const site of SITES) {
    $("tech").append(el("optgroup", { label: site }, ...Object.entries(stock.vans).filter(([, v]) => v.site === site).map(([id, v]) => option(id, `${v.name} (${id})`))));
  }
  $("job").append(option("", "Manual entry"));
  for (const site of SITES) for (const [kind, text] of [["depannage", "breakdowns"], ["revisite", "returns"]]) {
    $("job").append(el("optgroup", { label: `${site}, ${text}` }, ...presets.filter((p) => p.site === site && p.kind === kind)
      .map((p) => option(p.id, `${Number(p.date.slice(8))} Dec ${p.slot} · ${p.client}`))));
  }
  $("job").onchange = chooseJob;
  $("form").onsubmit = (e) => e.preventDefault();
  for (const id of ["type", "brand", "tech"]) $(id).onchange = render;
  $("symptom").oninput = renderResult;
  $("export").onclick = exportCsv;
  $("job").value = presets.find((p) => p.site === SITES[0] && p.kind === "depannage").id;
  chooseJob();
  renderStats();
} catch (error) {
  $("result").replaceChildren(el("p", { className: "zero", textContent: `Data did not load (${error.message}). Reload the page.` }));
  throw error;
}
