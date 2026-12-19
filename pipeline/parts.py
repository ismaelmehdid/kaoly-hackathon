#!/usr/bin/env python3
"""Missing parts: facts, part prediction, stock check data and the simulation overlay.

Run from the repository root: python3 pipeline/parts.py
"""
import json
import math
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))
from load_data import load_csv  # noqa: E402
from parts_model import NaiveBayes  # noqa: E402

OUT = ROOT / "public/data/parts"
SPLIT = "2026-06-01"       # test jobs were called in on or after this day
VALIDATION = "2026-03-01"  # alpha and temperature are chosen on March-May 2026, never on the test jobs
REF = re.compile(r"[A-Z]+-[A-Z]{3}-\d+")


def save(path, data, indent=1):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":")) + "\n")


def minutes(visit):
    """(driving, on site), or None when a recorded time is missing or not positive."""
    drive, site = visit["trajet_min"], visit["duree_sur_site_min"]
    if drive.isdigit() and site.isdigit() and int(drive) > 0 and int(site) > 0:
        return int(drive), int(site)
    return None


def hit(model, job):
    return job["part"] in [p for p, _ in model.predict(job)[:3]]


def accuracy(model, jobs):
    """Counts of jobs whose fitted part is first, and in the first three."""
    ranked = [[p for p, _ in model.predict(j)[:3]] for j in jobs]
    miss = [(r, j) for r, j in zip(ranked, jobs) if j["missing"]]
    share = lambda rows, k: round(sum(j["part"] in r[:k] for r, j in rows) / len(rows), 4)
    rows = list(zip(ranked, jobs))
    return {"top3_all": share(rows, 3), "top3_missing": share(miss, 3), "top1_all": share(rows, 1), "top1_missing": share(miss, 1)}


def log_loss(model, jobs):
    """Over parts the model knows; used only to make the shown probabilities honest."""
    p = [dict(model.predict(j)).get(j["part"]) for j in jobs]
    p = [x for x in p if x is not None]
    return -sum(math.log(max(x, 1e-12)) for x in p) / len(p)


# --- load ---------------------------------------------------------------------------------------
# 326 Paris rows are exact duplicates: one row per visit ID.
visits = {}
for row in load_csv("interventions/interventions_idf.csv"):
    visits.setdefault(row["intervention_id"], row)
lyon = load_csv("interventions/interventions_lyon.csv")
machines = {m["equipement_id"]: m for m in load_csv("parc/parc_equipements.csv")}
catalogue = {c["ref"]: c for c in load_csv("stock/catalogue_pieces.csv")}
vans = load_csv("stock/stock_vehicules.csv")
used = load_csv("interventions/pieces_utilisees.csv")
kit = {v["ref"] for v in vans if int(v["quantite_cible_kit"]) > 0}


def is_missing(v):
    return v["type"] == "depannage" and v["statut"] == "terminee" and v["resultat"] == "piece_a_commander"


# One job = one part fitted in Paris. The call is the first visit when the return is linked to it.
# Only what the dispatcher knows at the call goes in: machine type, brand, symptom.
jobs = []
for u in used:
    fitted = visits.get(u["intervention_id"])
    if not fitted:
        continue  # Lyon
    first = visits.get(fitted["intervention_origine"], fitted)
    machine = machines.get(first["equipement_id"] or fitted["equipement_id"], {})
    jobs.append({
        "type": machine.get("type", ""), "brand": machine.get("marque", ""), "symptom": first["symptome_client"],
        "part": u["ref_piece"], "call": first["date_demande"], "fitted": fitted["debut_intervention"],
        "missing": first is not fitted and is_missing(first), "return": fitted, "first": first,
    })
jobs.sort(key=lambda j: (j["fitted"], j["return"]["intervention_id"]))

