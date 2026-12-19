#!/usr/bin/env python3
"""Replay: planned visits in Paris that an earlier visit to the same customer could have absorbed.

Population: preventive visits and leak checks in interventions_idf.csv, completed, recorded
on-site time above 0, one row per intervention_id (the file repeats some rows).

Tier 1  a completed visit with a named technician and valid times took place at the same
        customer 1 to 30 calendar days before.
Tier 2  on at least one of those earlier visits, adding the planned visit's recorded on-site time
        keeps the technician's day (driving + on site, all non-cancelled visits) within 7 hours,
        still leaves the recorded drive to the next job before its start, and ends by 18:00.
        A day with any invalid recorded time cannot be tested and does not qualify.
Tier 3  that technician had completed this type of work before.
Tier 4  the planned visit's contract was active on the earlier date.

Each visit is tested on its own. `shared_day` in replay.json counts the overlaps.
Run from the repo root: python3 pipeline/combine.py
"""
import json
import sys
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))
sys.path.insert(0, str(ROOT / "scripts"))
from load_data import load_csv  # noqa: E402
from audit_unbilled_parts import parse_date  # noqa: E402

PLANNED = {"preventive": "Preventive visit", "controle_etancheite": "Leak check"}
WINDOW_DAYS, DAY_LIMIT_MIN, LAST_HOUR = 30, 420, 18
SPEC = {1: (1967, 1558), 2: (720, 567), 3: (677, 532), 4: (530, 423)}
TIER_LABELS = {
    1: "Another visit in the previous 30 days",
    2: "Fits the earlier technician's day",
    3: "Technician had done this work before",
    4: "Contract active on the earlier date",
}


def write(rel, payload):
    path = ROOT / "public/data" / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def load_paris():
    visits = {}
    for r in load_csv("interventions/interventions_idf.csv"):
        start = datetime.strptime(r["debut_intervention"], "%Y-%m-%d %H:%M")
        site, drive = int(r["duree_sur_site_min"]), int(r["trajet_min"])
        visits.setdefault(r["intervention_id"], {
            **r, "start": start, "site": site, "drive": drive, "end": start + timedelta(minutes=site),
            "valid": site > 0 and drive >= 0})
    return list(visits.values())


def replay(visits, contracts):
    by_customer, days, first_done = defaultdict(list), defaultdict(list), {}
    for v in sorted(visits, key=lambda v: (v["start"], v["intervention_id"])):
        if v["statut"] == "annulee" or not v["technicien"]:
            continue
        days[v["technicien"], v["start"].date()].append(v)
        if v["statut"] == "terminee" and v["valid"]:
            by_customer[v["client_ref"]].append(v)
            first_done.setdefault((v["technicien"], v["type"]), v["start"])

    def fits(early, late):
        day = days[early["technicien"], early["start"].date()]
        if not all(v["valid"] for v in day):
            return False
        end = early["end"] + timedelta(minutes=late["site"])
        following = [v for v in day if v["start"] > early["start"]]
        return (sum(v["drive"] + v["site"] for v in day) + late["site"] <= DAY_LIMIT_MIN
                and end <= early["start"].replace(hour=LAST_HOUR, minute=0)
                and (not following or end + timedelta(minutes=following[0]["drive"]) <= following[0]["start"]))

    def knows(early, late):
        first = first_done.get((early["technicien"], late["type"]))
        return first is not None and first < early["start"]

    def covered(early, late):
        contract = contracts.get(late["contrat_id"])
        day = early["start"].date()
        return bool(contract) and parse_date(contract["date_debut"]) <= day and (
            not contract["date_fin"] or day <= parse_date(contract["date_fin"]))

    population, tiers, pairs = 0, {t: [] for t in SPEC}, []
    for late in sorted(visits, key=lambda v: v["intervention_id"]):
        if late["type"] not in PLANNED or late["statut"] != "terminee" or not late["valid"]:
            continue
        population += 1
        left = [e for e in by_customer[late["client_ref"]]
                if 1 <= (late["start"].date() - e["start"].date()).days <= WINDOW_DAYS]
        for tier, test in ((1, None), (2, fits), (3, knows), (4, covered)):
            left = [e for e in left if test(e, late)] if test else left
            if not left:
                break
            tiers[tier].append(late)
        else:
            pairs.append((left[-1], late))  # the most recent earlier visit that passes
    return population, tiers, pairs


