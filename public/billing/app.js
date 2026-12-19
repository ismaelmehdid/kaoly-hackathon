import { findPart } from "./find.js";

const $ = (id) => document.getElementById(id);
const eur = (v, digits = 2) => `€${v.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
const plan = (c) => (c === "none" ? "No contract" : c);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const [cases, catalogue] = await Promise.all(
  ["cases", "catalogue"].map(async (name) => {
    const response = await fetch(`/data/billing/${name}.json`);
    if (!response.ok) {
      $("stats").textContent = `Could not load ${name}.json (${response.status})`;
      throw new Error(response.statusText);
    }
    return response.json();
  }),
);

const sum = (list) => list.reduce((t, c) => t + c.catalogue_price_eur, 0);
const before = cases.filter((c) => c.part_requested_in_previous_60_days === "yes");
const paid = cases.filter((c) => c.invoice_paid === "yes").length;
for (const [value, label] of [
  [eur(sum(cases), 0), `Not invoiced, on ${cases.length} invoices`],
  [`${paid} / ${cases.length}`, "Invoices already paid"],
  [String(before.length), `Same part requested in the 60 days before (${eur(sum(before), 0)})`],
]) {
  $("stats").append(el("div", { className: "card stat" },
    el("div", { className: "value" }, value),
    el("div", { className: "label" }, `${label} `, el("span", { className: "claim proven" }, "proven"))));
}

const STORE = "billing.approved";
let stored = [];
try { stored = JSON.parse(localStorage.getItem(STORE)) ?? []; } catch { /* unreadable store: start empty */ }
const approved = new Set(cases.filter((c) => stored.includes?.(c.job_sheet)).map((c) => c.job_sheet));
let selected = null;

const COLUMNS = [
  ["job_sheet", "Job sheet"], ["customer_name", "Customer"], ["part_ref", "Part"],
  ["contract", "Contract"], ["catalogue_price_eur", "Price", "num"],
];
let sort = { key: "catalogue_price_eur", dir: -1 };

for (const [key, label, cls] of COLUMNS) {
  const button = el("button", { type: "button" }, label);
  button.onclick = () => { sort = { key, dir: sort.key === key ? -sort.dir : 1 }; renderTable(); };
  const th = el("th", { className: cls ?? "" }, button);
  th.dataset.key = key;
  $("head").append(th);
}
for (const value of [...new Set(cases.map((c) => c.contract))].sort()) $("contract").append(el("option", { value }, plan(value)));

function renderTable() {
  const query = $("search").value.trim().toLowerCase();
  const contract = $("contract").value;
  const list = cases
    .filter((c) => !contract || c.contract === contract)
    .filter((c) => !query || [c.job_sheet, c.customer_name, c.city, c.customer_id, c.part_ref, c.part_name, c.invoice, c.technician_note]
      .join(" ").toLowerCase().includes(query))
    .sort((a, b) => sort.dir * (typeof a[sort.key] === "number" ? a[sort.key] - b[sort.key] : a[sort.key].localeCompare(b[sort.key], "fr")));
  for (const th of $("head").children) {
    th.setAttribute("aria-sort", th.dataset.key !== sort.key ? "none" : sort.dir > 0 ? "ascending" : "descending");
  }
  $("count").textContent = `${list.length} ${list.length === 1 ? "case" : "cases"} · ${eur(sum(list), 0)}`;
  $("rows").replaceChildren(...list.map((c) => {
    const row = el("tr", { onclick: () => select(c) },
      el("td", { className: "mono" }, el("button", { type: "button" }, c.job_sheet), approved.has(c.job_sheet) ? " ✓" : ""),
      el("td", {}, c.customer_name),
      el("td", { className: "mono" }, c.part_ref),
      el("td", {}, plan(c.contract)),
      el("td", { className: "num" }, eur(c.catalogue_price_eur)));
    row.dataset.sheet = c.job_sheet;
    row.setAttribute("aria-selected", c === selected);
    return row;
  }));
}

function highlight(note, ref) {
  const at = note.toUpperCase().indexOf(ref);
  if (at < 0) return [note];
  return [note.slice(0, at), el("mark", {}, note.slice(at, at + ref.length)), note.slice(at + ref.length)];
}

const facts = (pairs) => el("dl", {}, ...pairs.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));

function invoiceLine(ref, name, price, contract) {
  const included = contract === "Premium";
  return el("div", { className: "line" },
    el("h2", {}, included ? "Included in Premium: not billed" : "Invoice line to add"),
    el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, "Part"), el("th", { className: "num" }, "Qty"), el("th", { className: "num" }, "Price excl. VAT"))),
      el("tbody", {}, el("tr", {},
        el("td", {}, el("span", { className: "mono" }, ref), el("br"), name),
        el("td", { className: "num" }, "1"),
        el("td", { className: "num" }, eur(included ? 0 : price))))));
}

function select(c) {
  selected = c;
  for (const row of $("rows").children) row.setAttribute("aria-selected", row.dataset.sheet === c.job_sheet);
  const isApproved = approved.has(c.job_sheet);
  const button = el("button", { type: "button", className: isApproved ? "secondary" : "" }, isApproved ? "Remove approval" : "Approve");
  button.disabled = c.contract === "Premium";
  button.onclick = () => {
    if (!approved.delete(c.job_sheet)) approved.add(c.job_sheet);
    save();
    renderTable();
    select(c);
  };
  $("detail").replaceChildren(
    el("h2", {}, `${c.job_sheet} · ${c.customer_name}`),
    el("div", { className: "muted" }, `${c.city} · visit ${c.visit_date} · ${c.recorded_minutes} min`),
    el("blockquote", {}, ...highlight(c.technician_note, c.part_ref)),
    facts([
      ["Contract", plan(c.contract)],
      ["Invoice", `${c.invoice.replaceAll("|", ", ")} · ${c.invoice_paid === "yes" ? "paid" : "not paid"}`],
      ["Charged", `${eur(c.invoiced_eur)} (labour ${eur(c.expected_labour_eur)}, travel ${eur(c.travel_charged_eur)})`],
      ["Catalogue", eur(c.catalogue_price_eur)],
    ]),
    invoiceLine(c.part_ref, c.part_name, c.catalogue_price_eur, c.contract),
    el("p", {}, button));
}

function renderApproved() {
  $("approvedCount").textContent = `${approved.size} approved · ${eur(sum(cases.filter((c) => approved.has(c.job_sheet))))}`;
  $("export").disabled = approved.size === 0;
}

function save() {
  try { localStorage.setItem(STORE, JSON.stringify([...approved])); } catch { /* storage blocked: kept for this visit only */ }
  renderApproved();
}

// Semicolons and decimal commas, as in the Lyon exports.
$("export").onclick = () => {
  const cell = (v) => `"${String(v).replaceAll('"', '""')}"`;
  const money = (v) => v.toFixed(2).replace(".", ",");
  const lines = [["job_sheet", "customer_id", "customer_name", "invoice", "part_ref", "part_name", "quantity", "unit_price_eur_ht"],
    ...cases.filter((c) => approved.has(c.job_sheet))
      .map((c) => [c.job_sheet, c.customer_id, c.customer_name, c.invoice, c.part_ref, c.part_name, 1, money(c.catalogue_price_eur)])];
  const blob = new Blob(["\ufeff" + lines.map((l) => l.map(cell).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const link = el("a", { href: URL.createObjectURL(blob), download: "approved-invoice-lines.csv" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

function check() {
  const note = $("note").value;
  if (!note.trim()) return $("result").replaceChildren(el("p", { className: "muted" }, "Paste a note first."));
  const { part, how, reason } = findPart(note, catalogue);
  if (!part) return $("result").replaceChildren(el("h2", { className: "line" }, "No part to bill"), el("p", { className: "muted" }, reason));
  $("result").replaceChildren(
    invoiceLine(part.ref, part.libelle, part.prix_vente_ht, $("liveContract").value),
    el("p", { className: "muted" }, `Found by ${how}`));
}

$("check").onclick = check;
$("preset").onclick = () => {
  const example = cases.find((c) => c.job_sheet === "LY24-0204");
  $("note").value = example.technician_note;
  $("liveContract").value = example.contract;
  check();
  $("result").prepend(el("p", {}, `${example.customer_name} · ${example.invoice} charged ${eur(example.invoiced_eur, 0)}`));
  select(example);
};
$("search").oninput = renderTable;
$("contract").onchange = renderTable;
$("liveContract").onchange = () => $("result").hasChildNodes() && check();

renderTable();
renderApproved();