# --- facts --------------------------------------------------------------------------------------
breakdowns = [v for v in visits.values() if v["type"] == "depannage" and v["statut"] == "terminee"]
missing = {v["intervention_id"]: v for v in breakdowns if is_missing(v)}
returns = [v for v in visits.values() if v["intervention_origine"] in missing]
done = [v for v in returns if v["statut"] == "terminee"]
timed = [minutes(v) for v in done if minutes(v)]
noted = [next((r for r in REF.findall(v["compte_rendu"]) if r in catalogue), None) for v in missing.values()]
lyon_breakdowns = [v for v in lyon if v["Type"] == "DEP"]

# --- model choice and test ----------------------------------------------------------------------
before = [j for j in jobs if j["fitted"] < VALIDATION]
valid = [j for j in jobs if VALIDATION <= j["call"] and j["fitted"] < SPLIT]
alpha = max((0.1, 0.2, 0.4, 0.7), key=lambda a: accuracy(NaiveBayes(a).fit(before), valid)["top3_all"])
temperature = min((1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0), key=lambda t: log_loss(NaiveBayes(alpha, t).fit(before), valid))

train = [j for j in jobs if j["fitted"] < SPLIT]
test = [j for j in jobs if j["call"] >= SPLIT]
rows = []
for name, use in (("Symptom only", ("symptom",)), ("Machine type and brand only", ("machine",)),
                  ("Machine type, brand and symptom", ("machine", "symptom"))):
    rows.append({"information": name, **accuracy(NaiveBayes(alpha, temperature, use).fit(train), test)})
model = NaiveBayes(alpha, temperature).fit(train)
sure = [(sum(p for _, p in model.predict(j)[:3]), hit(model, j)) for j in test]
bands = []
for low, high in ((0, .5), (.5, .7), (.7, .85), (.85, 1.01)):
    band = [x for x in sure if low <= x[0] < high]
    if band:
        bands.append({"from": low, "to": min(high, 1), "jobs": len(band), "shown": round(sum(p for p, _ in band) / len(band), 3),
                      "correct": round(sum(h for _, h in band) / len(band), 3)})
save(OUT / "metrics.json", {
    "claim": "measured", "agency": "Paris", "split": SPLIT, "train_jobs": len(train), "test_jobs": len(test),
    "test_missing_jobs": sum(j["missing"] for j in test), "alpha": alpha, "temperature": temperature,
    "tuned_on": "Jobs from March to May 2026", "rows": rows, "top3_probability_check": bands,
    "spec": {"train_jobs": 5456, "test_jobs": 2103, "top3_all": 0.72, "top3_missing": 0.69},
    "note": "Test jobs were called in on or after the split. No prediction result is claimed for Lyon.",
})

# --- overlay: walk forward, one model per month of the first call ---------------------------------
by_month = defaultdict(list)
for j in jobs:
    if j["missing"]:
        by_month[j["call"][:7]].append(j)
walk, pending, events = NaiveBayes(alpha, temperature), list(jobs), []
scored = bad_time = 0
drive_total = 0
for month in sorted(by_month):
    while pending and pending[0]["fitted"] < month:  # only parts fitted before the month starts
        walk.add(pending.pop(0))
    for j in by_month[month]:
        if not walk.n:
            continue
        scored += 1
        if not hit(walk, j):
            continue
        times = minutes(j["return"])
        if not times:
            bad_time += 1
            continue
        drive_total += times[0]
        events.append({"visit_id": j["return"]["intervention_id"], "effect": "remove_trip", "eur": 0, "minutes": sum(times),
                       "into_visit_id": j["first"]["intervention_id"], "why": f"{j['part']} was in the top 3 at the call"})
events.sort(key=lambda e: e["visit_id"])
total = sum(e["minutes"] for e in events)
overlay = {
    "key": "parts", "label": "Load right part", "claim": "simulated",
    "claim_note": "Recorded driving + on-site time of the return. No stock history, so avoided returns are not proven.",
    "totals": {"events": len(events), "eur": 0, "minutes": total}, "source": "pipeline/parts.py", "events": events,
}
assert len({e["visit_id"] for e in events}) == len(events)
assert len(overlay["claim_note"]) <= 120 and all(len(e["why"]) <= 60 for e in events)
assert all(e["into_visit_id"] in missing for e in events)
save(ROOT / "public/data/sim/parts.json", overlay)

