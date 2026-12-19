"""Dispatch rules over the bundled Brévane data. Python port of lib/core/index.ts: same rules, same output keys.

Functions read the bundle plus the live overlay (`taken`, `booked`) that dispatch/state.py fills when it creates jobs.
With an empty overlay the output equals the TypeScript output.
"""
import json
import math
import re
from collections import Counter, defaultdict
from datetime import date as Date
from pathlib import Path

from dispatch import nb

# --- data, built by pipeline/core.py; kit.json is quantite_cible_kit of data/stock/stock_vehicules.csv ---

FIRST_DAY, LAST_DAY = "2026-12-01", "2026-12-05"


def _number(text: str) -> int | float:
    value = float(text)
    return int(value) if value.is_integer() else value  # 74.0 reads as 74, as in JavaScript


def _load(name: str):
    return json.loads((Path(__file__).parent / "data" / f"{name}.json").read_text("utf-8"), parse_float=_number)


def _table(text: str) -> list[list[str]]:
    return [line.split("\t") for line in text.split("\n")]


def _fold(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", nb.unaccent(text)).strip()


_catalogue = _load("catalogue")  # ref: [name, price, idf stock, lyon stock, reorder level]
_facts = _load("facts")
_requests = _load("requests")
_kit = _load("kit")
_machine_words = _load("machine_words")  # term: machine types it names, see data/build_machine_words.py
_machine_words_en = defaultdict(list)  # the same in English, a translation written by hand
for _kind, _names in _load("machine_words_en").items():
    for _name in _names:
        _machine_words_en[_name].append(_kind)
        _machine_words_en[f"{_name}s"].append(_kind)
_technicians = {t["id"]: t for t in _load("technicians")}
_customers = {
    r[0]: {"id": r[0], "name": r[1], "city": r[2], "postcode": r[3], "agency": r[4]} for r in _table(_load("customers")["rows"])
}
_haystack = {c["id"]: _fold(f"{c['name']} {c['city']} {c['id']}") for c in _customers.values()}
_contracts = {
    r[0]: {"id": r[0], "customerId": r[1], "plan": r[2], "start": r[3], "end": r[4], "status": r[5]}
    for r in _table(_load("contracts")["rows"])
}


def _read_machines() -> dict[str, dict]:
    fleet = _load("fleet")
    symptoms = fleet["symptoms"].split("\n")
    return {
        mid: {
            "id": mid, "customerId": customer, "type": fleet["types"][int(kind)], "brand": fleet["brands"][int(brand)],
            "model": model, "location": fleet["places"][int(place)], "contractId": contract or None,
            "lastSymptom": symptoms[int(symptom)] if symptom else None,
        }
        for mid, customer, kind, brand, model, place, contract, symptom in _table(fleet["rows"])
    }


def _group(rows, key: str) -> dict[str, list[dict]]:
    groups = defaultdict(list)
    for row in rows:
        groups[row[key]].append(row)
    return dict(groups)


_machines = _read_machines()
_machines_of = _group(_machines.values(), "customerId")
_contracts_of = _group(_contracts.values(), "customerId")

# --- live overlay, written only by dispatch/state.py -------------------------------------------------

taken: Counter = Counter()  # (technician id or agency, ref): units used or reserved since the start
booked: list[dict] = []  # {technicianId, date, slot, postcode, machineId, requestDate}


def van_quantity(technician_id: str, ref: str) -> int:
    return max(0, _technicians[technician_id]["van"].get(ref, 0) - taken[technician_id, ref])


def warehouse_quantity(agency: str, ref: str) -> int:
    return max(0, _catalogue[ref][2 if agency == "idf" else 3] - taken[agency, ref])


def jobs_on(technician_id: str, date: str, planning: str | None = None) -> list[list[str]]:
    """[date, slot, postcode, machine id] by slot. A job created here, or being planned for machine `planning`, replaces the visit in the schedule file."""
    replaced = {(b["requestDate"], b["machineId"]) for b in booked} | {(date, planning)}
    jobs = [j for j in _technicians[technician_id]["jobs"] if j[0] == date and (j[0], j[3]) not in replaced]
    jobs += [[b["date"], b["slot"], b["postcode"], b["machineId"]] for b in booked if b["technicianId"] == technician_id and b["date"] == date]
    return sorted(jobs, key=lambda j: j[1])


def working_days(technician_id: str) -> list[str]:
    return sorted(d for d, status in _technicians[technician_id]["roster"].items() if status == "travail")


# --- lookups ------------------------------------------------------------------------------------------


def _lookup(rows: dict, key: str, what: str):
    if key not in rows:
        raise ValueError(f"Unknown {what}: {key}, send an existing {what} {'reference' if what == 'part' else 'id'}")
    return rows[key]


def _check_date(date: str) -> str:
    try:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            raise ValueError
        Date.fromisoformat(date)
    except (TypeError, ValueError):
        raise ValueError(f"Invalid date: {date}, send a real date as YYYY-MM-DD") from None
    return date


def _is_active(contract: dict, date: str) -> bool:
    # An active contract has no end date in the source file: it runs until it is terminated or not renewed.
    return contract["status"] == "actif" and contract["start"] <= date and (not contract["end"] or date <= contract["end"])


def _to_machine(row: dict, date: str) -> dict:
    contract = _contracts.get(row["contractId"])
    machine = {k: v for k, v in row.items() if k != "customerId"}
    return {**machine, "plan": contract["plan"] if contract and _is_active(contract, date) else "none"}


def _to_hit(row: dict, date: str) -> dict:
    return {
        **row,
        "machineCount": len(_machines_of.get(row["id"], [])),
        "activeContracts": sum(_is_active(c, date) for c in _contracts_of.get(row["id"], [])),
    }


def search_customers(query: str, limit: int = 10) -> list[dict]:
    """Every word of the query must appear in the name, city or id. Names starting with the query come first, records without machines last."""
    text = _fold(query)
    if not text:
        return []
    terms = text.split()

    def rank(c: dict):
        hay = _haystack[c["id"]]
        return (0 if c["id"] in _machines_of else 3) + (0 if hay.startswith(text) else 1 if text in hay else 2), _fold(c["name"])

    found = [c for c in _customers.values() if all(w in _haystack[c["id"]] for w in terms)]
    return [_to_hit(c, FIRST_DAY) for c in sorted(found, key=rank)[:limit]]


def get_customer(customer_id: str, date: str | None = None) -> dict | None:
    date = _check_date(date or FIRST_DAY)
    customer = _customers.get(customer_id)
    return customer and {**_to_hit(customer, date), "machines": [_to_machine(m, date) for m in _machines_of.get(customer_id, [])]}


def list_open_requests() -> list[dict]:
    return [dict(r) for r in _requests]


def terms(text: str) -> set[str]:
    """Single words and pairs. A lone + or - counts as a word: customers write "chambre froide +" for a positive cold room."""
    said = [w for w in re.findall(r"[a-z0-9]+|(?<=\s)[+-](?=\s|$)", nb.unaccent(text)) if w not in nb.STOP]
    return {" ".join(said[i:i + n]) for n in (1, 2) for i in range(len(said) - n + 1)}


def match_machine(customer_id: str, text: str) -> str:
    """The customer's machine their words point to. Raises a question naming the choices when the words do not settle the type,
    or name a type this customer has no machine of."""
    customer = _lookup(_customers, customer_id, "customer")
    machines = _machines_of.get(customer["id"])
    if not machines:
        raise ValueError(f"Customer {customer_id} has no machine on record, send another customer")

    said = terms(text)
    if said & {"is", "it", "has", "not", "does", "doesn", "stopped"}:
        said -= {"four"}  # an English number here, not the French oven
    # English first: its words are never French ones, while "table" or "tour" are both.
    words = _machine_words_en if said & _machine_words_en.keys() else _machine_words
    named = Counter()
    for term in said:
        for kind in words.get(term, ()):
            named[kind] += len(term.split())  # "display fridge" outweighs "fridge"
    top = max(named.values(), default=0)
    matches = [m for m in machines if named[m["type"]] == top]

    def details(m: dict) -> int:
        # Only the numbered part of a model: the prefix of "THE-FM504" is also an English word.
        model = [w for w in nb.words(m["model"]) if any(c.isdigit() for c in w)]
        return len(said & {*nb.words(f"{m['brand']} {m['location']}"), *model})

    if matches:
        best = max(map(details, matches))
        matches = [m for m in matches if details(m) == best]
        if len({m["type"] for m in matches}) == 1:
            return matches[0]["id"]
    choices = ", ".join(f"{m['type']} {m['brand']} ({m['id']})" for m in matches or machines)
    raise ValueError(f"Which machine? {customer['name']} has: {choices}")


def list_fleet(date: str, agency: str | None = None) -> list[dict]:
    _check_date(date)
    if agency not in (None, "idf", "lyon"):
        raise ValueError(f"Unknown agency: {agency}, send idf or lyon")
    trucks = []
    for t in _technicians.values():
        if agency and t["agency"] != agency:
            continue
        jobs = jobs_on(t["id"], date)
        postcode = next((j[2] for j in jobs if j[2] in _facts["centroids"]), _facts["depots"][t["agency"]])
        lon, lat = _facts["centroids"][postcode]
        kit = _kit.get(t["id"], {})
        trucks.append({
            "technicianId": t["id"], "name": t["name"], "agency": t["agency"], "level": t["level"],
            "working": t["roster"].get(date) == "travail",
            "position": {"lat": lat, "lon": lon, "postcode": postcode},
            "jobsThatDay": len(jobs),
            "stock": [
                {"ref": ref, "name": _catalogue[ref][0], "quantity": van_quantity(t["id"], ref), "kitTarget": kit.get(ref, 0)}
                for ref in kit | t["van"]
            ],
        })
    return trucks


# --- parts --------------------------------------------------------------------------------------------


def _predict(machine: dict, symptom: str) -> list[tuple[str, float]]:
    try:
        from dispatch import predictor
        if predictor.READY:
            return predictor.predict(machine, symptom, 3)
    except ImportError:
        pass
    return nb.predict(machine, symptom, 3)


def suggest_parts(machine_id: str, symptom: str, technician_id: str | None = None) -> list[dict]:
    machine = _lookup(_machines, machine_id, "machine")
    agency = _lookup(_customers, machine["customerId"], "customer")["agency"]
    if technician_id:
        _lookup(_technicians, technician_id, "technician")
    suggestions = []
    for ref, p in _predict(machine, symptom):
        name, price, _, _, reorder_level = _lookup(_catalogue, ref, "part")
        in_van = van_quantity(technician_id, ref) if technician_id else 0
        in_warehouse = warehouse_quantity(agency, ref)
        source = "van" if in_van else "warehouse" if in_warehouse else "order"
        suggestions.append({
            "ref": ref, "name": name, "probability": p, "price": price, "inVan": in_van, "inWarehouse": in_warehouse,
            "reorderLevel": reorder_level, "source": source, "reorder": source == "warehouse" and in_warehouse - 1 < reorder_level,
        })
    return suggestions


# --- technicians --------------------------------------------------------------------------------------


def _distance_km(start: str, end: str) -> float | None:
    a, b = _facts["centroids"].get(start), _facts["centroids"].get(end)
    if not a or not b:
        return None
    rad = math.pi / 180
    h = math.sin((b[1] - a[1]) * rad / 2) ** 2 + math.cos(a[1] * rad) * math.cos(b[1] * rad) * math.sin((b[0] - a[0]) * rad / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def _round(value: float) -> int:
    return math.floor(value + 0.5)  # halves go up, as Math.round; Python's round() goes to even


def _cents(amount: float) -> float:
    return _round((amount + 2**-52) * 100) / 100


def _rank_normalise(values: list, lower_is_better: bool = False) -> list[float]:
    """Rank among the distinct values, 0 (worst) to 1 (best). Unknown values get the middle."""
    distinct = sorted({v for v in values if v is not None}, reverse=lower_is_better)
    return [0.5 if v is None else 1 if len(distinct) < 2 else distinct.index(v) / (len(distinct) - 1) for v in values]


def _plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def _parts_text(carried: int, needed: int) -> str:
    if carried == needed:
        return "Has the part" if needed == 1 else "Has all the parts"
    return "Does not have the part" if needed == 1 else f"Has {carried} of {needed} parts"


def _far(km: float | None) -> float:
    return math.inf if km is None else km


def rank_technicians(request: dict, part_refs: list[str]) -> list[dict]:
    date = _check_date(request["date"])
    if not FIRST_DAY <= date <= LAST_DAY:
        raise ValueError(f"No roster for {date}, send a date from {FIRST_DAY} to {LAST_DAY}")
    customer = _lookup(_customers, request["customerId"], "customer")
    machine = _lookup(_machines, request["machineId"], "machine")
    if machine["customerId"] != customer["id"]:
        raise ValueError(f"Machine {machine['id']} does not belong to customer {customer['id']}, send one of their machines")
    refs = list(dict.fromkeys(part_refs))
    for ref in refs:
        _lookup(_catalogue, ref, "part")

    rows = []
    for t in _technicians.values():
        if t["agency"] != customer["agency"] or t["roster"].get(date) != "travail":
            continue
        # The job being planned may already be on the schedule: it must not count for the person it was given to.
        jobs = jobs_on(t["id"], date, planning=machine["id"])
        stops = [_distance_km(j[2], customer["postcode"]) for j in jobs]
        km = min(stops or [_distance_km(_facts["depots"][t["agency"]], customer["postcode"])], key=_far)
        visits = t["byType"].get(machine["type"], 0) if t["agency"] == "idf" else t["lyonVisits"]
        rows.append((t, len(jobs), km, visits, [ref for ref in refs if van_quantity(t["id"], ref)]))

    parts = _rank_normalise([len(r[4]) for r in rows])
    experience = _rank_normalise([r[3] for r in rows])
    distance = _rank_normalise([r[2] for r in rows], lower_is_better=True)
    load = _rank_normalise([r[1] for r in rows], lower_is_better=True)
    ranked = []
    for i, (t, jobs, km, visits, carried) in enumerate(rows):
        # Nobody carrying a part is a tie at the bottom, not at the top.
        points = {"part": 30 * (parts[i] if carried else 0), "experience": 30 * experience[i], "distance": 25 * distance[i], "load": 15 * load[i]}
        ranked.append({
            "id": t["id"], "name": t["name"], "level": t["level"], "jobsThatDay": jobs,
            "typeExperience": visits or 0, "brandExperience": t["byBrand"].get(machine["brand"], 0),
            "distanceKm": None if km is None else _round(km * 10) / 10,
            "partsInVan": carried,
            "score": _round(sum(points.values())),
            "points": {k: round(v, 1) for k, v in points.items()},
            "reasons": [
                "No part chosen" if not refs else _parts_text(len(carried), len(refs)),
                "Past jobs unknown" if visits is None
                else _plural(visits, 'similar job') if t["agency"] == "idf"
                else f"{_plural(visits, 'repair')} on all machine types",
                "Distance unknown" if km is None else f"{_round(km)} km away",
                f"{_plural(jobs, 'other job') if jobs else 'No other job'} that day",
            ],
        })
    return sorted(ranked, key=lambda t: (-t["score"], _far(t["distanceKm"]), t["id"]))


# --- quote --------------------------------------------------------------------------------------------

RATES = {"idf": ("Île-de-France", 79, 92), "lyon": ("Lyon", 69, 86)}  # label, travel, labour per hour
COVERED = {"none": (), "Essentiel": ("travel",), "Confort": ("travel", "labour"), "Premium": ("travel", "labour", "part")}
COVERED_TEXT = {"none": "nothing", "Essentiel": "travel", "Confort": "travel and labour", "Premium": "travel, labour and parts"}
VAT = 0.2
SATURDAY = 1.5  # on labour, when it is billed


def build_quote(machine_id: str, date: str, part_refs: list[str]) -> dict:
    row = _lookup(_machines, machine_id, "machine")
    agency = _lookup(_customers, row["customerId"], "customer")["agency"]
    plan = _to_machine(row, _check_date(date))["plan"]
    label, travel, hour = RATES[agency]
    minutes = _facts["minutes"]["idf"].get(row["type"], _facts["minutes"]["idfAll"]) if agency == "idf" else _facts["minutes"]["lyon"]
    hours = max(1, math.ceil(minutes / 30) / 2)
    saturday = Date.fromisoformat(date).weekday() == 5 and "labour" not in COVERED[plan]
    saturday_rate = _cents(hour * SATURDAY)

    def line(kind: str, text: str, quantity: float, unit_price: float) -> dict:
        included = kind in COVERED[plan]
        return {
            "kind": kind, "label": text, "quantity": quantity, "unitPrice": unit_price,
            "total": 0 if included else _cents(quantity * unit_price), "included": included,
        }

    refs = list(dict.fromkeys(part_refs))
    fluid = [ref for ref in refs if ref.startswith("FLUID-")]
    lines = [line("travel", "Déplacement", 1, travel), line("labour", "Main-d'œuvre", hours, saturday_rate if saturday else hour)]
    for ref in refs:
        name, price, *_ = _lookup(_catalogue, ref, "part")
        lines.append(line("part", name, _facts["fluidKg"] if ref in fluid else 1, price))
    total = _cents(sum(x["total"] for x in lines))
    vat = _cents(total * VAT)
    contract = row["contractId"]
    basis = [
        f"{plan} contract: covers {COVERED_TEXT[plan]}" if plan != "none"
        else f"Contract not active on {date}: everything is billed" if contract
        else "No contract: everything is billed",
        f"Travel: €{travel} flat fee in {label}",
        f"Labour: €{hour}/h, billed per half-hour started, one hour minimum",
    ]
    if saturday:
        basis.append(f"Saturday: +50% on labour, €{saturday_rate:g}/h")
    basis.append(
        f"Time: {minutes} min, usual for "
        + ("this machine type in Paris" if agency == "idf" else "repairs in Lyon")
    )
    basis.append("Prices: 2026 rate card" + (" and parts catalogue" if refs else ""))
    if fluid:
        basis.append(f"Refrigerant: {_facts['fluidKg']} kg, the usual amount per job")
    return {
        "plan": plan, "estimatedMinutes": minutes, "lines": lines, "totalExclVat": total, "vat": vat,
        "totalInclVat": _cents(total + vat), "basis": [*basis, "VAT: 20%"],
    }


# --- the whole path -----------------------------------------------------------------------------------


def plan_job(request: dict, technician_id: str | None = None, part_refs: list[str] | None = None, report=lambda step, data: None) -> dict:
    """`report(step, data)` is called as soon as the model has answered, then as soon as the technicians are ranked."""
    machine_id, symptom, date = request["machineId"], request["symptom"], request["date"]
    if part_refs is None:
        parts = suggest_parts(machine_id, symptom)
        part_refs = [p["ref"] for p in parts[:1]]
        report("parts", {"parts": parts, "partRefs": part_refs})
    refs = list(dict.fromkeys(part_refs))
    ranked = rank_technicians(request, refs)
    if not ranked:
        raise ValueError(f"No technician works on {date}, send another date")
    report("technicians", {"date": date, "technicians": ranked})
    technician_id = technician_id or ranked[0]["id"]
    if all(t["id"] != technician_id for t in ranked):
        raise ValueError(f"Technician {technician_id} is not available for this customer on {date}, send another technician")
    return {
        "request": request,
        "customer": _to_hit(_customers[request["customerId"]], date),
        "machine": _to_machine(_machines[machine_id], date),
        "parts": suggest_parts(machine_id, symptom, technician_id),
        "technicians": ranked, "technicianId": technician_id, "partRefs": refs,
        "quote": build_quote(machine_id, date, refs),
    }


def postcode_position(postcode: str) -> dict | None:
    """Centre of the postcode area, not the street address. None when the bundle has no centroid for it."""
    centroid = _facts["centroids"].get(postcode)
    return centroid and {"lat": centroid[1], "lon": centroid[0]}


def part_name(ref: str) -> str:
    return _lookup(_catalogue, ref, "part")[0]
