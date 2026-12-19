"""Build history.sqlite: the customer files, machine plates and past visits a dispatcher can check a decision against.

Run from the repo root: python3 -m dispatch.data.build_history
Every value is copied from data/. Lyon job sheets carry no machine id, so those visits are linked to the customer only.
"""
import csv
import re
import sqlite3
from collections import defaultdict
from pathlib import Path

from dispatch import core
from dispatch.evidence import HISTORY

DATA = Path(__file__).parents[2] / "data"
REPAIR = ("depannage", "revisite", "DEP", "REV")


def rows(path: str, delimiter: str = ",") -> list[dict]:
    with (DATA / path).open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f, delimiter=delimiter))


def iso(date: str) -> str | None:
    """15/02/25, 15/02/2025 or 2025-02-15 as 2025-02-15."""
    if m := re.fullmatch(r"(\d\d)/(\d\d)/(\d\d)?(\d\d)", date[:10].strip()):
        return f"20{m[4]}-{m[2]}-{m[1]}" if m[3] in (None, "20") else f"{m[3]}{m[4]}-{m[2]}-{m[1]}"
    return date[:10] if re.match(r"\d{4}-\d\d-\d\d", date) else None


def minutes(text: str) -> int | None:
    """109 in Paris; 1h16 and the like in Lyon. None when the sheet says nothing usable."""
    if m := re.fullmatch(r"(\d+)h(\d\d)", text.strip()):
        return int(m[1]) * 60 + int(m[2])
    return int(float(text)) if re.fullmatch(r"\d+(\.\d+)?", text.strip()) else None


def build() -> None:
    staff = rows("rh/salaries.csv")
    name = {s["matricule"]: f"{s['prenom']} {s['nom']}" for s in staff}
    lyon = defaultdict(list)  # initials are not unique across the company, so only a single Lyon match is used
    for s in staff:
        if s["site"] == "Vénissieux" and s["niveau_technique"]:
            lyon[s["initiales"]].append(f"{s['prenom']} {s['nom']}")
    parts = defaultdict(list)
    for p in rows("interventions/pieces_utilisees.csv"):
        if p["ref_piece"] in core._catalogue and p["ref_piece"] not in parts[p["intervention_id"]]:
            parts[p["intervention_id"]].append(p["ref_piece"])

    customers = [
        (c["id_client"], c["adresse"], c["contact_principal"], c["telephone"], c["segment"], c["siret"].replace(" ", ""), iso(c["date_creation"]))
        for c in rows("crm/clients_idf_sellsy.csv")
    ] + [
        (c["Code"], c["Adresse 1"], "", c["Tél"], c["Catégorie"].capitalize(), c["Siret"].replace(" ", ""), iso(c["Date création"]))
        for c in rows("crm/clients_lyon_ebp.csv", ";")
    ]
    machines = [
        (m["equipement_id"], m["numero_serie"], iso(m["date_mise_en_service"]), m["fluide"], m["charge_kg"], iso(m["dernier_controle_etancheite"]))
        for m in rows("parc/parc_equipements.csv")
    ]
    visits = {}  # the Paris file repeats some rows
    for v in rows("interventions/interventions_idf.csv"):
        if v["statut"] != "terminee":
            continue
        machine = core._machines.get(v["equipement_id"])
        visits[v["intervention_id"]] = (
            v["intervention_id"], v["equipement_id"], v["client_ref"], machine["type"] if machine else "", machine["brand"] if machine else "",
            iso(v["debut_intervention"] or v["date_demande"]), v["date_demande"], v["canal"], v["type"] in REPAIR, v["symptome_client"],
            name.get(v["technicien"], ""), minutes(v["duree_sur_site_min"]), v["resultat"], v["compte_rendu"],
            " ".join(parts[v["intervention_id"]]),
        )
    for v in rows("interventions/interventions_lyon.csv", ";"):
        if not v["Code client"] or not iso(v["Date interv"]):
            continue
        who = lyon[v["Tech"]]
        visits[v["N° bon"]] = (
            v["N° bon"], "", v["Code client"], v["Matériel"], "", iso(v["Date interv"]), f"{iso(v['Date demande'])}{v['Date demande'][10:]}",
            v["Canal"].lower(), v["Type"] in REPAIR, v["Panne signalée"], who[0] if len(who) == 1 else "", minutes(v["Durée"]),
            v["Résultat"], v["Observations"], " ".join(parts[v["N° bon"]]),
        )

    HISTORY.unlink(missing_ok=True)
    db = sqlite3.connect(HISTORY)
    db.executescript("""
        CREATE TABLE customers (id PRIMARY KEY, address, contact, phone, segment, siret, since) WITHOUT ROWID;
        CREATE TABLE machines (id PRIMARY KEY, serial, installed, refrigerant, chargeKg, leakCheck) WITHOUT ROWID;
        CREATE TABLE visits (id PRIMARY KEY, machineId, customerId, type, brand, date, called, channel, repair, words, technician, minutes,
                             outcome, report, parts) WITHOUT ROWID;
    """)
    db.executemany("INSERT INTO customers VALUES (?,?,?,?,?,?,?)", customers)
    db.executemany("INSERT INTO machines VALUES (?,?,?,?,?,?)", machines)
    db.executemany(f"INSERT INTO visits VALUES ({','.join('?' * 15)})", visits.values())
    db.executescript("""
        CREATE INDEX by_machine ON visits (machineId) WHERE machineId != '';
        CREATE INDEX by_customer ON visits (customerId);
        CREATE INDEX by_type ON visits (type) WHERE parts != '' AND repair;
    """)
    db.commit()
    db.execute("VACUUM")
    print(len(customers), "customers,", len(machines), "machines,", len(visits), "visits,", HISTORY.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    build()
