#!/usr/bin/env python3
"""Publish the proven unbilled-part cases for the billing page and the simulation.

    python3 pipeline/billing.py

The rules live in scripts/audit_unbilled_parts.py; this only reshapes its output.
"""
import contextlib
import csv
import io
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import audit_unbilled_parts as audit  # noqa: E402

PUBLIC = ROOT / "public" / "data"
NUMBERS = ("catalogue_price_eur", "invoiced_eur", "expected_labour_eur", "travel_charged_eur")


def proven_cases():
    # The audit writes its CSV into Ideas/; redirect it so this script only touches public/data.
    with tempfile.TemporaryDirectory(dir=ROOT) as folder:
        audit.OUTPUT = Path(folder) / "cases.csv"
        with contextlib.redirect_stdout(io.StringIO()):
            audit.main()
        with open(audit.OUTPUT, encoding="utf-8", newline="") as file:
            return list(csv.DictReader(file))


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def main():
    customers = {row["Code"]: row for row in audit.read("crm/clients_lyon_ebp.csv", lyon=True)}
    cases = proven_cases()
    for case in cases:
        for key in NUMBERS:
            case[key] = float(case[key])
        case["recorded_minutes"] = int(case["recorded_minutes"])
        customer = customers[case["customer_id"]]
        case["customer_name"], case["city"] = customer["Nom"], customer["Ville"]

    events = [
        {
            "visit_id": case["job_sheet"],
            "effect": "bill_part",
            "eur": case["catalogue_price_eur"],
            "minutes": 0,
            "into_visit_id": None,
            "why": f"{case['part_ref']} fitted, not invoiced",
        }
        for case in cases
    ]
    total = round(sum(event["eur"] for event in events), 2)
    assert len({event["visit_id"] for event in events}) == len(events), "one event per job sheet"

    write(PUBLIC / "sim" / "billing.json", {
        "key": "billing",
        "label": "Bill every part",
        "claim": "proven",
        "claim_note": "Catalogue value of parts fitted in Lyon and never invoiced.",
        "totals": {"events": len(events), "eur": total, "minutes": 0},
        "source": "pipeline/billing.py",
        "events": events,
    })
    write(PUBLIC / "billing" / "cases.json", cases)
    write(PUBLIC / "billing" / "catalogue.json", [
        {key: row[key] for key in ("ref", "libelle", "famille", "marque")} | {"prix_vente_ht": float(row["prix_vente_ht"])}
        for row in audit.read("stock/catalogue_pieces.csv")
    ])
    paid = sum(case["invoice_paid"] == "yes" for case in cases)
    requested = [c for c in cases if c["part_requested_in_previous_60_days"] == "yes"]
    print(f"{len(events)} events, EUR {total:,.2f}; paid {paid}; requested before {len(requested)} "
          f"(EUR {sum(c['catalogue_price_eur'] for c in requested):,.2f})")


if __name__ == "__main__":
    main()
