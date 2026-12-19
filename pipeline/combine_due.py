#!/usr/bin/env python3
"""Planned work due per customer, and the 1-5 December 2026 schedule, for /combine/.

Due work (active contracts only, because leak checks and preventive visits are included there):
  scheduled   preventive visits already in interventions_planifiees.csv
  leak        charge (kg) x GWP / 1000 above 5 t CO2 eq.: every 12 months, above 50 t: every 6 months.
              Counted from the last recorded check, or from the in-service date if none is recorded.
              Machines without a recorded charge or refrigerant are skipped: the rule cannot be applied.
  preventive  1 visit a year (Essentiel) or 2 (Confort, Premium), evenly spaced, if the visits done in
              the current contract year are below that number and none is scheduled.
Job lengths are medians of completed visits. Lyon has no driving time, so none is added there.
Run from the repo root: python3 pipeline/combine_due.py
"""
import calendar
from collections import Counter, defaultdict
from datetime import date, timedelta
from statistics import median

from combine import load_csv, load_paris, parse_date, write
from load_data import parse_french_number, parse_lyon_duration_minutes

FIRST, LAST, WINDOW_DAYS = date(2026, 12, 1), date(2026, 12, 5), 30
HORIZON = LAST + timedelta(days=WINDOW_DAYS)
GWP = {"R404A": 3922, "R134a": 1430, "R452A": 2140, "R449A": 1397, "R290": 3, "R744": 1}
VISITS_PER_YEAR = {"Essentiel": 1, "Confort": 2, "Premium": 2}


