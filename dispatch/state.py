"""Jobs, orders, appointments and reserved stock. In memory, one process: a restart resets everything."""
import threading
from copy import deepcopy
from datetime import date as Date, datetime, timedelta, timezone

from dispatch import core

SLOTS = ("08:00-10:00", "10:00-12:00", "13:00-15:00", "15:00-17:00")
SUPPLIER = "supplier (simulated)"  # the data room names no supplier
DELIVERY_DAYS = 2  # simulated
NAIVE_BAYES = {
    "name": "naive Bayes", "baseModel": None,
    "measured": {"top3": 0.6996, "top1": 0.4154, "on": "2,164 Paris jobs called on or after 2026-06-01"},
}

_lock = threading.RLock()
_jobs: dict[str, dict] = {}
_orders: list[dict] = []
_feed = [
    (request, machine["lastSymptom"])
    for request in core.list_open_requests()
    for machine in core.get_customer(request["customerId"])["machines"]
    if machine["id"] == request["machineId"] and machine["lastSymptom"]
]
_ingested = 0


def _log(job: dict, step: str, detail: str) -> None:
    job["timeline"].append({"at": datetime.now(timezone.utc).isoformat(), "step": step, "detail": detail})


def _job(job_id: str) -> dict:
    if job_id not in _jobs:
        raise ValueError(f"Unknown job: {job_id}")
    return _jobs[job_id]


def _in_status(job_id: str, status: str, action: str) -> dict:
    job = _job(job_id)
    if job["status"] != status:
        raise ValueError(f"Cannot {action} {job_id}: its status is {job['status']}, it must be {status}")
    return job


def _order(job: dict, ref: str) -> dict:
    existing = next((o for o in job["orders"] if o["ref"] == ref), None)
    if existing:
        return existing
    expected = (Date.fromisoformat(job["request"]["date"]) + timedelta(days=DELIVERY_DAYS)).isoformat()
    order = {
        "id": f"ORD-{len(_orders) + 1:04d}", "jobId": job["id"], "ref": ref, "name": core.part_name(ref), "quantity": 1,
        "supplier": SUPPLIER, "simulated": True, "expectedDate": expected,
    }
    _orders.append(order)
    job["orders"].append(order)
    _log(job, "order", f"Simulated order {order['id']}: 1 x {order['name']} ({ref}), simulated delivery on {expected}")
    return order


def _free_slot(technician_id: str, day: str) -> str | None:
    busy = [j[1].split("-") for j in core.jobs_on(technician_id, day)]
    for slot in SLOTS:
        start, end = slot.split("-")
        if all(end <= b_start or b_end <= start for b_start, b_end in busy):
            return slot
    return None


def _schedule(job: dict) -> None:
    """Give the job its appointment, or move it when an order was added."""
    core.booked[:] = [b for b in core.booked if b["jobId"] != job["id"]]
    plan = job["plan"]
    technician_id = plan["technicianId"]
    name = next(t["name"] for t in plan["technicians"] if t["id"] == technician_id)
    waits = bool(job["orders"])
    earliest = max([job["request"]["date"], *(o["expectedDate"] for o in job["orders"])])
    # The visit this job replaces must not block its own slot.
    booking = {"jobId": job["id"], "technicianId": None, "date": "", "slot": "", "postcode": plan["customer"]["postcode"],
               "machineId": plan["machine"]["id"], "requestDate": job["request"]["date"]}
    core.booked.append(booking)
    days = core.working_days(technician_id)
    day, slot = next(((d, s) for d in days if d >= earliest and (s := _free_slot(technician_id, d))), (None, None))
    note = " after the simulated delivery" if waits else ""
    if not day:
        day = days[-1]
        slot = _free_slot(technician_id, day)
        note = f". No free day on or after {earliest} in the roster: kept on their last roster day, to be confirmed by a person"
        if not slot:
            slot = SLOTS[-1]
            note += "; that day is already full"
    booking.update(technicianId=technician_id, date=day, slot=slot)
    minutes = plan["quote"]["estimatedMinutes"]
    job["appointment"] = {
        "technicianId": technician_id, "technicianName": name, "date": day, "slot": slot,
        "estimatedMinutes": minutes, "waitsForOrder": waits,
    }
    _log(job, "appointment", f"{name}, {day} {slot}, about {minutes} min on site{note}")


def _text(value, what: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"Missing {what}")
    return value.strip()


