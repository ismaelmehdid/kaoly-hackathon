"""Run from the repository root: python3 -m unittest dispatch.test_core. Cases mirror lib/core/core.test.ts."""
import json
import unittest
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

from dispatch import core, evidence, nb, state

DATE, SATURDAY = "2026-12-01", "2026-12-05"
PART = "COMP-POL-100"  # €1,005.38 in catalogue_pieces.csv
CHECK = Path(__file__).parents[1] / "public/data/parts/check.json"


def paris_machine(plan: str) -> dict:
    """First real Paris machine on this plan, found through the contract file."""
    return next(
        m for c in core._contracts.values() if c["customerId"].startswith("CLI-")
        for m in (core.get_customer(c["customerId"], DATE) or {"machines": []})["machines"] if m["plan"] == plan
    )


def quote(plan: str, date: str = DATE) -> dict:
    return core.build_quote(paris_machine(plan)["id"], date, [PART])


class Base(unittest.TestCase):
    def setUp(self):
        state.reset()
        # These cases check the rules, so they use the fallback model whether or not the fine-tuned one is installed.
        patcher = patch.object(core, "_predict", lambda machine, symptom: nb.predict(machine, symptom, 3))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(state.reset)


class Core(Base):
    def test_classifier_matches_the_reference_outputs(self):
        cases = json.loads(CHECK.read_text("utf-8"))
        self.assertGreater(len(cases), 10)
        for c in cases:
            top = nb.predict(c, c["symptom"])
            self.assertEqual([ref for ref, _ in top], [t[0] for t in c["top3"]])
            for (_, p), (_, expected) in zip(top, c["top3"]):
                self.assertAlmostEqual(p, expected, delta=1e-5)

    def test_quotes_follow_the_contract_table(self):
        none = quote("none")
        self.assertEqual((none["totalExclVat"], none["vat"], none["totalInclVat"]), (1222.38, 244.48, 1466.86))
        self.assertEqual(quote("Essentiel")["totalExclVat"], 1143.38)
        self.assertEqual(quote("Confort")["totalExclVat"], 1005.38)
        premium = quote("Premium")
        self.assertEqual(premium["totalInclVat"], 0)
        self.assertTrue(all(x["included"] and x["total"] == 0 for x in premium["lines"]))

    def test_saturday_adds_half_to_billed_labour_only(self):
        none = quote("none", SATURDAY)
        self.assertEqual(none["lines"][1]["unitPrice"], 138)
        self.assertEqual(none["totalExclVat"], 1291.38)
        self.assertTrue(any(b.startswith("Saturday: +50% on labour, €138/h") for b in none["basis"]))
        self.assertFalse(any(b.startswith("Saturday") for b in quote("none")["basis"]))
        self.assertEqual({**quote("Confort", SATURDAY), "basis": 0}, {**quote("Confort"), "basis": 0})

    def test_inactive_contract_covers_nothing(self):
        linked = [m for m in core.get_customer("CLI-10004", DATE)["machines"] if m["contractId"] == "CT-IDF-0001"]
        self.assertTrue(linked)
        self.assertEqual({m["plan"] for m in linked}, {"none"})

    def test_search(self):
        self.assertEqual(core.search_customers("PAUSA CAFE rungis")[0]["id"], "CLI-10000")
        self.assertEqual(core.search_customers("411ly0100")[0]["agency"], "lyon")
        self.assertEqual(core.search_customers("  "), [])
        self.assertEqual(len(core.search_customers("pizz", 3)), 3)
        self.assertEqual(core.search_customers("chez des amis colombes")[0]["id"], "CLI-12443")

    def test_every_open_request_plans_end_to_end(self):
        requests = core.list_open_requests()
        self.assertEqual({r["agency"] for r in requests}, {"idf", "lyon"})
        for r in requests:
            machine = next(m for m in core.get_customer(r["customerId"], r["date"])["machines"] if m["id"] == r["machineId"])
            plan = core.plan_job({**r, "symptom": machine["lastSymptom"] or "ne refroidit plus du tout"})
            self.assertEqual(len(plan["parts"]), 3)
            self.assertEqual(plan["partRefs"], [plan["parts"][0]["ref"]])
            self.assertEqual(plan["technicianId"], plan["technicians"][0]["id"])
            self.assertIn(r["assignedTechnicianId"], [t["id"] for t in plan["technicians"]])
            self.assertEqual(plan["quote"]["plan"], machine["plan"])
            for t in plan["technicians"]:
                self.assertEqual(core._technicians[t["id"]]["roster"][r["date"]], "travail")
                self.assertEqual(core._technicians[t["id"]]["agency"], r["agency"])
                self.assertTrue(0 <= t["score"] <= 100 and len(t["reasons"]) == 4)

    def test_caller_choice_is_kept(self):
        r = core.list_open_requests()[0]
        request = {**r, "symptom": "ne refroidit plus"}
        plan = core.plan_job(request, r["assignedTechnicianId"], [PART])
        self.assertEqual(plan["technicianId"], r["assignedTechnicianId"])
        self.assertEqual(plan["quote"]["lines"][2]["unitPrice"], 1005.38)
        for p in plan["parts"]:
            self.assertEqual(p["source"], "van" if p["inVan"] else "warehouse" if p["inWarehouse"] else "order")
        self.assertEqual(len(core.plan_job(request, part_refs=[])["quote"]["lines"]), 2)

    def test_planned_job_does_not_count_for_its_current_technician(self):
        r = core.list_open_requests()[0]
        rank = next(t for t in core.rank_technicians({**r, "symptom": ""}, []) if t["id"] == r["assignedTechnicianId"])
        self.assertEqual(rank["jobsThatDay"], len(core.jobs_on(r["assignedTechnicianId"], r["date"])) - 1)

    def test_bad_input(self):
        r = {**core.list_open_requests()[0], "symptom": "givre"}
        self.assertIsNone(core.get_customer("CLI-0"))
        for message, call in (
            ("Unknown machine", lambda: core.suggest_parts("EQ-0", "givre")),
            ("E999", lambda: core.plan_job(r, "E999")),
            ("Unknown part", lambda: core.plan_job(r, part_refs=["NOPE"])),
            ("No roster", lambda: core.plan_job({**r, "date": "2026-12-06"})),
            ("does not belong", lambda: core.plan_job({**r, "customerId": "CLI-10000"})),
            ("Invalid date", lambda: core.build_quote(r["machineId"], "2026-02-31", [])),
            ("Unknown customer", lambda: core.match_machine("CLI-0", "givre")),
        ):
            with self.assertRaisesRegex(ValueError, message):
                call()

    def test_match_machine(self):
        # CLI-11915 has a saladette, a positive cold room and two ovens
        kinds = {m["id"]: m["type"] for m in core.get_customer("CLI-11915")["machines"]}
        self.assertEqual(kinds[core.match_machine("CLI-11915", "Le FOUR à pizza ne chauffe plus")], "Four mixte")
        self.assertEqual(core.match_machine("CLI-11915", "le four Vulcane ne chauffe plus"), "EQ-127142")
        for text in ("bonjour, ça ne marche plus", "it broke four days ago", "la hotte ne démarre plus"):
            with self.assertRaisesRegex(ValueError, r"^Which machine\? Pizza Nino Nord 97 has: .*Four mixte Vulcane \(EQ-127142\)$"):
                core.match_machine("CLI-11915", text)

    def test_pizza_oven_is_never_a_dishwasher(self):
        # the only machine on record of this Lyon customer is a dishwasher
        self.assertEqual(core.match_machine("411LY2058", "ça ne démarre plus"), "EQ-278764")
        self.assertEqual(core.match_machine("411LY2058", "it does not start"), "EQ-278764")
        self.assertEqual(core.match_machine("411LY2058", "The dishwasher is leaking"), "EQ-278764")
        for text in ("le four à pizza ne chauffe plus", "The pizza oven does not heat"):
            with self.assertRaisesRegex(ValueError, r"^Which machine\? PIZZA NINO NORD 19 has: Lave-vaisselle à capot Inoxa \(EQ-278764\)$"):
                core.match_machine("411LY2058", text)

    def test_english_machine_words(self):
        machines = [{"id": kind, "type": kind, "brand": "", "model": "", "location": ""} for kind in core._load("machine_words_en")]
        self.assertEqual({m["type"] for m in machines}, {m["type"] for m in core._machines.values()})
        with patch.dict(core._machines_of, {"CLI-11915": machines}):
            for text, kind in (
                ("Our pizza ovens do not heat", "Four mixte"), ("the fridge stopped four hours ago", "Armoire réfrigérée"),
                ("the display fridge is warm", "Vitrine réfrigérée"), ("walk-in freezer alarm", "Chambre froide négative"),
                ("the negative cold room is icing up", "Chambre froide négative"), ("ice machine makes no ice", "Machine à glaçons"),
                ("blast chiller too slow", "Cellule de refroidissement"), ("cooker hood is noisy", "Hotte d'extraction"),
            ):
                self.assertEqual(core.match_machine("CLI-11915", text), kind)
            with self.assertRaisesRegex(ValueError, "Which machine"):
                core.match_machine("CLI-11915", "the cold room is warm")  # positive or negative

    def test_match_machine_on_recorded_symptoms(self):
        right = wrong = asked = 0
        for customer, machines in core._machines_of.items():
            if len({m["type"] for m in machines}) < 2:
                continue
            for m in machines:
                if m["lastSymptom"]:
                    try:
                        same = core._machines[core.match_machine(customer, m["lastSymptom"])]["type"] == m["type"]
                        right, wrong = right + same, wrong + (not same)
                    except ValueError:
                        asked += 1
        total = right + wrong + asked
        self.assertGreater(total, 10_000)
        self.assertGreater(right / total, 0.95)
        self.assertLess(wrong / total, 0.002)

    def test_fleet(self):
        fleet = core.list_fleet(DATE)
        self.assertEqual(len(fleet), 62)
        self.assertEqual({t["agency"] for t in core.list_fleet(DATE, "lyon")}, {"lyon"})
        maxime = next(t for t in fleet if t["technicianId"] == "E048")
        self.assertEqual((maxime["working"], maxime["jobsThatDay"], maxime["position"]["postcode"]), (True, 1, "75012"))
        self.assertEqual(maxime["stock"][0], {"ref": "SONDE-UNI-100", "name": core.part_name("SONDE-UNI-100"), "quantity": 2, "kitTarget": 2})


