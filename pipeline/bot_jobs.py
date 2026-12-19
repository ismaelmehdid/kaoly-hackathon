#!/usr/bin/env python3
"""Lyon live schedule (1-5 Dec 2026) + catalogue for the Telegram bot.

Writes identical JSON to lib/bot/_bot/jobs.json and public/data/bot/jobs.json.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))
from load_data import load_csv, parse_french_number  # noqa: E402

by = lambda rel, key: {r[key]: r for r in load_csv(rel)}
machines = by("parc/parc_equipements.csv", "equipement_id")
contracts = by("contrats/contrats_maintenance.csv", "contrat_id")
staff = by("rh/salaries.csv", "matricule")
catalogue = [
    {"ref": p["ref"], "libelle": p["libelle"].strip(), "famille": p["famille"],
     "marque": p["marque"].strip(), "prix_vente_ht": parse_french_number(p["prix_vente_ht"])}
    for p in load_csv("stock/catalogue_pieces.csv")
]
refs = {p["ref"] for p in catalogue}

jobs = []
for r in load_csv("interventions/interventions_planifiees.csv"):
    if r["agence"] != "Vénissieux":  # the schedule names the agency by its depot town
        continue
    part = r["piece_attendue"] or None
    assert part is None or part in refs, f"unknown part {part}"
    m = machines[r["equipement_id"]]
    # Coverage follows the machine's contract, and only while it is active on the visit date.
    c = contracts.get(m["contrat_id"])
    if c and not (c["statut"] == "actif" and c["date_debut"] <= r["date_prevue"]
                  and (not c["date_fin"] or c["date_fin"] >= r["date_prevue"])):
        c = None
    t = staff[r["technicien"]]
    jobs.append({
        "id": r["planif_id"], "date": r["date_prevue"], "slot": r["creneau_prevu"],
        "customer": r["client_nom"], "client_ref": r["client_ref"],
        "machine": {"id": m["equipement_id"], "type": m["type"], "brand": m["marque"], "model": m["modele"]},
        "type": r["type"], "technician": {"id": r["technicien"], "name": f'{t["prenom"]} {t["nom"]}'},
        "status": r["statut"], "expected_part": part, "origin": r["intervention_origine"] or None,
        "contract": {"id": c["contrat_id"], "formule": c["formule"]} if c else None,
        # The schedule has no "added work" field; only the dispatch note can say so.
        "added_check": "étanchéité" in r["notes_dispatch"].lower(),
    })
jobs.sort(key=lambda j: (j["date"], j["slot"], j["id"]))
assert jobs and len({j["id"] for j in jobs}) == len(jobs)

out = json.dumps({"source": "pipeline/bot_jobs.py", "jobs": jobs, "catalogue": catalogue},
                 ensure_ascii=False, separators=(",", ":"))
for p in ("lib/bot/_bot/jobs.json", "public/data/bot/jobs.json"):
    (ROOT / p).parent.mkdir(parents=True, exist_ok=True)
    (ROOT / p).write_text(out + "\n", encoding="utf-8")
print(len(jobs), "jobs,", sum(1 for j in jobs if j["expected_part"]), "with expected part,",
      sum(1 for j in jobs if j["contract"] and j["contract"]["formule"] == "Premium"), "Premium,",
      sum(j["added_check"] for j in jobs), "with added leak check")
