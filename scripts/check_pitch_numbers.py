#!/usr/bin/env python3
"""Recompute every number shown in the pitch from the raw exports in data/. Standard library only.

    python3 scripts/check_pitch_numbers.py

The unbilled parts are rebuilt by scripts/audit_unbilled_parts.py. The model accuracy, the work owed
under contract and the repeated-row count come from pipeline/parts.py and pipeline/winter.py.
"""
from collections import defaultdict
from datetime import date, datetime
from statistics import median

from audit_unbilled_parts import BILLING_DEADLINE, EXPORT_DATE, PART_PATTERN, parse_date, read


def count_rows(path, lyon=False):
    return len(read(path, lyon))


def main():
    paris = {}
    for row in read("interventions/interventions_idf.csv"):
        row["start"] = datetime.strptime(row["debut_intervention"], "%Y-%m-%d %H:%M")
        row["day"] = row["start"].date()
        row["drive"], row["site"] = int(row["trajet_min"]), int(row["duree_sur_site_min"])
        row["valid"] = row["site"] > 0 and row["drive"] >= 0
        paris.setdefault(row["intervention_id"], row)  # The export repeats some rows.
    paris = list(paris.values())
    lyon = read("interventions/interventions_lyon.csv", lyon=True)

    print("SCOPE")
    print(f"  visits (Paris + Lyon)             {len(paris) + len(lyon):,}")
    invoices = count_rows("finance/factures_idf_sage.csv") + count_rows("finance/factures_lyon_ebp.csv", True)
    print(f"  invoices                          {invoices:,}")
    print(f"  machines                          {count_rows('parc/parc_equipements.csv'):,}")

    print("PARTS LOG, LYON (visits older than the six-week billing deadline)")
    catalogue = {row["ref"] for row in read("stock/catalogue_pieces.csv")}
    logged = {row["intervention_id"] for row in read("interventions/pieces_utilisees.csv")}
    fitted = []
    for visit in lyon:
        part = PART_PATTERN.search(visit["Observations"].upper())
        done = visit["Résultat"] == "resolu" and visit["Etat"] == "TERMINEE"
        if done and part and part[0] in catalogue and parse_date(visit["Date interv"]) < EXPORT_DATE - BILLING_DEADLINE:
            fitted.append(visit)
    missing = sum(visit["N° bon"] not in logged for visit in fitted)
    print(f"  repairs whose note names a part   {len(fitted):,}")
    print(f"  of which part missing from log    {missing:,} ({missing / len(fitted):.1%})")
    delays = [
        (parse_date(visit["Saisi le"]) - parse_date(visit["Date interv"])).days
        for visit in lyon if parse_date(visit["Saisi le"]) and parse_date(visit["Date interv"])
    ]
    print(f"  median days from visit to typing  {median(delays):g}")

    print("PLANNED VISITS SHORTLY AFTER ANOTHER VISIT, PARIS")
    visited = defaultdict(set)
    for visit in paris:
        if visit["statut"] == "terminee" and visit["valid"] and visit["technicien"]:
            visited[visit["client_ref"]].add(visit["day"])
    planned = [
        visit for visit in paris
        if visit["type"] in ("preventive", "controle_etancheite") and visit["statut"] == "terminee" and visit["valid"]
    ]
    close = sum(any(1 <= (v["day"] - day).days <= 30 for day in visited[v["client_ref"]]) for v in planned)
    print(f"  completed planned visits          {len(planned):,}")
    print(f"  within 30 days of another visit   {close:,} ({close / len(planned):.1%})")


    lyon_done, sheets = [], set()
    for visit in lyon:
        day = parse_date(visit["Date interv"])
        if visit["N° bon"] not in sheets and visit["Etat"] == "TERMINEE" and day:
            sheets.add(visit["N° bon"])
            lyon_done.append((visit["Code client"], day, visit["Type"]))
    lyon_days = defaultdict(set)
    for customer, day, _ in lyon_done:
        lyon_days[customer].add(day)
    lyon_planned = [(customer, day) for customer, day, kind in lyon_done if kind in ("PREV", "CTRL FLUIDE")]
    lyon_close = sum(any(1 <= (day - other).days <= 30 for other in lyon_days[c]) for c, day in lyon_planned)
    print(f"  same count in Lyon                {lyon_close:,} of {len(lyon_planned):,} ({lyon_close / len(lyon_planned):.1%})")

    print("PLANNED WORK IN JULY AND AUGUST 2026, PARIS")
    summer = [v for v in planned if date(2026, 7, 1) <= v["day"] <= date(2026, 8, 31)]
    print(f"  visits                            {len(summer):,}")
    print(f"  recorded hours                    {sum(v['drive'] + v['site'] for v in summer) / 60:,.0f}")

    print("MISSING PARTS, PARIS")
    breakdowns = [v for v in paris if v["type"] == "depannage" and v["statut"] == "terminee"]
    waiting = {v["intervention_id"] for v in breakdowns if v["resultat"] == "piece_a_commander"}
    returns = [
        v for v in paris
        if v["type"] == "revisite" and v["statut"] == "terminee" and v["intervention_origine"] in waiting
    ]
    timed = [v for v in returns if v["valid"]]
    print(f"  completed breakdown visits        {len(breakdowns):,}")
    print(f"  ended with a part to order        {len(waiting):,} ({len(waiting) / len(breakdowns):.1%})")
    print(f"  completed return visits           {len(returns):,}")
    print(f"  recorded hours ({len(timed):,} timed)      {sum(v['drive'] + v['site'] for v in timed) / 60:,.0f}")


if __name__ == "__main__":
    main()