def create_job(event: dict) -> dict:
    customer_id, text = _text(event.get("customerId"), "customerId"), _text(event.get("text"), "text")
    source, priority = event.get("source") or "manual", event.get("priority") or "P2"
    if source not in ("manual", "api", "cron"):
        raise ValueError(f"Unknown source: {source}, expected manual, api or cron")
    if priority not in ("P1", "P2", "P3"):
        raise ValueError(f"Unknown priority: {priority}, expected P1, P2 or P3")
    with _lock:
        request = {
            "customerId": customer_id, "machineId": event.get("machineId") or core.match_machine(customer_id, text),
            "symptom": text, "priority": priority, "date": event.get("date") or core.FIRST_DAY,
        }
        plan = core.plan_job(request)
        customer, machine, best = plan["customer"], plan["machine"], plan["technicians"][0]
        job = {
            "id": f"JOB-{len(_jobs) + 1:04d}", "createdAt": datetime.now(timezone.utc).isoformat(), "source": source, "text": text,
            "request": request, "position": core.postcode_position(customer["postcode"]), "plan": plan, "orders": [], "appointment": None, "status": "scheduled", "quote": None,
            "approvedBy": None, "signedBy": None, "timeline": [],
        }
        _log(job, "received", f"{customer['name']}, {machine['type']} {machine['brand']} {machine['model']}: {text}")
        _log(job, "parts", "Suggested: " + (", ".join(f"{p['name']} ({p['ref']}) {p['probability']:.0%}" for p in plan["parts"]) or "none"))
        _log(job, "technician", f"{best['name']}, score {best['score']}/100: " + "; ".join(best["reasons"]))
        for ref in plan["partRefs"]:
            for place, quantity, label in (
                (best["id"], core.van_quantity(best["id"], ref), f"{best['name']}'s van"),
                (customer["agency"], core.warehouse_quantity(customer["agency"], ref), "the agency warehouse"),
            ):
                if quantity:
                    core.taken[place, ref] += 1
                    _log(job, "parts", f"Reserved 1 x {core.part_name(ref)} ({ref}) from {label}, {quantity - 1} left")
                    break
            else:
                _order(job, ref)
        _schedule(job)
        _jobs[job["id"]] = job
        return deepcopy(job)


def get_job(job_id: str) -> dict:
    with _lock:
        return deepcopy(_job(job_id))


def list_jobs() -> list[dict]:
    with _lock:
        return deepcopy(list(_jobs.values()))


def order_parts(job_id: str, refs: list[str]) -> list[dict]:
    """Simulated supplier order. A part already on order for this job is not ordered twice."""
    with _lock:
        job = _in_status(job_id, "scheduled", "order parts for")
        if not refs:
            raise ValueError("No part to order")
        for ref in refs:
            core.part_name(ref)  # raises on an unknown ref before anything is ordered
        before = len(job["orders"])
        orders = [_order(job, ref) for ref in dict.fromkeys(refs)]
        if len(job["orders"]) > before:
            _schedule(job)
        return deepcopy(orders)


def complete_visit(job_id: str, used_part_refs: list[str] | None = None) -> dict:
    # shortcut: parts used beyond the reserved ones do not move stock, add it when stock must be reconciled after visits
    with _lock:
        job = _in_status(job_id, "scheduled", "complete the visit of")
        refs = job["plan"]["partRefs"] if used_part_refs is None else used_part_refs
        quote = core.build_quote(job["request"]["machineId"], job["appointment"]["date"], refs)
        job.update(quote=quote, status="quoted")
        _log(job, "visit", "Parts used: " + (", ".join(core.part_name(r) for r in dict.fromkeys(refs)) or "none"))
        _log(job, "quote", f"Draft quote: €{quote['totalInclVat']:.2f} incl. VAT, waiting for approval")
        return deepcopy(job)


def approve_quote(job_id: str, by: str) -> dict:
    by = _text(by, "name of the person who approves")
    with _lock:
        job = _in_status(job_id, "quoted", "approve the quote of")
        job.update(approvedBy=by, status="approved")
        _log(job, "approved", f"Quote approved by {by}")
        return deepcopy(job)


def sign_quote(job_id: str, signer: str) -> dict:
    signer = _text(signer, "name of the signer")
    with _lock:
        job = _in_status(job_id, "approved", "sign the quote of")
        job.update(signedBy=signer, status="signed")
        _log(job, "signed", f"Quote signed by {signer}")
        return deepcopy(job)


def poll_feed(limit: int = 1) -> list[dict]:
    """Turn the next real open requests into jobs. The customer's words are the machine's last recorded symptom."""
    global _ingested
    if type(limit) is not int or limit < 1:
        raise ValueError("limit must be a whole number, 1 or more")
    jobs = []
    with _lock:
        for request, symptom in _feed[_ingested:_ingested + limit]:
            jobs.append(create_job({
                "source": "cron", "customerId": request["customerId"], "machineId": request["machineId"],
                "text": symptom, "priority": request["priority"], "date": request["date"],
            }))
            _ingested += 1
    return jobs


def _model() -> dict:
    try:
        from dispatch import predictor
        if predictor.READY:
            return predictor.INFO
    except ImportError:
        pass
    return NAIVE_BAYES


def get_state() -> dict:
    with _lock:
        return deepcopy({
            "date": core.FIRST_DAY, "trucks": core.list_fleet(core.FIRST_DAY), "jobs": list(_jobs.values()), "orders": _orders,
            "feed": {"total": len(_feed), "ingested": _ingested}, "model": _model(),
        })


def reset() -> dict:
    global _ingested
    with _lock:
        _jobs.clear()
        _orders.clear()
        core.taken.clear()
        core.booked.clear()
        _ingested = 0
        return get_state()
