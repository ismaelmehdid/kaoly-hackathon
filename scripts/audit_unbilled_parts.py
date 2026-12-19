#!/usr/bin/env python3
"""Find spare parts that Lyon technicians fitted but Brévane never billed.

Rebuilds every result from the raw exports in data/. Standard library only.

    python3 scripts/audit_unbilled_parts.py

Writes one row per proven case to Ideas/unbilled-parts-lyon.csv.

A case is kept only when:
  1. the technician's note says a catalogue part was replaced;
  2. the part is missing from the parts log;
  3. the linked invoice equals labour, plus travel if charged, and nothing else;
  4. no other invoice to the customer could include the part;
  5. the customer has a SIRET and a single account;
  6. the contract status is certain, and the contract does not include parts.
"""
import csv
import math
import re
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUTPUT = ROOT / "Ideas" / "unbilled-parts-lyon.csv"

# Lyon prices from data/documents/grille_tarifaire_2026.md (unchanged since 2025).
HOURLY_RATE = 86
TRAVEL_FEE = 69
# Reports are never invoiced more than six weeks after the visit, so later visits may still be billed.
BILLING_DEADLINE = timedelta(weeks=6)
EXPORT_DATE = date(2026, 12, 1)

PART_PATTERN = re.compile(r"[A-Z]{4,5}-[A-Z]{3}-\d{3}")
REPLACED_PATTERN = re.compile(r"remplac|chang", re.IGNORECASE)
# Labour and travel amounts possible for 1 to 6.5 hours, for invoices without a job sheet number.
LABOUR_AMOUNTS = {HOURLY_RATE * half_hours / 2 + fee for half_hours in range(2, 14) for fee in (0, TRAVEL_FEE)}


def read(path, lyon=False):
    options = {"delimiter": ";"} if lyon else {}
    with open(DATA / path, encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file, **options))


def parse_date(text):
    for pattern in ("%Y-%m-%d", "%d/%m/%Y", "%d/%m/%y"):
        try:
            return datetime.strptime((text or "").strip(), pattern).date()
        except ValueError:
            pass
    return None


def parse_amount(text):
    return float(re.sub(r"\s", "", text).replace(",", "."))


def parse_minutes(text):
    text = (text or "").strip()
    match = re.match(r"(\d+)h(\d*)", text)
    if match:
        return int(match[1]) * 60 + int(match[2] or 0)
    try:
        return float(text)
    except ValueError:
        return None


def labour_cost(minutes):
    """Billed per half-hour started, with a one-hour minimum."""
    return None if minutes is None else max(math.ceil(minutes / 30) / 2, 1) * HOURLY_RATE


def same(left, right):
    return abs(left - right) < 0.02


def is_labour_only(amount, minutes):
    labour = labour_cost(minutes)
    return labour is not None and (same(amount, labour) or same(amount, labour + TRAVEL_FEE))


def siret(text):
    return re.sub(r"\s", "", text or "")


