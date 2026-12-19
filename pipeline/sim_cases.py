#!/usr/bin/env python3
"""One real job per solution, Before against After -> public/data/sim/cases.json.

Run from the repo root: python3 pipeline/sim_cases.py
Selection rule (each key): keep the overlay events whose records tell the whole story, then take the one
closest to the overlay's median (minutes, or euros for billing), then the shortest gap, then the lowest id.
"""
import csv
import json
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))
from load_data import load_csv, parse_french_number, parse_lyon_duration_minutes  # noqa: E402

SIM = ROOT / "public" / "data" / "sim"
PARIS = {r["intervention_id"]: r for r in load_csv("interventions/interventions_idf.csv")}
LYON = {r["N° bon"]: r for r in load_csv("interventions/interventions_lyon.csv")}
CLIENTS = {r["id_client"]: r for r in load_csv("crm/clients_idf_sellsy.csv")}
CLIENTS_LYON = {r["Code"]: r for r in load_csv("crm/clients_lyon_ebp.csv")}
MACHINES = {r["equipement_id"]: r for r in load_csv("parc/parc_equipements.csv")}
NAMES = {r["ref"]: r["libelle"] for r in load_csv("stock/catalogue_pieces.csv")}
USED = {}
for _r in load_csv("interventions/pieces_utilisees.csv"):
    USED.setdefault(_r["intervention_id"], []).append(_r["ref_piece"])

# English for the French values that the chosen cases show. A missing entry fails the build.
EN = {}


def en(text):
    assert text in EN, f"add translation for {text!r}"
    return EN[text]


def overlay(key):
    return json.loads((SIM / f"{key}.json").read_text(encoding="utf-8"))


def num(text):
    return int(text) if text else None


def start(v):
    return datetime.fromisoformat(v["debut_intervention"])


def complete(*visits):
    return all(v and v["statut"] == "terminee" and v["trajet_min"] and v["duree_sur_site_min"]
               and CLIENTS.get(v["client_ref"], {}).get("code_postal", "69")[:2] != "69" for v in visits)


def pick(candidates, typical):
    """candidates: (value, gap_days, id, payload)."""
    assert candidates, "no event matches the rule"
    return min(candidates, key=lambda c: (abs(c[0] - typical), c[1], c[2]))[3]


def drive(to, minutes=None, at=None, visit=None):
    return {"do": "drive", "to": to, "min": minutes, "at": at, "visit": visit}


def out(v):
    at = start(v) - timedelta(minutes=int(v["trajet_min"]))
    return drive("customer", int(v["trajet_min"]), at.strftime("%Y-%m-%d %H:%M"), v["intervention_id"])


def work(v, text):
    return {"do": "work", "min": int(v["duree_sur_site_min"]), "visit": v["intervention_id"], "text": text}


def say(tone, text):
    return {"do": "say", "tone": tone, "text": text}


def wait(a, b):
    until = start(b).date()
    return {"do": "wait", "days": (until - start(a).date()).days, "until": until.isoformat()}


def paris_case(key, title, claim, v, visits, before, after, peak=(0, 0)):
    client = CLIENTS[v["client_ref"]]
    machine = MACHINES[v["equipement_id"]]
    cp = client["code_postal"]
    place = f"Paris {int(cp[3:])}{'er' if cp[3:] == '01' else 'e'}" if cp.startswith("75") else client["ville"]
    call = v["symptome_client"]
    return {
        "key": key, "title": title, "claim": claim, "agency": "paris", "depot": "Gennevilliers",
        "customer": {"name": client["raison_sociale"], "place": place, "segment": en(client["segment"])},
        "machine": f"{en(machine['type'])} {machine['marque']} {machine['modele']}",
        "call": {"fr": call, "en": en(call)} if call else None,
        "visits": [x["intervention_id"] for x in visits],
        "before": before, "after": after,
        "totals": {"before": totals(before, peak[0]), "after": totals(after, peak[1])},
    }


