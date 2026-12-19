#!/usr/bin/env python3
"""Build public/data/sim/base.json and geo.json (formats: pipeline/sim_context.md).

Run from the repo root: python3 pipeline/sim_base.py  (offline, reads pipeline/geo/ cache).
"""
import json
import math
import re
import sys
import unicodedata
from collections import Counter
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))
from load_data import load_csv, parse_french_number, parse_lyon_duration_minutes  # noqa: E402

GEO = ROOT / "pipeline" / "geo"
OUT = ROOT / "public" / "data" / "sim"
START, END = date(2024, 12, 1), date(2026, 11, 30)
DAYS = (END - START).days + 1
DEPOTS = [("paris", "Paris", "Gennevilliers", "92230"), ("lyon", "Lyon", "Vénissieux", "69200")]
TYPES = ["breakdown", "return", "leak_check", "preventive", "install", "quote"]
RESULTS = ["solved", "part_to_order", "not_solved", "quote_to_do", "customer_absent"]
PARIS_TYPE = dict(zip(["depannage", "revisite", "controle_etancheite", "preventive", "installation", "visite_devis"], TYPES))
LYON_TYPE = dict(zip(["DEP", "RETOUR", "CTRL FLUIDE", "PREV", "INSTAL", "VISITE"], TYPES))
RESULT = {"resolu": 0, "piece_a_commander": 1, "non_resolu": 2, "devis_a_faire": 3,
          "piece a commander": 1, "non resolu": 2, "devis a faire": 3, "": -1}
# Hexagon pitch in km per agency: Lyon's served area is far smaller than Paris's.
HEX_KM = {"paris": 2.8, "lyon": 1.2}


def norm(name):
    text = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    text = re.sub(r"\bcedex\b.*", "", text)
    text = re.sub(r"(\d+)\s*(?:er|e|eme)\b(\s*arrondissement)?", r"\1", text)
    text = re.sub(r"\bst\b", "saint", re.sub(r"[^a-z0-9]+", " ", text))
    return text.strip()


def short_label(name):
    m = re.match(r"(Paris|Lyon) (\d+)(er|e) Arrondissement$", name)
    return f"{m[1]} {m[2]}{m[3]}" if m else name


def load_communes():
    """All cached communes; Paris and Lyon are replaced by their arrondissements."""
    communes = {}
    for path in sorted(GEO.glob("*.json")):
        for c in json.loads(path.read_text(encoding="utf-8")):
            if c["code"] not in ("75056", "69123"):
                communes[c["code"]] = c
    return [communes[k] for k in sorted(communes)]


COMMUNES = load_communes()
BY_POSTCODE = {}
for _c in COMMUNES:
    for _p in _c["codesPostaux"]:
        BY_POSTCODE.setdefault(_p, []).append(_c)


def centroid(communes):
    weights = [c.get("population") or 1 for c in communes]
    return tuple(sum(w * c["centre"]["coordinates"][i] for w, c in zip(weights, communes)) / sum(weights) for i in (0, 1))


def locate(postcode, city):
    """-> (label, lon, lat) or None when the postcode is unknown."""
    found = BY_POSTCODE.get(postcode)
    if not found:
        return None
    named = [c for c in found if norm(c["nom"]) == norm(city)] if len(found) > 1 else found
    if named:
        return (short_label(named[0]["nom"]), *centroid(named[:1]))
    biggest = max(found, key=lambda c: c.get("population") or 0)
    return (short_label(biggest["nom"]), *centroid(found))


def project(lon, lat, origin):
    lon0, lat0 = origin
    x = (lon - lon0) * 111.320 * math.cos(math.radians(lat0))
    z = (lat0 - lat) * 110.574
    return x, z


def hull(points):
    pts = sorted(set(points))

    def half(seq):
        out = []
        for p in seq:
            while len(out) > 1 and (out[-1][0] - out[-2][0]) * (p[1] - out[-2][1]) - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0]) <= 0:
                out.pop()
            out.append(p)
        return out[:-1]

    return half(pts) + half(pts[::-1])