def main():
    catalogue = {row["ref"]: row for row in read("stock/catalogue_pieces.csv")}
    price = {ref: float(row["prix_vente_ht"]) for ref, row in catalogue.items()}
    visits = read("interventions/interventions_lyon.csv", lyon=True)
    invoices = read("finance/factures_lyon_ebp.csv", lyon=True)
    minutes_by_sheet = {visit["N° bon"]: parse_minutes(visit["Durée"]) for visit in visits}

    logged_value = defaultdict(float)
    for row in read("interventions/pieces_utilisees.csv"):
        logged_value[row["intervention_id"]] += price.get(row["ref_piece"], 0) * float(row["quantite"])

    invoices_by_sheet, invoices_by_customer = defaultdict(list), defaultdict(list)
    for invoice in invoices:
        invoice["amount"] = parse_amount(invoice["Total HT"])
        invoice["date"] = parse_date(invoice["Date"])
        invoices_by_customer[invoice["Code client"]].append(invoice)
        if invoice["Réf. bon"]:
            invoices_by_sheet[invoice["Réf. bon"]].append(invoice)

    contracts, contracts_by_customer = {}, defaultdict(list)
    for contract in read("contrats/contrats_maintenance.csv"):
        contract["start"] = parse_date(contract["date_debut"])
        contract["end"] = parse_date(contract["date_fin"]) or date.max
        contracts[contract["contrat_id"]] = contract
        contracts_by_customer[contract["client_ref"]].append(contract)
    contract_by_machine = {}
    for machine in read("parc/parc_equipements.csv"):
        contract_by_machine.setdefault(machine["equipement_id"], machine["contrat_id"])

    lyon_customers = read("crm/clients_lyon_ebp.csv", lyon=True)
    lyon_siret = {row["Code"]: siret(row["Siret"]) for row in lyon_customers}
    siret_count = Counter(siret(row["Siret"]) for row in lyon_customers)
    paris_sirets = {siret(row["siret"]) for row in read("crm/clients_idf_sellsy.csv")}

    def contract_status(visit, day):
        """Return (plan or 'none', certain). A known machine settles it; a customer-level contract does not."""
        machine = visit["Matériel"]
        if machine in contract_by_machine:
            contract = contracts.get(contract_by_machine[machine])
            active = contract and contract["start"] <= day <= contract["end"]
            return (contract["formule"] if active else "none"), True
        for contract in contracts_by_customer[visit["Code client"]]:
            if contract["start"] <= day <= contract["end"]:
                return contract["formule"], False
        return "none", True

    def has_other_possible_invoice(visit, day, part_price):
        for invoice in invoices_by_customer[visit["Code client"]]:
            sheet = invoice["Réf. bon"]
            if sheet == visit["N° bon"] or invoice["Nature"] == "CONTRAT" or invoice["amount"] < part_price:
                continue
            if not day - timedelta(days=60) <= invoice["date"] <= day + timedelta(days=120):
                continue
            if sheet in logged_value:
                continue  # Explained by the parts logged for that other visit.
            if invoice["Nature"] == "INTERVENTION":
                if sheet in minutes_by_sheet:
                    if is_labour_only(invoice["amount"], minutes_by_sheet[sheet]):
                        continue
                elif invoice["amount"] in LABOUR_AMOUNTS:
                    continue
            return True
        return False

    def has_single_account(customer):
        number = lyon_siret.get(customer)
        return bool(number) and siret_count[number] == 1 and number not in paris_sirets

    part_requests = defaultdict(list)
    for visit in visits:
        part = PART_PATTERN.search(visit["Observations"].upper())
        if visit["Résultat"] == "piece a commander" and part:
            part_requests[visit["Code client"], part[0]].append(parse_date(visit["Date interv"]))

    control_total = control_exact = 0
    labour_only, no_other_invoice, single_account, proven = [], [], [], []
    for visit in visits:
        day = parse_date(visit["Date interv"])
        match = PART_PATTERN.search(visit["Observations"].upper())
        sheet = visit["N° bon"]
        linked = invoices_by_sheet.get(sheet)
        if visit["Résultat"] != "resolu" or visit["Etat"] != "TERMINEE" or not match or not linked:
            continue
        if day is None or day >= EXPORT_DATE - BILLING_DEADLINE or match[0] not in price:
            continue
        plan, certain = contract_status(visit, day)
        if plan == "Premium":
            continue
        part, part_price = match[0], price[match[0]]
        minutes = minutes_by_sheet[sheet]
        billed = sum(invoice["amount"] for invoice in linked)

        if sheet in logged_value:
            without_part = billed - logged_value[sheet]
            control_total += 1
            # Labour is included in Confort contracts, so it may legitimately be zero.
            control_exact += (
                is_labour_only(without_part, minutes) or same(without_part, 0) or same(without_part, TRAVEL_FEE)
            )
            continue

        if not REPLACED_PATTERN.search(visit["Observations"]) or not is_labour_only(billed, minutes):
            continue
        requested = any(
            asked and timedelta(0) <= day - asked <= timedelta(days=60)
            for asked in part_requests[visit["Code client"], part]
        )
        case = {
            "job_sheet": sheet,
            "visit_date": day.isoformat(),
            "typed_in_date": parse_date(visit["Saisi le"]).isoformat(),
            "customer_id": visit["Code client"],
            "contract": plan,
            "technician_note": visit["Observations"],
            "part_ref": part,
            "part_name": catalogue[part]["libelle"],
            "catalogue_price_eur": f"{part_price:.2f}",
            "invoice": "|".join(invoice["N° pièce"] for invoice in linked),
            "invoiced_eur": f"{billed:.2f}",
            "recorded_minutes": int(minutes),
            "expected_labour_eur": f"{labour_cost(minutes):.2f}",
            "travel_charged_eur": f"{billed - labour_cost(minutes):.2f}",
            "invoice_paid": "yes" if all(invoice["Réglée le"] for invoice in linked) else "no",
            "part_requested_in_previous_60_days": "yes" if requested else "no",
        }
        labour_only.append(case)
        if has_other_possible_invoice(visit, day, part_price):
            continue
        no_other_invoice.append(case)
        if not has_single_account(visit["Code client"]):
            continue
        single_account.append(case)
        if certain:
            proven.append(case)

    def total(cases):
        return sum(float(case["catalogue_price_eur"]) for case in cases)

    print(f"Control: part logged and billed exactly   {control_exact} of {control_total} invoices\n")
    for label, cases in (
        ("Part replaced, only labour and travel billed", labour_only),
        ("No other invoice could include the part", no_other_invoice),
        ("Customer has a SIRET and a single account", single_account),
        ("Contract status is certain (PROVEN)", proven),
    ):
        print(f"{label:<46}{len(cases):>5} invoices  €{total(cases):>11,.2f}")

    paid = sum(case["invoice_paid"] == "yes" for case in proven)
    requested = [case for case in proven if case["part_requested_in_previous_60_days"] == "yes"]
    late = sum(
        date.fromisoformat(case["typed_in_date"]) - date.fromisoformat(case["visit_date"]) > BILLING_DEADLINE
        for case in proven
    )
    print(f"\nOf the {len(proven)} proven cases:")
    print(f"  {paid} invoices already paid")
    print(f"  {len(requested)} parts already requested in the previous 60 days (€{total(requested):,.2f})")
    print(f"  {late} job sheets typed in after the six-week billing deadline")

    with open(OUTPUT, "w", encoding="utf-8", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(proven[0]))
        writer.writeheader()
        writer.writerows(sorted(proven, key=lambda case: -float(case["catalogue_price_eur"])))
    print(f"\nWrote {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