def totals(steps, peak=0):
    legs = [s for s in steps if s["do"] == "drive" and s["to"] == "customer"]
    mins = [s["min"] for s in legs if s["min"] is not None]
    invoices = [s["total"] for s in steps if s["do"] == "invoice"]
    return {"trips": len(legs), "drive": sum(mins) if mins else None,
            "site": sum(s["min"] for s in steps if s["do"] == "work"),
            "eur": round(sum(invoices), 2), "peak": peak}


def saved(case):
    return sum((case["totals"]["before"][k] or 0) - (case["totals"]["after"][k] or 0) for k in ("drive", "site"))


def parts_case():
    """Return within 30 days, one part fitted, that part named in the first visit's report and in the prediction."""
    data = overlay("parts")
    found = []
    for e in data["events"]:
        a, b = PARIS.get(e["into_visit_id"]), PARIS.get(e["visit_id"])
        ref = e["why"].split()[0]
        if not complete(a, b) or b["intervention_origine"] != a["intervention_id"]:
            continue
        gap = (start(b).date() - start(a).date()).days
        # Ordinary trips only: an hour of driving at most each way.
        if (int(a["trajet_min"]) <= 60 and int(b["trajet_min"]) <= 60 and 0 < gap <= 30 and a["symptome_client"] and a["resultat"] == "piece_a_commander" and b["resultat"] == "resolu"
                and USED.get(b["intervention_id"]) == [ref] and ref in a["compte_rendu"]
                and int(b["trajet_min"]) + int(b["duree_sur_site_min"]) == e["minutes"]):
            found.append((e["minutes"], gap, e["visit_id"], (a, b, ref, e)))
    a, b, ref, e = pick(found, median(x["minutes"] for x in data["events"]))
    before = [out(a), work(a, "Diagnosis"), say("bad", f"Part not in the van: {ref}"), drive("depot"), wait(a, b),
              out(b), work(b, "Fit the part"), say("good", "Fixed on the second visit")]
    after = [{"do": "load", "ref": ref, "name": en(NAMES[ref])}, out(a), work(a, "Repair"),
             say("good", "Fixed on the first visit")]
    case = paris_case("parts", "Missing part", data["claim"], a, [a, b], before, after)
    assert saved(case) == e["minutes"]
    return case


def combine_case():
    """Breakdown with a customer call, then planned work on the same customer within 30 days."""
    data = overlay("combine")
    found = []
    for e in data["events"]:
        a, b = PARIS.get(e["into_visit_id"]), PARIS.get(e["visit_id"])
        if not complete(a, b) or a["client_ref"] != b["client_ref"]:
            continue
        gap = (start(b).date() - start(a).date()).days
        if (0 < gap <= 30 and a["type"] == "depannage" and a["resultat"] == "resolu" and a["symptome_client"]
                and b["type"] in ("controle_etancheite", "preventive") and b["resultat"] == "resolu"
                and int(b["trajet_min"]) == e["minutes"]):
            found.append((e["minutes"], gap, e["visit_id"], (a, b, e)))
    a, b, e = pick(found, median(x["minutes"] for x in data["events"]))
    job = "Leak check" if b["type"] == "controle_etancheite" else "Maintenance"
    before = [out(a), work(a, "Repair"), drive("depot"), wait(a, b), out(b), work(b, job),
              say("bad", "Second trip to the same customer")]
    after = [out(a), work(a, "Repair"), work(b, job), say("good", "Both jobs in one stop")]
    case = paris_case("combine", "Two trips, one customer", data["claim"], a, [a, b], before, after)
    assert saved(case) == e["minutes"]
    return case


def winter_case():
    """Solved preventive visit in July or August."""
    data = overlay("winter")
    found = []
    for e in data["events"]:
        v = PARIS.get(e["visit_id"])
        if complete(v) and v["type"] == "preventive" and v["resultat"] == "resolu" and start(v).month in (7, 8):
            found.append((e["minutes"], 0, e["visit_id"], (v, e)))
    v, e = pick(found, median(x["minutes"] for x in data["events"]))
    assert e["minutes"] in (int(v["duree_sur_site_min"]), int(v["duree_sur_site_min"]) + int(v["trajet_min"]))
    before = [{**out(v), "season": "summer"}, work(v, "Maintenance"), say("bad", "Planned work in the summer peak")]
    after = [{**out(v), "at": None, "season": "winter"}, work(v, "Maintenance"),
             say("good", "Same work, between Oct and Apr")]
    return paris_case("winter", "Summer peak", data["claim"], v, [v], before, after, peak=(e["minutes"], 0))