save(OUT / "facts.json", {
    "paris": {"breakdowns": len(breakdowns), "part_to_order": len(missing), "returns_linked": len(returns), "returns_completed": len(done),
              "returns_timed": len(timed), "returns_hours": round(sum(map(sum, timed)) / 60),
              "missing_not_in_kit": round(sum(r not in kit for r in noted) / len(noted), 3)},
    "lyon": {"breakdowns": len(lyon_breakdowns), "part_to_order": sum(v["Résultat"] == "piece a commander" for v in lyon_breakdowns)},
    "simulated": {"returns": len(events), "of_completed_returns": len(done), "with_logged_part": sum(len(v) for v in by_month.values()),
                  "scored_out_of_sample": scored, "hit_without_valid_time": bad_time, "hours": round(total / 60), "driving_hours": round(drive_total / 60)},
})

# --- export for the page ------------------------------------------------------------------------
live = NaiveBayes(alpha, temperature).fit(jobs)  # all history; the presets are December 2026 jobs
parts = sorted(live.n)
index = {p: i for i, p in enumerate(parts)}
save(OUT / "model.json", {
    "alpha": alpha, "temperature": temperature, "jobs": len(jobs), "parts": parts,
    "n": [live.n[p] for p in parts], "total": [live.total[p] for p in parts],
    "counts": {f: [x for p in sorted(live.counts[f]) for x in (index[p], live.counts[f][p])] for f in sorted(live.vocab)},
}, None)

shelf = {s["ref"]: s for s in load_csv("stock/stock_magasins.csv")}
van = defaultdict(dict)
for v in vans:
    van[v["technicien"]][v["ref"]] = [int(v["quantite"]), int(v["quantite_cible_kit"])]
staff = {s["matricule"]: s for s in load_csv("rh/salaries.csv")}
save(OUT / "stock.json", {
    "parts": {r: [c["libelle"], float(c["prix_vente_ht"]), int(shelf[r]["stock_gennevilliers"]), int(shelf[r]["stock_venissieux"])]
              for r, c in catalogue.items() if r in shelf},
    "vans": {t: {"name": f"{staff[t]['prenom']} {staff[t]['nom']}", "site": staff[t]["site"], "stock": van[t]} for t in sorted(van)},
    "types": sorted({m["type"] for m in machines.values()}), "brands": sorted({m["marque"] for m in machines.values()}),
}, None)

lyon_visits = {v["N° bon"]: v for v in lyon}
presets = []
for p in load_csv("interventions/interventions_planifiees.csv"):
    if p["type"] not in ("depannage", "revisite"):
        continue
    origin, machine = p["intervention_origine"], machines.get(p["equipement_id"], {})
    first = visits.get(origin, {}).get("symptome_client") or lyon_visits.get(origin, {}).get("Panne signalée", "")
    presets.append({"id": p["planif_id"], "date": p["date_prevue"], "slot": p["creneau_prevu"], "site": p["agence"], "client": p["client_nom"],
                    "kind": p["type"], "status": p["statut"], "tech": p["technicien"], "type": machine.get("type", ""),
                    "brand": machine.get("marque", ""), "symptom": first, "known_part": p["piece_attendue"], "origin": origin})
save(OUT / "presets.json", presets, None)

# Fixed cases so the browser model can be checked against this one.
save(OUT / "check.json", [{"type": j["type"], "brand": j["brand"], "symptom": j["symptom"],
                           "top3": [[p, round(x, 6)] for p, x in live.predict(j)[:3]]} for j in jobs[::400]])
print(json.dumps({"metrics": json.loads((OUT / "metrics.json").read_text()), "facts": json.loads((OUT / "facts.json").read_text()),
                  "presets": Counter((p["site"], p["kind"], bool(p["symptom"]), bool(p["type"])) for p in presets).most_common().__repr__()}, indent=1, ensure_ascii=False))
