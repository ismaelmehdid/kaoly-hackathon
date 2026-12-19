#!/usr/bin/env python3
"""Planned work in the summer peak, and the work that could fill the winter.

Run from the repo root: python3 pipeline/winter.py
Writes public/data/sim/winter.json and public/data/winter/*.json.
"""
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from statistics import linear_regression, median

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))
from load_data import load_csv, parse_french_number, parse_lyon_duration_minutes  # noqa: E402

AS_OF = "2026-12-01"  # data export date
YEAR_START = "2025-12-01"  # the 12 months before the export
MONTHS = ["2025-12"] + [f"2026-{m:02d}" for m in range(1, 12)]
SUMMER = ("2026-07", "2026-08")
HOURS_PER_DAY = 7
PLANNED = {"preventive": "Preventive visit", "controle_etancheite": "Leak check"}
GWP = {"R404A": 3922, "R134a": 1430, "R452A": 2140, "R449A": 1397, "R290": 3, "R744": 1}
VISITS_PER_YEAR = {"Essentiel": 1, "Confort": 2, "Premium": 2}
PARIS, LYON = "Gennevilliers", "Vénissieux"
CITY = {PARIS: "Paris", LYON: "Lyon"}


def iso(french_date):
    day, month, year = french_date.split("/")
    return f"{year if len(year) == 4 else '20' + year}-{month}-{day}"


def months_before(date, months):
    year, month, day = map(int, date.split("-"))
    total = year * 12 + month - 1 - months
    return f"{total // 12}-{total % 12 + 1:02d}-{day:02d}"


def load_visits():
    """Both agencies in one shape. The Paris export repeats some rows: keep one per visit ID."""
    rows = load_csv("interventions/interventions_idf.csv")
    unique = {r["intervention_id"]: r for r in rows}
    paris = [{
        "id": r["intervention_id"], "client": r["client_ref"], "machine": r["equipement_id"],
        "type": r["type"], "priority": r["priorite"], "tech": r["technicien"],
        "requested": r["date_demande"], "start": r["debut_intervention"], "date": r["debut_intervention"][:10],
        "drive": int(r["trajet_min"]), "site": int(r["duree_sur_site_min"]),
        "done": r["statut"] == "terminee", "cancelled": r["statut"] == "annulee",
        "machines": int(r["nb_equipements"]),
    } for r in unique.values()]
    types = {"PREV": "preventive", "CTRL FLUIDE": "controle_etancheite", "INSTAL": "installation"}
    lyon = []
    for r in load_csv("interventions/interventions_lyon.csv"):
        machine = re.search(r"EQ-\d+", r["Matériel"])
        count = re.search(r"(\d+)\s*(?:eqpts|appareils|équipements|equipements)", r["Observations"], re.I)
        lyon.append({
            "id": r["N° bon"], "client": r["Code client"], "machine": machine.group() if machine else "",
            "type": types.get(r["Type"], r["Type"]), "date": iso(r["Date interv"]),
            "site": parse_lyon_duration_minutes(r["Durée"]),
            "done": r["Etat"] == "TERMINEE", "cancelled": r["Etat"] == "ANNULEE",
            "machines": int(count.group(1)) if count else None,
        })
    return paris, lyon, len(rows) - len(unique)


def overlay(paris):
    visits = sorted((v for v in paris if v["type"] in PLANNED and v["date"][:7] in SUMMER
                     and v["done"] and v["site"] > 0), key=lambda v: v["id"])
    events = [{
        "visit_id": v["id"], "effect": "move_trip", "eur": 0, "minutes": v["drive"] + v["site"],
        "into_visit_id": None, "why": f"{PLANNED[v['type']]} done in the summer peak",
    } for v in visits]
    return {
        "key": "winter", "label": "Plan work in winter", "claim": "proven",
        "claim_note": "Hours of planned work recorded in the summer peak; shorter summer waits are not proven.",
        "totals": {"events": len(events), "eur": 0, "minutes": sum(e["minutes"] for e in events)},
        "source": "pipeline/winter.py", "events": events,
    }


