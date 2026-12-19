#!/usr/bin/env python3
"""Build lib/core/data/*.json, the bundle behind lib/core/index.ts.

Run from the repository root: python3 pipeline/core.py
Large tables are tab-separated text inside JSON: smaller, and TypeScript does not infer a type per row.
"""
import json
import shutil
import sys
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))
from load_data import load_csv, parse_lyon_duration_minutes  # noqa: E402

OUT = ROOT / "lib/core/data"
DAYS = [f"2026-12-0{d}" for d in range(1, 6)]
AGENCY = {"Gennevilliers": "idf", "Vénissieux": "lyon"}
DEPOTS = {"idf": "92230", "lyon": "69200"}


def save(name, data):
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def table(rows):
    cells = [[" ".join(str(c).split()) for c in row] for row in rows]
    return "\n".join("\t".join(row) for row in cells)


class Index(dict):
    """Value to its position in a lookup list."""

    def __missing__(self, value):
        self[value] = len(self)
        return self[value]


# 326 Paris rows are exact duplicates: one row per visit ID.
paris = {v["intervention_id"]: v for v in load_csv("interventions/interventions_idf.csv")}.values()
lyon = load_csv("interventions/interventions_lyon.csv")
fleet = load_csv("parc/parc_equipements.csv")
machines = {m["equipement_id"]: m for m in fleet}
planned = load_csv("interventions/interventions_planifiees.csv")

# --- customers, contracts, fleet --------------------------------------------------------------------
customers = [(c["id_client"], c["raison_sociale"], c["ville"], c["code_postal"], "idf") for c in load_csv("crm/clients_idf_sellsy.csv")]
customers += [(c["Code"], c["Nom"], c["Ville"], c["CP"], "lyon") for c in load_csv("crm/clients_lyon_ebp.csv")]
postcode = {c[0]: c[3] for c in customers}
save("customers.json", {"rows": table(customers)})
save("contracts.json", {"rows": table(
    (c["contrat_id"], c["client_ref"], c["formule"], c["date_debut"], c["date_fin"], c["statut"])
    for c in load_csv("contrats/contrats_maintenance.csv"))})

last = {}
for v in sorted(paris, key=lambda v: v["date_demande"]):
    if v["type"] == "depannage" and v["symptome_client"].strip():
        last[v["equipement_id"]] = v["symptome_client"]
types, brands, places, symptoms = Index(), Index(), Index(), Index()
rows = [(m["equipement_id"], m["client_ref"], types[m["type"]], brands[m["marque"]], m["modele"], places[m["localisation"]], m["contrat_id"],
         symptoms[" ".join(last[m["equipement_id"]].split())] if m["equipement_id"] in last else "") for m in fleet]
save("fleet.json", {"types": list(types), "brands": list(brands), "places": list(places), "symptoms": "\n".join(symptoms), "rows": table(rows)})

# --- technicians ------------------------------------------------------------------------------------
staff = [s for s in load_csv("rh/salaries.csv") if s["poste"].startswith("Technicien")]
roster = {(r["matricule"], r["date"]): r["statut"] for r in load_csv("rh/planning_techniciens.csv") if r["date"] in DAYS}
by_type, by_brand = defaultdict(Counter), defaultdict(Counter)
for v in paris:
    if v["statut"] == "terminee" and v["equipement_id"] in machines:
        m = machines[v["equipement_id"]]
        by_type[v["technicien"]][m["type"]] += 1
        by_brand[v["technicien"]][m["marque"]] += 1
lyon_visits = Counter(v["Tech"] for v in lyon if v["Type"] == "DEP" and v["Etat"] == "TERMINEE")
# Leavers count too: their initials would make a current technician's history ambiguous.
shared = Counter(s["initiales"] for s in staff if s["site"] == "Vénissieux")
jobs = defaultdict(list)
for p in planned:
    jobs[p["technicien"]].append([p["date_prevue"], p["creneau_prevu"], postcode[p["client_ref"]], p["equipement_id"]])
vans = defaultdict(dict)
for v in load_csv("stock/stock_vehicules.csv"):
    if int(v["quantite"]) > 0:
        vans[v["technicien"]][v["ref"]] = int(v["quantite"])