def hull_distance(p, poly):
    """0 inside the convex polygon, else distance to its outline."""
    inside, best = True, math.inf
    for a, b in zip(poly, poly[1:] + poly[:1]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        if dx * (p[1] - a[1]) - dy * (p[0] - a[0]) < 0:
            inside = False
        t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
        best = min(best, math.dist(p, (a[0] + t * dx, a[1] + t * dy)))
    return 0.0 if inside else best


def hex_cells(hex_km, served, land, customers):
    """Pointy-top grid: cells inside the served hull (plus a rim) that have a commune centroid nearby."""
    outline = hull(served)
    row_h = hex_km * math.sqrt(3) / 2
    reach = 1.5 * hex_km
    xs, zs = [p[0] for p in served], [p[1] for p in served]
    cells = {}
    for row in range(math.floor((min(zs) - reach) / row_h), math.ceil((max(zs) + reach) / row_h) + 1):
        shift = hex_km / 2 if row % 2 else 0.0
        for col in range(math.floor((min(xs) - reach) / hex_km) - 1, math.ceil((max(xs) + reach) / hex_km) + 1):
            p = (col * hex_km + shift, row * row_h)
            near_served = any(math.dist(p, q) <= reach for q in served)
            if near_served or (hull_distance(p, outline) <= hex_km and any(math.dist(p, q) <= reach for q in land)):
                cells[p] = 0
    # Join outlying islands (Givors) to the mainland so the landmass is continuous.
    while True:
        island, rest = [next(iter(cells))], set(cells)
        rest.discard(island[0])
        for a in island:
            touching = sorted(q for q in rest if math.dist(a, q) < hex_km * 1.1)
            rest.difference_update(touching)
            island += touching
        if not rest:
            break
        a, b = min(((a, b) for a in island for b in sorted(rest)), key=lambda ab: (math.dist(*ab), ab))
        # Step one neighbouring cell from a towards b.
        angle = math.radians(round(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) / 60) * 60)
        row = round((a[1] + hex_km * math.sin(angle)) / row_h)
        shift = hex_km / 2 if row % 2 else 0.0
        col = round((a[0] + hex_km * math.cos(angle) - shift) / hex_km)
        step = (col * hex_km + shift, row * row_h)
        assert step not in cells, "bridge does not progress"
        cells[step] = 0
    for point, n in customers:
        cell = min(cells, key=lambda c: math.dist(c, point))
        assert math.dist(cell, point) <= hex_km, (cell, point)
        cells[cell] += n
    return [[round(x, 2), round(z, 2), n] for (x, z), n in sorted(cells.items(), key=lambda kv: (kv[0][1], kv[0][0]))]


def parse_day(raw):
    text = raw.split()[0]
    if "-" in text:
        return date.fromisoformat(text)
    return datetime.strptime(text, "%d/%m/%Y" if len(text.split("/")[2]) == 4 else "%d/%m/%y").date()