def occupancy(paris, lyon):
    site_of = {r["matricule"]: r["site"] for r in load_csv("rh/salaries.csv")}
    roster = load_csv("rh/planning_techniciens.csv")
    days = defaultdict(Counter)
    for r in roster:
        days[site_of[r["matricule"]], r["date"][:7]][r["statut"]] += 1
    rostered = {r["matricule"] for r in roster}

    minutes = Counter()
    invalid = 0
    for v in paris:
        # The installation crew is not in the roster. Blank technician: keep, unless an installation.
        on_roster = v["tech"] in rostered or (not v["tech"] and v["type"] != "installation")
        if v["cancelled"] or not on_roster:
            continue
        invalid += v["site"] <= 0 and v["date"] >= YEAR_START
        minutes[PARIS, v["date"][:7]] += v["drive"] + max(0, v["site"])
    for v in lyon:
        # Lyon initials are ambiguous and the installation crew is only in Paris: keep every visit.
        if not v["cancelled"]:
            minutes[LYON, v["date"][:7]] += v["site"]

    agencies = {}
    for site in (PARIS, LYON):
        months = []
        for m in MONTHS:
            worked = days[site, m]["travail"]
            hours, capacity = minutes[site, m] / 60, worked * HOURS_PER_DAY
            months.append({
                "month": m, "days_worked": worked, "hours": round(hours, 1), "capacity_hours": capacity,
                "occupancy_pct": round(100 * hours / capacity, 1), "spare_hours": round(capacity - hours, 1),
                "leave_pct": round(100 * days[site, m]["conge"] / sum(days[site, m].values()), 1),
            })
        hours, capacity = sum(x["hours"] for x in months), sum(x["capacity_hours"] for x in months)
        agencies[CITY[site]] = {"average_pct": round(100 * hours / capacity, 1), "months": months}
    agencies["Paris"]["basis"] = "Driving + on-site"
    agencies["Lyon"]["basis"] = "On-site only: Lyon records no driving time"
    return {
        "hours_per_day": HOURS_PER_DAY, "agencies": agencies,
        "paris_visits_with_invalid_on_site_time": invalid,
        "note": "Cancelled visits and the installation crew excluded. Invalid on-site times count as zero.",
    }


def p1_wait(paris):
    waits, excluded = {"summer": [], "rest": []}, 0
    for v in paris:
        if v["type"] != "depannage" or v["priority"] != "P1" or v["cancelled"] or v["date"] < YEAR_START:
            continue
        hours = (datetime.fromisoformat(v["start"]) - datetime.fromisoformat(v["requested"])).total_seconds() / 3600
        if hours < 0:
            excluded += 1
        else:
            waits["summer" if v["requested"][5:7] in ("07", "08") else "rest"].append(hours)
    return {
        "summer_median_hours": round(median(waits["summer"]), 1), "summer_visits": len(waits["summer"]),
        "rest_median_hours": round(median(waits["rest"]), 1), "rest_visits": len(waits["rest"]),
        "excluded_start_before_request": excluded,
        "note": "Paris P1 breakdowns, Dec 2025 to Nov 2026, request to start, clock hours.",
    }


def load_clients():
    clients = {}
    for r in load_csv("crm/clients_idf_sellsy.csv"):
        clients[r["id_client"]] = (r["raison_sociale"], r["ville"], r["siret"].replace(" ", ""))
    for r in load_csv("crm/clients_lyon_ebp.csv"):
        clients[r["Code"]] = (r["Nom"], r["Ville"], r["Siret"].replace(" ", ""))
    return clients