def add_months(day, months):
    year, month = divmod(day.year * 12 + day.month - 1 + months, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


def check_interval(machine):
    """Months between two leak checks, or None if the rule does not apply or cannot be applied."""
    if not machine["charge_kg"] or machine["fluide"] not in GWP:
        return None
    tonnes = parse_french_number(machine["charge_kg"]) * GWP[machine["fluide"]] / 1000
    return 6 if tonnes > 50 else 12 if tonnes > 5 else None


def main():
    assert add_months(date(2026, 8, 31), 6) == date(2027, 2, 28)
    assert check_interval({"charge_kg": "21.87", "fluide": "R404A"}) == 6
    assert check_interval({"charge_kg": "1", "fluide": "R404A"}) is None

    paris = [v for v in load_paris() if v["statut"] == "terminee"]
    lyon = {r["N° bon"]: r for r in load_csv("interventions/interventions_lyon.csv") if r["Etat"] == "TERMINEE"}.values()
    customers = {}
    for c in load_csv("crm/clients_idf_sellsy.csv"):
        customers[c["id_client"]] = {"name": c["raison_sociale"], "city": c["ville"], "agency": "Paris", "due": []}
    for c in load_csv("crm/clients_lyon_ebp.csv"):
        customers[c["Code"]] = {"name": c["Nom"], "city": c["Ville"], "agency": "Lyon", "due": []}

    # Last leak check per machine and preventive dates per customer, from the visit records.
    checked, preventive, skills = {}, defaultdict(list), defaultdict(Counter)
    for v in paris:
        day = v["start"].date()
        if v["technicien"]:
            skills[v["technicien"]][v["type"]] += 1
        if v["type"] == "controle_etancheite":
            checked[v["equipement_id"]] = max(day, checked.get(v["equipement_id"], day))
        elif v["type"] == "preventive":
            preventive[v["client_ref"]].append(day)
    for r in lyon:
        day = parse_date(r["Date interv"])
        if r["Type"] == "CTRL FLUIDE" and r["Matériel"].startswith("EQ-"):
            checked[r["Matériel"]] = max(day, checked.get(r["Matériel"], day))
        elif r["Type"] == "PREV":
            preventive[r["Code client"]].append(day)

    def mid(values):
        return round(median(values))

    valid = [v for v in paris if v["valid"]]
    lyon_min = defaultdict(list)
    for r in lyon:
        minutes = parse_lyon_duration_minutes(r["Durée"])
        if minutes and minutes > 0:
            lyon_min[r["Type"]].append(minutes)
    prev_by_count = defaultdict(list)
    for v in valid:
        if v["type"] == "preventive":
            prev_by_count[int(v["nb_equipements"])].append(v["site"])
    prev_minutes = {n: mid(m) for n, m in prev_by_count.items() if len(m) >= 10}
    minutes = {
        "Paris": {"drive": mid([v["drive"] for v in valid]),
                  **{k: mid([v["site"] for v in valid if v["type"] == t]) for k, t in
                     (("breakdown", "depannage"), ("return", "revisite"), ("leak", "controle_etancheite"))}},
        "Lyon": {"drive": None, **{k: mid(lyon_min[t]) for k, t in
                                   (("breakdown", "DEP"), ("return", "RETOUR"), ("leak", "CTRL FLUIDE"))}}}

    def prev_length(contract):
        return prev_minutes[min(prev_minutes, key=lambda n: (abs(n - int(contract["nb_equipements"])), n))]

    active = {c["contrat_id"]: c for c in load_csv("contrats/contrats_maintenance.csv") if c["statut"] == "actif"}
    contract_of = {c["client_ref"]: c for c in active.values()}
    schedule, has_scheduled = [], set()
    for r in load_csv("interventions/interventions_planifiees.csv"):
        contract = contract_of.get(r["client_ref"])
        agency = "Paris" if r["agence"] == "Gennevilliers" else "Lyon"
        kind = {"preventive": "preventive", "revisite": "return", "depannage": "breakdown"}[r["type"]]
        length = minutes[agency].get(kind) or (prev_length(contract) if contract else prev_minutes[1])
        schedule.append({"id": r["planif_id"], "date": r["date_prevue"], "slot": r["creneau_prevu"],
                         "customer": r["client_ref"], "kind": kind, "tech": r["technicien"], "min": length})
        customers.setdefault(r["client_ref"], {"name": r["client_nom"], "city": "", "agency": agency, "due": []})
        if kind == "preventive":
            has_scheduled.add(r["client_ref"])
            customers[r["client_ref"]]["due"].append({
                "id": r["planif_id"], "kind": "scheduled", "due": r["date_prevue"], "min": length,
                "source": f'{r["planif_id"]}, {contract["contrat_id"] if contract else "no active contract"}'})

    for ref, contract in contract_of.items():
        per_year = VISITS_PER_YEAR[contract["formule"]]
        year_start = parse_date(contract["dernier_renouvellement"]) or parse_date(contract["date_debut"])
        done = sum(day >= year_start for day in preventive[ref])
        last = max(preventive[ref], default=None)
        due = add_months(max(last, parse_date(contract["date_debut"])) if last else year_start, 12 // per_year)
        customers[ref]["plan"] = contract["formule"]
        if ref not in has_scheduled and done < per_year and due <= HORIZON:
            customers[ref]["due"].append({
                "id": f'PREV-{contract["contrat_id"]}', "kind": "preventive", "due": due.isoformat(),
                "min": prev_length(contract),
                "source": f'{contract["contrat_id"]} {contract["formule"]}: {done} of {per_year} done since {year_start}'})

    unknown = Counter()
    for m in load_csv("parc/parc_equipements.csv"):
        if m["contrat_id"] not in active:
            continue
        agency = "Paris" if m["agence"] == "Gennevilliers" else "Lyon"
        if m["fluide"] and not m["charge_kg"]:
            unknown[agency] += 1
        months = check_interval(m)
        if not months:
            continue
        recorded = [d for d in (parse_date(m["dernier_controle_etancheite"]), checked.get(m["equipement_id"])) if d]
        base = max(recorded) if recorded else parse_date(m["date_mise_en_service"])
        if not base or add_months(base, months) > HORIZON:
            continue
        since = f"last check {base}" if recorded else f"no check on record, in service {base}"
        customers[m["client_ref"]]["due"].append({
            "id": f'LEAK-{m["equipement_id"]}', "kind": "leak", "due": add_months(base, months).isoformat(),
            "min": minutes[agency]["leak"], "what": f'{m["type"]}, {m["localisation"]}'.strip(", "),
            "recorded": bool(recorded), "source": f'{m["equipement_id"]}: {since}, every {months} months'})

    order = {"scheduled": 0, "preventive": 1, "leak": 2}
    for c in customers.values():
        # Machines with a recorded check come before those with none.
        c["due"].sort(key=lambda d: (order[d["kind"]], not d.get("recorded", True), d["due"], d["id"]))

    working = defaultdict(list)
    for r in load_csv("rh/planning_techniciens.csv"):
        if FIRST.isoformat() <= r["date"] <= LAST.isoformat() and r["statut"] == "travail":
            working[r["matricule"]].append(r["date"])
    techs = [{"id": s["matricule"], "name": f'{s["prenom"]} {s["nom"]}',
              "agency": "Paris" if s["site"] == "Gennevilliers" else "Lyon", "days": sorted(working[s["matricule"]]),
              # Lyon signs with initials that are not unique, so its work history cannot be tied to a person.
              "done": {"preventive": skills[s["matricule"]]["preventive"],
                       "leak": skills[s["matricule"]]["controle_etancheite"]} if s["site"] == "Gennevilliers" else None}
             for s in load_csv("rh/salaries.csv")
             if s["poste"].startswith("Technicien") and s["service"] == "Technique" and working[s["matricule"]]]

    due = [d for c in customers.values() for d in c["due"]]
    write("combine/due.json", {
        "dates": [(FIRST + timedelta(days=i)).isoformat() for i in range(5)], "window_days": WINDOW_DAYS,
        "day_limit_min": 420, "minutes": minutes, "unknown_charge": unknown,
        "counts": Counter(d["kind"] for d in due),
        "customers": customers, "techs": techs, "schedule": schedule})
    print(minutes, prev_minutes)
    print("Due", Counter(d["kind"] for d in due), "no check on record",
          sum(not d.get("recorded", True) for d in due), "unknown charge", dict(unknown))
    print("Scheduled technicians missing from the list:", {s["tech"] for s in schedule} - {t["id"] for t in techs})
    tdays = {(t["id"], d) for t in techs for d in t["days"]}
    print("Scheduled on a non-working day:", [s["id"] for s in schedule if (s["tech"], s["date"]) not in tdays])
    print("Non-preventive scheduled jobs with due work:",
          sum(bool(customers[s["customer"]]["due"]) for s in schedule if s["kind"] != "preventive"))


if __name__ == "__main__":
    main()