def read_visits():
    """-> visits (dicts), per-agency row counts."""
    paris_clients = {r["id_client"]: (r["code_postal"].strip(), r["ville"].strip()) for r in load_csv("crm/clients_idf_sellsy.csv")}
    lyon_clients = {r["Code"]: (r["CP"].strip(), r["Ville"].strip()) for r in load_csv("crm/clients_lyon_ebp.csv")}
    visits, counts = [], []

    rows = load_csv("interventions/interventions_idf.csv")
    unique = {}
    for r in rows:
        first = unique.setdefault(r["intervention_id"], r)
        assert first == r, f"conflicting duplicate {r['intervention_id']}"
    for r in unique.values():
        if r["statut"] == "annulee":
            continue
        assert r["statut"] in ("terminee", "client_absent"), r["statut"]
        start = datetime.fromisoformat(r["debut_intervention"])
        visits.append({
            "id": r["intervention_id"], "day": (start.date() - START).days, "start": start.hour * 60 + start.minute,
            "agency": 0, "client": r["client_ref"], "where": paris_clients.get(r["client_ref"]),
            "type": TYPES.index(PARIS_TYPE[r["type"]]), "tech": r["technicien"],
            "drive": int(r["trajet_min"]) if r["trajet_min"] else None,
            "site": int(r["duree_sur_site_min"]) if r["duree_sur_site_min"] else None,
            "result": 4 if r["statut"] == "client_absent" else RESULT[r["resultat"]],
            "origin": r["intervention_origine"],
        })
    counts.append({"rows": len(rows), "duplicates": len(rows) - len(unique),
                   "cancelled": sum(r["statut"] == "annulee" for r in unique.values())})

    rows = load_csv("interventions/interventions_lyon.csv")
    assert len({r["N° bon"] for r in rows}) == len(rows), "duplicate N° bon"
    for r in rows:
        if r["Etat"] == "ANNULEE":
            continue
        assert r["Etat"] in ("TERMINEE", "CLIENT ABSENT"), r["Etat"]
        visits.append({
            "id": r["N° bon"], "day": (parse_day(r["Date interv"]) - START).days, "start": None,
            "agency": 1, "client": r["Code client"], "where": lyon_clients.get(r["Code client"]),
            "type": TYPES.index(LYON_TYPE[r["Type"]]), "tech": r["Tech"], "drive": None,
            "site": parse_lyon_duration_minutes(r["Durée"]),
            "result": 4 if r["Etat"] == "CLIENT ABSENT" else RESULT[r["Résultat"]],
            "origin": "",
        })
    counts.append({"rows": len(rows), "duplicates": 0, "cancelled": sum(r["Etat"] == "ANNULEE" for r in rows)})

    visits.sort(key=lambda v: (v["day"], v["start"] is None, v["start"] or 0, v["id"]))
    return visits, counts


def link_invoices(visits):
    """Set visit['eur']; return the intervention invoices that point to no visit in the base."""
    by_id = {v["id"]: v for v in visits}
    cents = Counter()
    unlinked = {}
    for agency, path, kind, ref, number, amount, when in [
        ("paris", "finance/factures_idf_sage.csv", ("nature", "intervention"), "intervention_id", "numero", "montant_ht", "date_facture"),
        ("lyon", "finance/factures_lyon_ebp.csv", ("Nature", "INTERVENTION"), "Réf. bon", "N° pièce", "Total HT", "Date"),
    ]:
        rows = load_csv(path)
        assert len({r[number] for r in rows}) == len(rows), f"duplicate invoice number in {path}"
        twice = [k for k, n in Counter(r[ref] for r in rows if r[ref]).items() if n > 1]
        if twice:
            print(f"NOTE {agency}: {len(twice)} visits carry several invoices (summed)")
        lost = {"no_ref": [0, 0], "ref_not_in_base": [0, 0]}
        for r in rows:
            value = round(parse_french_number(r[amount]) * 100)
            if r[ref] in by_id and by_id[r[ref]]["agency"] == (agency == "lyon"):
                cents[r[ref]] += value
            elif r[ref] or r[kind[0]] == kind[1]:
                bucket = lost["ref_not_in_base" if r[ref] else "no_ref"]
                bucket[0] += 1
                bucket[1] += value
        unlinked[agency] = {k: {"invoices": n, "eur": c / 100} for k, (n, c) in lost.items()}
    for v in visits:
        v["eur"] = cents[v["id"]] / 100 if cents[v["id"]] % 100 else cents[v["id"]] // 100
    return unlinked


def build_places(visits):
    """Set visit['place']; return places rows and, per agency, origin + (point, customers) data."""
    origins = []
    for _key, _name, depot, postcode in DEPOTS:
        _label, lon, lat = locate(postcode, depot)
        origins.append((lon, lat))
    seen, missing = {}, Counter()
    for v in visits:
        postcode, city = v["where"] or ("", "")
        hit = locate(postcode, city)
        # A Paris visit to a Lyon-area postcode would stretch the Paris map: not placed.
        if v["agency"] == 0 and postcode.startswith("69"):
            missing["paris visit, 69 postcode"] += 1
            v["key"] = None
        elif not hit:
            missing["unknown client" if not v["where"] else f"unknown postcode {postcode}"] += 1
            v["key"] = None
        else:
            v["key"] = (v["agency"], postcode, hit[0])
            seen[v["key"]] = hit[1:]
    keys = sorted(seen)
    index = {k: i for i, k in enumerate(keys)}
    places, points = [], {}
    for agency, postcode, label in keys:
        x, z = project(*seen[(agency, postcode, label)], origins[agency])
        points[(agency, postcode, label)] = (x, z)
        places.append([agency, postcode, label, round(x, 2), round(z, 2)])
    customers = {}
    for v in visits:
        v["place"] = index[v["key"]] if v["key"] else -1
        if v["key"]:
            customers.setdefault(v["key"], set()).add(v["client"])
    return places, points, customers, origins, missing