def billing_case():
    """Physical part, no contract, invoice equals labour plus travel, part not requested before, price near the median."""
    data = overlay("billing")
    events = {e["visit_id"]: e for e in data["events"]}
    found = []
    with open(ROOT / "Ideas" / "unbilled-parts-lyon.csv", encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            e, v = events.get(r["job_sheet"]), LYON.get(r["job_sheet"])
            # Refrigerant refills are left out: a physical part reads more clearly.
            if not e or r["part_ref"].startswith("FLUID") or v["Etat"] != "TERMINEE" or r["contract"] != "none" or not r["invoice"]:
                continue
            paid = [float(r[k] or 0) for k in ("invoiced_eur", "expected_labour_eur", "travel_charged_eur")]
            if (paid[0] == paid[1] + paid[2] and v["Panne signalée"] and r["part_requested_in_previous_60_days"] == "no"
                    and r["part_ref"] in r["technician_note"] and parse_lyon_duration_minutes(v["Durée"])
                    and CLIENTS_LYON.get(v["Code client"], {}).get("Nom") and float(r["catalogue_price_eur"]) == e["eur"]):
                found.append((e["eur"], 0, e["visit_id"], (r, v, e, paid)))
    r, v, e, (invoiced, labour, travel) = pick(found, median(x["eur"] for x in data["events"]))
    client = CLIENTS_LYON[v["Code client"]]
    day = datetime.strptime(v["Date interv"], "%d/%m/%Y" if len(v["Date interv"]) == 10 else "%d/%m/%y").date()
    minutes, ref = parse_lyon_duration_minutes(v["Durée"]), r["part_ref"]
    lines = [["Labour", labour]] + ([["Travel", travel]] if travel else [])
    common = [drive("customer", None, day.isoformat(), r["job_sheet"]),
              {"do": "work", "min": minutes, "visit": r["job_sheet"], "text": "Replace the part"},
              say("info", f"Fitted: {ref}")]
    before = common + [{"do": "invoice", "lines": lines, "total": invoiced}, say("bad", "Part never invoiced")]
    # Same wording as the bot (lib/bot/telegram.js). The film waits here until the viewer answers.
    ask = {"do": "ask", "text": "Telegram: waiting for the technician", "fr": f"{NAMES[ref]} : posé ?"}
    after = common + [ask, {"do": "invoice", "lines": lines + [[f"{en(NAMES[ref])} {ref}", e["eur"]]],
                       "total": round(invoiced + e["eur"], 2)}, say("good", "Part invoiced")]
    case = {
        "key": "billing", "title": "Unbilled part", "claim": data["claim"], "agency": "lyon", "depot": "Vénissieux",
        "customer": {"name": client["Nom"], "place": client["Ville"], "segment": en(client["Catégorie"])},
        "machine": en(v["Matériel"]), "call": {"fr": v["Panne signalée"], "en": en(v["Panne signalée"])},
        "visits": [r["job_sheet"]], "before": before, "after": after,
        "totals": {"before": totals(before), "after": totals(after)},
    }
    assert round(case["totals"]["after"]["eur"] - case["totals"]["before"]["eur"], 2) == e["eur"]
    return case


def main():
    EN.update(json.loads((ROOT / "pipeline" / "sim_cases_en.json").read_text(encoding="utf-8")))
    cases = [parts_case(), combine_case(), billing_case(), winter_case()]
    for c in cases:
        for s in c["before"] + c["after"]:
            limit = {"work": 24, "say": 34}.get(s["do"])
            assert not limit or len(s["text"]) <= limit, s["text"]
    text = json.dumps({"cases": cases}, ensure_ascii=False, separators=(",", ":"))
    (SIM / "cases.json").write_text(text + "\n", encoding="utf-8")
    for c in cases:
        print(json.dumps(c, ensure_ascii=False))


if __name__ == "__main__":
    main()