def lyon_pattern():
    """Count only: Lyon records neither driving time nor start time."""
    by_customer, seen = defaultdict(list), set()
    for r in load_csv("interventions/interventions_lyon.csv"):
        day = parse_date(r["Date interv"])
        if r["N° bon"] in seen or r["Etat"] != "TERMINEE" or not day:
            continue
        seen.add(r["N° bon"])
        by_customer[r["Code client"]].append((day, r["Type"]))
    planned = [(c, d) for c, rows in by_customer.items() for d, kind in rows if kind in ("PREV", "CTRL FLUIDE")]
    near = sum(any(1 <= (d - other).days <= WINDOW_DAYS for other, _ in by_customer[c]) for c, d in planned)
    return {"planned_visits": len(planned), "within_30_days": near, "spec": [1786, 629]}


def main():
    visits = load_paris()
    contracts = {c["contrat_id"]: c for c in load_csv("contrats/contrats_maintenance.csv")}
    names = {c["id_client"]: c for c in load_csv("crm/clients_idf_sellsy.csv")}
    staff = {s["matricule"]: f'{s["prenom"]} {s["nom"]}' for s in load_csv("rh/salaries.csv")}
    population, tiers, pairs = replay(visits, contracts)

    def record(v):
        return {"id": v["intervention_id"], "start": v["debut_intervention"], "type": v["type"],
                "tech": v["technicien"], "tech_name": staff.get(v["technicien"], ""), "drive": v["drive"],
                "site": v["site"], "note": v["compte_rendu"], "contract": v["contrat_id"]}

    events = [{"visit_id": late["intervention_id"], "effect": "remove_trip", "eur": 0, "minutes": late["drive"],
               "into_visit_id": early["intervention_id"],
               "why": f'{PLANNED[late["type"]]} fits the visit of {early["start"]:%Y-%m-%d}'}
              for early, late in pairs]
    minutes = sum(e["minutes"] for e in events)
    write("sim/combine.json", {
        "key": "combine", "label": "Combine nearby visits", "claim": "simulated",
        "claim_note": "Recorded driving time of visits that could be combined in Paris. Not proven savings.",
        "totals": {"events": len(events), "eur": 0, "minutes": minutes},
        "source": "pipeline/combine.py", "events": events})

    removed = {late["intervention_id"] for _, late in pairs}
    per_day = defaultdict(int)
    for early, _ in pairs:
        per_day[early["technicien"], early["start"].date()] += 1
    out = {
        "population": population, "population_spec": 5864,
        "tiers": [{"tier": t, "label": TIER_LABELS[t], "claim": "proven" if t == 1 else "simulated",
                   "visits": len(rows), "drive_min": sum(v["drive"] for v in rows),
                   "spec_visits": SPEC[t][0], "spec_hours": SPEC[t][1]} for t, rows in tiers.items()],
        "shared_day": {"visits_sharing_a_technician_day": sum(n for n in per_day.values() if n > 1),
                       "into_a_visit_also_removed": sum(e["intervention_id"] in removed for e, _ in pairs)},
        "lyon": lyon_pattern(),
        "visits": [{"customer": late["client_ref"], "name": names.get(late["client_ref"], {}).get("raison_sociale", ""),
                    "city": names.get(late["client_ref"], {}).get("ville", ""),
                    "days": (late["start"].date() - early["start"].date()).days,
                    "earlier": record(early), "planned": record(late)} for early, late in pairs]}
    write("combine/replay.json", out)

    # Self-check: the overlay contract and the tier nesting.
    assert len({e["visit_id"] for e in events}) == len(events) == out["tiers"][3]["visits"]
    assert all(len(e["why"]) <= 60 for e in events)
    assert [t["visits"] for t in out["tiers"]] == sorted((t["visits"] for t in out["tiers"]), reverse=True)

    print(f"Population {population} (spec 5864)")
    for t in out["tiers"]:
        print(f'Tier {t["tier"]}: {t["visits"]} visits, {t["drive_min"] / 60:.0f} h '
              f'(spec {t["spec_visits"]}, {t["spec_hours"]} h)')
    print("Overlaps", out["shared_day"], "Lyon", out["lyon"])


if __name__ == "__main__":
    main()