def main():
    visits, counts = read_visits()
    unlinked = link_invoices(visits)
    places, points, customers, origins, missing = build_places(visits)

    techs = sorted({v["tech"] for v in visits if v["tech"]})
    tech_index = {t: i for i, t in enumerate(techs)}
    position = {v["id"]: i for i, v in enumerate(visits)}
    origin_dropped = Counter()
    for i, v in enumerate(visits):
        v["tech"] = tech_index.get(v["tech"], -1)
        first = position.get(v["origin"], -1)
        if v["origin"] and not 0 <= first < i:
            origin_dropped["not in base" if first < 0 else "not earlier"] += 1
            first = -1
        v["origin"] = first

    columns = ["id", "day", "start", "agency", "place", "type", "tech", "drive", "site", "result", "origin", "eur"]
    base = {
        "window": {"start": START.isoformat(), "end": END.isoformat(), "days": DAYS},
        "agencies": [{"key": k, "name": n, "depot": d} for k, n, d, _ in DEPOTS],
        "types": TYPES, "results": RESULTS, "techs": techs, "places": places,
        "visits": {c: [v[c] for v in visits] for c in columns},
        "unlinked": unlinked,
    }

    geo = {}
    for agency, (key, *_rest) in enumerate(DEPOTS):
        served = [p for k, p in points.items() if k[0] == agency]
        land = [project(*c["centre"]["coordinates"], origins[agency]) for c in COMMUNES]
        weights = [(points[k], len(s)) for k, s in sorted(customers.items()) if k[0] == agency]
        geo[key] = {"hex_km": HEX_KM[key], "cells": hex_cells(HEX_KM[key], served, land, weights)}

    # Self-check
    cols = base["visits"]
    assert len({len(c) for c in cols.values()}) == 1
    assert len(set(cols["id"])) == len(cols["id"])
    for agency, c in enumerate(counts):
        assert cols["agency"].count(agency) == c["rows"] - c["duplicates"] - c["cancelled"]
    assert all(o == -1 or 0 <= o < i for i, o in enumerate(cols["origin"]))
    assert all(0 <= d < DAYS for d in cols["day"])
    assert all(-1 <= p < len(places) for p in cols["place"])

    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in (("base.json", base), ("geo.json", geo)):
        (OUT / name).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")

    for agency, (key, name, *_rest) in enumerate(DEPOTS):
        mine = [v for v in visits if v["agency"] == agency]
        kinds = Counter(TYPES[v["type"]] for v in mine)
        print(f"{name}: {len(mine)} visits {counts[agency]}")
        print("  types:", ", ".join(f"{t} {kinds[t]}" for t in TYPES))
        drive = f"{sum(v['drive'] or 0 for v in mine) / 60:,.0f} h" if agency == 0 else "not recorded"
        print(f"  drive {drive}, site {sum(v['site'] or 0 for v in mine) / 60:,.0f} h, "
              f"linked {sum(v['eur'] for v in mine):,.2f} EUR, place -1: {sum(v['place'] < 0 for v in mine)}, "
              f"no tech: {sum(v['tech'] < 0 for v in mine)}")
        print(f"  places {sum(p[0] == agency for p in places)}, hex {HEX_KM[key]} km, cells {len(geo[key]['cells'])}, "
              f"customers {sum(c[2] for c in geo[key]['cells'])}")
    print("place -1 reasons:", dict(missing))
    print("origin dropped:", dict(origin_dropped))
    print("unlinked invoices:", json.dumps(unlinked))
    for name in ("base.json", "geo.json"):
        print(f"{name}: {(OUT / name).stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