def work_list(paris, lyon):
    clients = load_clients()
    siret_count = Counter(siret for _, _, siret in clients.values() if siret)
    contracts = {c["contrat_id"]: c for c in load_csv("contrats/contrats_maintenance.csv") if c["statut"] == "actif"}
    machines = load_csv("parc/parc_equipements.csv")

    # Duration of a job: recorded on-site time against machines serviced, plus median driving (Paris only).
    duration = {}
    for city, visits in (("Paris", paris), ("Lyon", lyon)):
        done = [v for v in visits if v["done"] and v["site"] > 0]
        prev = [v for v in done if v["type"] == "preventive" and v["machines"]]
        leak = [v for v in done if v["type"] == "controle_etancheite"]
        slope, base = linear_regression([v["machines"] for v in prev], [v["site"] for v in prev])
        duration[city] = {
            "preventive_base_min": round(base, 1), "preventive_per_machine_min": round(slope, 1),
            "leak_check_min": median(v["site"] for v in leak),
            "driving_min": median(v["drive"] for v in prev + leak) if city == "Paris" else 0,
        }

    attempts, last_done, checks = Counter(), {}, {}
    for v in paris + lyon:
        if v["type"] == "preventive" and not v["cancelled"]:
            attempts[v["client"]] += v["date"] >= YEAR_START
            if v["done"]:
                last_done[v["client"]] = max(v["date"], last_done.get(v["client"], ""))
        elif v["type"] == "controle_etancheite" and v["done"] and v["machine"]:
            checks[v["machine"]] = max(v["date"], checks.get(v["machine"], ""))
    scheduled = {r["client_ref"]: r["date_prevue"]
                 for r in load_csv("interventions/interventions_planifiees.csv") if r["type"] == "preventive"}

    items = []

    def add(kind, item_id, agency, client, machine, contract, last, minutes, **extra):
        name, city, _ = clients[client]
        items.append({"id": item_id, "kind": kind, "agency": agency, "client_ref": client, "customer": name,
                      "city": city, "machine": machine, "contract": contract["contrat_id"],
                      "plan": contract["formule"], "last": last or None, "minutes": round(minutes), **extra})

    preventive_contracts = 0
    for c in contracts.values():
        client = c["client_ref"]
        if c["date_debut"] >= YEAR_START or siret_count[clients[client][2]] > 1:
            continue
        agency = "Lyon" if client.startswith("411LY") else "Paris"
        d, count = duration[agency], int(c["nb_equipements"])
        owed = VISITS_PER_YEAR[c["formule"]] - attempts[client]
        preventive_contracts += owed > 0
        for n in range(1, owed + 1):
            add("preventive", f"PREV-{c['contrat_id']}-{n}", agency, client,
                f"{count} machine{'s' if count > 1 else ''}", c, last_done.get(client),
                d["preventive_base_min"] + d["preventive_per_machine_min"] * count + d["driving_min"],
                scheduled=scheduled.get(client) if n == 1 else None)

    unknown_charge = Counter()
    for e in machines:
        contract = contracts.get(e["contrat_id"])
        if not contract:
            continue
        charge = parse_french_number(e["charge_kg"])
        if e["fluide"] and charge is None:
            unknown_charge[CITY[e["agence"]]] += 1
        tonnes = GWP.get(e["fluide"], 0) * (charge or 0) / 1000
        if tonnes <= 5:
            continue
        interval = 6 if tonnes > 50 else 12
        last = max(e["dernier_controle_etancheite"], checks.get(e["equipement_id"], ""))
        if last < months_before(AS_OF, interval):
            agency = CITY[e["agence"]]
            d = duration[agency]
            add("leak_check", f"LEAK-{e['equipement_id']}", agency, e["client_ref"],
                f"{e['equipement_id']} · {e['type']}", contract, last, d["leak_check_min"] + d["driving_min"],
                interval_months=interval, scheduled=None)

    items.sort(key=lambda i: (i["last"] or "", i["id"]))
    kinds = Counter(i["kind"] for i in items)
    return {
        "as_of": AS_OF,
        "totals": {"preventive_visits": kinds["preventive"], "preventive_contracts": preventive_contracts,
                   "leak_checks": kinds["leak_check"], "hours": round(sum(i["minutes"] for i in items) / 60, 1),
                   "contract_machines_with_unknown_charge": dict(unknown_charge)},
        "duration_model": duration, "items": items,
    }


def check(sim, work):
    assert len({e["visit_id"] for e in sim["events"]}) == sim["totals"]["events"]
    assert all(len(e["why"]) <= 60 for e in sim["events"]) and len(sim["claim_note"]) <= 120
    assert len({i["id"] for i in work["items"]}) == len(work["items"])
    assert all(i["minutes"] > 0 for i in work["items"])
    assert months_before("2026-12-01", 12) == "2025-12-01" and months_before("2026-05-01", 6) == "2025-11-01"


def write(path, data, **kw):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, **kw) + "\n", encoding="utf-8")


def main():
    paris, lyon, repeated = load_visits()
    sim, occ, work = overlay(paris), occupancy(paris, lyon), work_list(paris, lyon)
    check(sim, work)
    kinds = Counter(e["why"].split(" done")[0] for e in sim["events"])
    summary = {
        "summer": {"visits": sim["totals"]["events"], "hours": round(sim["totals"]["minutes"] / 60),
                   "by_type": dict(kinds), "claim": "proven",
                   "definition": "Completed Paris visits, Jul-Aug 2026, valid on-site time, one row per visit ID."},
        "p1_wait": {**p1_wait(paris), "claim": "measured"},
        "august_leave_pct": next(m["leave_pct"] for m in occ["agencies"]["Paris"]["months"] if m["month"] == "2026-08"),
        "repeated_paris_rows_removed": repeated,
    }
    data = ROOT / "public/data"
    write(data / "sim/winter.json", sim, indent=1)
    write(data / "winter/occupancy.json", occ, indent=1)
    write(data / "winter/summary.json", summary, indent=1)
    write(data / "winter/work.json", work)
    print(json.dumps(summary, indent=1))
    for city, a in occ["agencies"].items():
        print(city, a["average_pct"], [(m["month"], m["occupancy_pct"], m["spare_hours"]) for m in a["months"]])
    print("invalid", occ["paris_visits_with_invalid_on_site_time"], work["totals"], work["duration_model"])


if __name__ == "__main__":
    main()
