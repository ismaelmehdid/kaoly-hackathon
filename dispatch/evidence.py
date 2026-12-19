"""What a decision rests on: the records behind one job, for a person who wants to check it. Reads data/history.sqlite, see data/build_history.py."""
import sqlite3
from collections import Counter
from pathlib import Path

from dispatch import core, nb

HISTORY = Path(__file__).parent / "data" / "history.sqlite"
SAME = 1 / 2  # share of words two faults must have in common to sound the same; checked by eye on the request feed
CALLED_IN = ("telephone", "email", "whatsapp", "portail")  # the other channels are Brévane's own entries


def _rows(sql: str, *values) -> list[dict]:
    # One connection per call: requests run in different threads. immutable: the file is read-only in the container.
    db = sqlite3.connect(f"file:{HISTORY}?mode=ro&immutable=1", uri=True)
    try:
        db.row_factory = sqlite3.Row
        return [dict(r) for r in db.execute(sql, values)]
    finally:
        db.close()


def _visit(row: dict) -> dict:
    shown = {k: row[k] for k in ("id", "date", "called", "channel", "words", "technician", "minutes", "outcome", "report")}
    return {**shown, "repair": bool(row["repair"]), "parts": [core.part_name(ref) for ref in row["parts"].split()]}


def _fault(text: str) -> set[str]:
    """The words about the fault. The machine's name is left out: every dishwasher call says "lave-vaisselle"."""
    return {w for w in nb.words(text) if w not in _NAMES}


_NAMES = {w for name in core._machine_words for w in name.split()} | {
    w for m in core._machines.values() for w in nb.words(m["type"])} | {"plus", "machine", "vaisselle", "lave", "toit", "cuisine"}


def _similar(machine: dict, symptom: str, parts: list[dict]) -> dict:
    """Paris repairs on the same machine type whose description shares words with this one, and what was fitted. This machine's own visits are left out."""
    said = _fault(symptom)
    same_type = _rows("SELECT * FROM visits WHERE type = ? AND parts != '' AND repair AND machineId != '' AND machineId != ?",
                      machine["type"], machine["id"])
    found = []
    for row in same_type:
        words = _fault(row["words"])
        common = len(said & words) / (len(said | words) or 1)
        if common >= SAME:
            found.append((row["brand"] == machine["brand"], common, row["date"], row))
    found.sort(key=lambda f: f[:3], reverse=True)
    kinds = Counter(kind for *_, row in found for kind in {ref.split("-")[0] for ref in row["parts"].split()})
    return {
        "repairs": _rows("SELECT count(*) AS n FROM visits WHERE parts != '' AND repair AND machineId != ''")[0]["n"],
        "sameType": len(same_type), "similar": len(found),
        "fitted": {p["ref"]: kinds[p["ref"].split("-")[0]] for p in parts},  # by kind of part: the size depends on the machine
        "examples": [{**_visit(row), "brand": row["brand"], "customer": core._customers.get(row["customerId"], {}).get("name", "")}
                     for *_, row in found[:5]],
    }


def for_job(job: dict) -> dict:
    plan, visit = job["plan"], job["appointment"]
    customer, machine = plan["customer"], plan["machine"]
    by_machine = customer["agency"] == "idf"  # Lyon job sheets name no machine
    key, value = ("machineId", machine["id"]) if by_machine else ("customerId", customer["id"])
    words = job["text"]
    past = _rows(f"SELECT * FROM visits WHERE {key} = ? ORDER BY date DESC, id DESC", value)
    day = []
    for _, slot, postcode, machine_id in core.jobs_on(visit["technicianId"], visit["date"]):
        there = core._machines.get(machine_id)
        day.append({
            "slot": slot, "postcode": postcode, "machine": there and there["type"],
            "customer": there and core._customers.get(there["customerId"], {}).get("name"), "thisJob": machine_id == machine["id"],
        })
    return {
        "customer": next(iter(_rows("SELECT * FROM customers WHERE id = ?", customer["id"])), None),
        "machine": next(iter(_rows("SELECT * FROM machines WHERE id = ?", machine["id"])), None),
        # The schedule holds no description: a request from the feed carries the words of the machine's last call.
        "call": next((_visit(r) for r in sorted(past, key=lambda r: r["channel"] not in CALLED_IN) if r["words"] == words), None)
        if job["source"] == "cron" else None,
        "history": {"of": "machine" if by_machine else "customer", "total": len(past), "visits": [_visit(r) for r in past[:4]]},
        "similar": _similar(machine, job["request"]["symptom"], plan["parts"]),
        "day": day,
    }