technicians = []
for s in staff:
    if s["date_sortie"]:
        continue
    t, agency = s["matricule"], AGENCY[s["site"]]
    technicians.append({
        "id": t, "name": f"{s['prenom']} {s['nom']}", "agency": agency, "level": s["niveau_technique"],
        "roster": {d: roster[t, d] for d in DAYS if (t, d) in roster}, "jobs": sorted(jobs[t]),
        "byType": by_type[t] if agency == "idf" else {}, "byBrand": by_brand[t] if agency == "idf" else {},
        # null: two Lyon technicians share these initials, so the visits cannot be attributed
        "lyonVisits": lyon_visits[s["initiales"]] if agency == "lyon" and shared[s["initiales"]] == 1 else None,
        "van": vans[t],
    })
save("technicians.json", technicians)

# --- open requests ----------------------------------------------------------------------------------
# The CRM holds duplicate records of one customer (CLI-30051 is CLI-12443). The machine and its contract
# are linked to one of them, so the request points to that one when name and city agree.
record = {c[0]: (c[1].casefold(), c[2].casefold()) for c in customers}


def owner(p):
    ref = machines[p["equipement_id"]]["client_ref"]
    assert record[ref] == record[p["client_ref"]], f"{p['planif_id']}: machine of another customer"
    return ref


save("requests.json", [
    {"id": p["planif_id"], "date": p["date_prevue"], "slot": p["creneau_prevu"], "agency": AGENCY[p["agence"]], "customerId": owner(p),
     "customerName": p["client_nom"], "machineId": p["equipement_id"], "priority": p["priorite"], "assignedTechnicianId": p["technicien"]}
    for p in sorted(planned, key=lambda p: (p["date_prevue"], p["creneau_prevu"], p["planif_id"]))
    if p["type"] == "depannage" and p["statut"] == "planifiee"])

# --- parts, places, durations -----------------------------------------------------------------------
shelf = {s["ref"]: s for s in load_csv("stock/stock_magasins.csv")}
# ref -> [name, price, stock Gennevilliers, stock Vénissieux, reorder level]
save("catalogue.json", {c["ref"]: [c["libelle"].strip(), float(c["prix_vente_ht"]), *(int(shelf[c["ref"]][k]) for k in (
    "stock_gennevilliers", "stock_venissieux", "seuil_reappro"))] for c in load_csv("stock/catalogue_pieces.csv")})

points = defaultdict(list)
for path in sorted((ROOT / "pipeline/geo").glob("*.json")):
    for town in json.loads(path.read_text(encoding="utf-8")):
        for code in town["codesPostaux"]:
            points[code].append(town["centre"]["coordinates"])
needed = sorted(set(postcode.values()) | set(DEPOTS.values()))
centroids = {c: [round(sum(p[i] for p in points[c]) / len(points[c]), 4) for i in (0, 1)] for c in needed}

minutes = defaultdict(list)
for v in paris:
    if v["type"] == "depannage" and v["statut"] == "terminee" and v["equipement_id"] in machines and int(v["duree_sur_site_min"]) > 0:
        minutes[machines[v["equipement_id"]]["type"]].append(int(v["duree_sur_site_min"]))
lyon_minutes = [parse_lyon_duration_minutes(v["Durée"]) for v in lyon if v["Type"] == "DEP" and v["Etat"] == "TERMINEE"]
fluid = [float(u["quantite"]) for u in load_csv("interventions/pieces_utilisees.csv") if u["ref_piece"].startswith("FLUID-")]
save("facts.json", {
    "depots": DEPOTS, "centroids": centroids,
    "minutes": {"idf": {t: median(m) for t, m in sorted(minutes.items())}, "idfAll": median(x for m in minutes.values() for x in m),
                "lyon": median(m for m in lyon_minutes if m and m > 0)},
    "fluidKg": median(fluid),  # refrigerant is priced per kg; every other part is used one at a time
})
shutil.copy(ROOT / "public/data/parts/model.json", OUT / "model.json")

assert all(m["client_ref"] in postcode for m in fleet) and set(types) == set(minutes)
for path in sorted(OUT.glob("*.json")):
    print(f"{path.name:20s}{path.stat().st_size / 1024:8.0f} KB")
print(f"{'total':20s}{sum(p.stat().st_size for p in OUT.glob('*.json')) / 1024:8.0f} KB, {len(technicians)} technicians")