class State(Base):
    def event(self, **extra) -> dict:
        request, symptom = state._feed[0]
        return {"customerId": request["customerId"], "machineId": request["machineId"], "text": symptom, **extra}

    def test_real_request_from_call_to_signature(self):
        job = state.poll_feed()[0]
        self.assertEqual((job["id"], job["source"], job["status"], job["quote"]), ("JOB-0001", "cron", "scheduled", None))
        lon, lat = core._facts["centroids"][job["plan"]["customer"]["postcode"]]
        self.assertEqual(job["position"], {"lat": lat, "lon": lon})
        with self.assertRaises(ValueError):
            state.approve_quote(job["id"], "Claire")
        done = state.complete_visit(job["id"])
        self.assertEqual(done["quote"]["lines"], job["plan"]["quote"]["lines"])
        with self.assertRaises(ValueError):
            state.sign_quote(job["id"], "Client")
        state.approve_quote(job["id"], "Claire")
        signed = state.sign_quote(job["id"], "Client")
        self.assertEqual((signed["status"], signed["approvedBy"], signed["signedBy"]), ("signed", "Claire", "Client"))
        self.assertEqual([t["step"] for t in signed["timeline"]],
                         ["received", "parts", "technician", "parts", "appointment", "visit", "quote", "approved", "signed"])
        json.dumps(state.get_state())

    def test_van_stock_drops_and_reset_restores_it(self):
        def quantity(technician_id, ref):
            truck = next(t for t in state.get_state()["trucks"] if t["technicianId"] == technician_id)
            return next(s["quantity"] for s in truck["stock"] if s["ref"] == ref)

        job = state.create_job(self.event())
        key = job["plan"]["technicianId"], job["plan"]["partRefs"][0]
        self.assertEqual(job["plan"]["parts"][0]["source"], "van")
        after = quantity(*key)
        state.reset()
        self.assertEqual(quantity(*key), after + 1)
        self.assertEqual(state.get_state()["jobs"], [])

    def test_part_in_stock_nowhere_is_ordered_and_moves_the_visit(self):
        with patch.object(core, "van_quantity", return_value=0), patch.object(core, "warehouse_quantity", return_value=0):
            job = state.create_job(self.event())
        order = job["orders"][0]
        self.assertEqual((order["simulated"], order["supplier"], order["expectedDate"]), (True, "supplier (simulated)", "2026-12-03"))
        self.assertTrue(job["appointment"]["waitsForOrder"])
        self.assertGreaterEqual(job["appointment"]["date"], "2026-12-03")
        self.assertIn("imulated", next(t["detail"] for t in job["timeline"] if t["step"] == "order"))
        self.assertEqual(state.order_parts(job["id"], [order["ref"]]), [order])  # not ordered twice
        self.assertEqual(len(state.get_state()["orders"]), 1)

    def out_of_stock_job(self, working_days: list[str] | None = None, **extra) -> dict:
        with patch.object(core, "van_quantity", return_value=0), patch.object(core, "warehouse_quantity", return_value=0):
            with patch.object(core, "working_days", return_value=working_days) if working_days else nullcontext():
                return state.create_job(self.event(**extra))

    def test_delivery_after_the_last_roster_day_says_so(self):
        job = self.out_of_stock_job(date="2026-12-04")
        self.assertEqual(job["appointment"]["date"], core.working_days(job["appointment"]["technicianId"])[-1])
        self.assertIn("No free day", job["timeline"][-1]["detail"])

    def test_extra_order_leaves_the_appointment_and_the_quote(self):
        job = state.create_job(self.event())
        orders = state.order_parts(job["id"], ["JOINT-UNI-142"])
        after = state.get_job(job["id"])
        self.assertEqual(after["appointment"], job["appointment"])
        self.assertFalse(after["appointment"]["waitsForOrder"])
        self.assertEqual((after["orders"], after["timeline"][-1]["step"]), (orders, "order"))
        self.assertEqual(state.complete_visit(job["id"])["quote"]["totalInclVat"], job["plan"]["quote"]["totalInclVat"])

    def test_waiting_visit_takes_a_weekday_before_a_saturday(self):
        friday, saturday = "2026-12-04", SATURDAY
        job = self.out_of_stock_job([saturday, friday], date="2026-12-02")
        self.assertEqual(job["appointment"]["date"], friday)
        self.assertNotIn("Saturday", job["timeline"][-1]["detail"])
        state.reset()
        job = self.out_of_stock_job([saturday], date="2026-12-02")
        self.assertEqual((job["appointment"]["date"], job["appointment"]["waitsForOrder"]), (saturday, True))
        self.assertEqual("Saturday: labour +50%" in job["timeline"][-1]["detail"], not job["plan"]["quote"]["lines"][1]["included"])
        self.assertFalse(job["plan"]["quote"]["lines"][1]["included"])

    def test_feed_job_keeps_the_slot_of_its_request(self):
        kept = 0
        for (request, _), job in zip(state._feed, state.poll_feed(100)):
            got = job["appointment"]
            others = [j for j in core.jobs_on(got["technicianId"], request["date"]) if j[3] != request["machineId"]]
            start, end = request["slot"].split("-")
            if not job["orders"] and all(end <= j[1][:5] or j[1][6:] <= start for j in others):
                self.assertEqual((got["date"], got["slot"]), (request["date"], request["slot"]))
                kept += 1
        self.assertGreater(kept, 0)

    def test_warehouse_part(self):
        vans = {ref for t in core._technicians.values() for ref in t["van"]}
        ref, stock = next((ref, row[2]) for ref, row in core._catalogue.items() if row[2] and ref not in vans)
        with patch.object(core, "_predict", lambda *_: [(ref, 1.0)]):
            job = state.create_job(self.event())
        self.assertEqual(job["plan"]["parts"][0]["source"], "warehouse")
        self.assertEqual(core.warehouse_quantity("idf", ref), stock - 1)
        self.assertEqual(job["orders"], [])

    def test_no_technician_is_double_booked(self):
        # 28 is what the roster holds for this one machine: then every van is out of the part and the only candidate is full
        for _ in range(28):
            self.assertNotIn("already full", state.create_job(self.event())["timeline"][-1]["detail"])
        overflow = state.create_job(self.event())
        self.assertIn("already full", overflow["timeline"][-1]["detail"])
        for t in core._technicians:
            for day in core.working_days(t):
                mine = [b["slot"] for b in core.booked if b["technicianId"] == t and b["date"] == day and b["jobId"] != overflow["id"]]
                planned = [j[1] for j in core._technicians[t]["jobs"] if j[0] == day and j[3] != state._feed[0][0]["machineId"]]
                self.assertEqual(len(mine), len(set(mine)))
                for slot in mine:
                    self.assertFalse(any(slot[:5] < p[6:] and p[:5] < slot[6:] for p in planned))

    def test_feed_runs_once_through(self):
        total = state.get_state()["feed"]["total"]
        self.assertEqual(len(state.poll_feed(100)), total)
        self.assertEqual(state.poll_feed(), [])
        self.assertEqual(state.get_state()["feed"], {"total": total, "ingested": total})

    def test_live_steps_match_the_job(self):
        steps = []
        job = state.poll_feed(1, lambda step, data: steps.append((step, data)))[0]
        self.assertEqual([s for s, _ in steps], ["received", "parts", "technicians", "stock", "appointment"])
        seen = {k: v for _, data in steps for k, v in data.items()}
        self.assertEqual(seen["customer"]["id"], job["request"]["customerId"])
        self.assertEqual(seen["partRefs"], job["plan"]["partRefs"])
        self.assertEqual(seen["technicians"], job["plan"]["technicians"])
        self.assertEqual(seen["appointment"], job["appointment"])
        self.assertEqual([s["ref"] for s in seen["stock"]], job["plan"]["partRefs"])

    def test_evidence_is_about_this_job(self):
        for job in state.poll_feed(99):
            seen, machine = state.get_evidence(job["id"]), job["plan"]["machine"]
            own = {v["id"] for v in evidence._rows("SELECT id FROM visits WHERE machineId = ?", machine["id"])}
            self.assertEqual(seen["history"]["total"], len(own))
            self.assertTrue({v["id"] for v in seen["history"]["visits"]} <= own)
            self.assertEqual(seen["call"]["words"], job["text"])
            self.assertEqual([j["slot"] for j in seen["day"] if j["thisJob"]], [job["appointment"]["slot"]])
            similar = seen["similar"]
            self.assertFalse(own & {v["id"] for v in similar["examples"]})  # the machine's own repairs prove nothing
            self.assertTrue(similar["similar"] <= similar["sameType"] <= similar["repairs"])
            self.assertTrue(all(n <= similar["similar"] for n in similar["fitted"].values()))
        with self.assertRaises(ValueError):
            state.get_evidence("JOB-9999")

    def test_similar_means_the_same_fault(self):
        self.assertEqual(evidence._fault("le lave-vaisselle ne démarre plus"), {"demarre"})
        machine = next(m for m in core._machines.values() if m["type"] == "Lave-vaisselle à capot")
        found = evidence._similar(machine, "le lave-vaisselle ne démarre plus", [])
        self.assertTrue(found["examples"] and all("demarre" in nb.unaccent(v["words"]) for v in found["examples"]))
        self.assertEqual(evidence._similar(machine, "le lave-vaisselle", [])["similar"], 0)

    def test_technician_points_add_up(self):
        for t in state.poll_feed(1)[0]["plan"]["technicians"]:
            self.assertAlmostEqual(sum(t["points"].values()), t["score"], delta=0.8)

    def test_bad_events(self):
        for event in ({}, {"customerId": "CLI-0", "text": "x"}, self.event(text=" "), self.event(priority="P9"), self.event(date="2026-12-24")):
            with self.assertRaises(ValueError):
                state.create_job(event)
        self.assertEqual(state.list_jobs(), [])
        with self.assertRaises(ValueError):
            state.get_job("JOB-9999")


if __name__ == "__main__":
    unittest.main()
