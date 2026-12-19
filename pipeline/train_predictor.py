#!/usr/bin/env python3
"""Fine-tune and measure the part predictor that dispatch/predictor serves.

  python3 pipeline/train_predictor.py          train on jobs before the split, write the artefact, measure it
  python3 pipeline/train_predictor.py --eval   measure the committed artefact on the held-out jobs

Needs dispatch/requirements-model.txt. Same split and same held-out jobs as pipeline/parts.py. Nothing dated on or after
the split is used for training. Epochs, learning rate and list layout were chosen on the jobs of March to May 2026.
"""
import argparse
import importlib
import json
import math
import random
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "examples")]
from load_data import load_csv  # noqa: E402
from parts_model import NaiveBayes  # noqa: E402

SPLIT = "2026-06-01"
BASE, REVISION = "intfloat/multilingual-e5-small", "614241f622f53c4eeff9890bdc4f31cfecc418b3"
EPOCHS, LR, HEAD_LR, BATCH = 4, 1e-3, 3e-3, 32
OUT = ROOT / "dispatch/predictor"
REF = re.compile(r"[A-Z]+-[A-Z]{3}-\d+")


def load():
    """(jobs, reports). A job is a part fitted in Paris, as in pipeline/parts.py. A report is a visit, Paris or Lyon, whose
    written report names one catalogue part but that has no Paris fitted-part row: more training text, never a test job."""
    visits = {}
    for row in load_csv("interventions/interventions_idf.csv"):
        visits.setdefault(row["intervention_id"], row)
    machines = {m["equipement_id"]: m for m in load_csv("parc/parc_equipements.csv")}
    catalogue = {c["ref"] for c in load_csv("stock/catalogue_pieces.csv")}
    used, jobs, reports, seen = defaultdict(set), [], [], set()
    linked = {v["intervention_origine"] for v in visits.values()}
    ordered = defaultdict(list)  # machine -> first visits that ended with a part to order and have no linked return
    for v in visits.values():
        if v["type"] == "depannage" and v["resultat"] == "piece_a_commander" and v["equipement_id"] and v["intervention_id"] not in linked:
            ordered[v["equipement_id"]].append(v)

    def example(machine_id, symptom, part, call, fitted):
        m = machines.get(machine_id, {})
        return {"type": m.get("type", ""), "brand": m.get("marque", ""), "symptom": symptom, "part": part, "call": call, "fitted": fitted}

    def first_visit(first, fitted):
        """The visit that ordered the part. The link is blank on many returns: take the last order on that machine in 45 days."""
        if first["type"] != "revisite":
            return first
        end = datetime.fromisoformat(fitted["debut_intervention"])
        near = [v for v in ordered[first["equipement_id"]]
                if timedelta(0) < end - datetime.fromisoformat(v["debut_intervention"]) < timedelta(days=45)]
        return max(near, key=lambda v: v["debut_intervention"], default=None)

    for u in load_csv("interventions/pieces_utilisees.csv"):
        used[u["intervention_id"]].add(u["ref_piece"])
        fitted = visits.get(u["intervention_id"])
        if not fitted:
            continue
        first = visits.get(fitted["intervention_origine"], fitted)
        seen |= {first["intervention_id"], fitted["intervention_id"]}
        jobs.append(example(first["equipement_id"] or fitted["equipement_id"], first["symptome_client"], u["ref_piece"],
                            first["date_demande"], fitted["debut_intervention"]))
        order = first_visit(first, fitted)
        jobs[-1]["return"] = order is not None and order is not fitted and order["resultat"] == "piece_a_commander"
        # Its first report may be a training row: requested before the split, or not found and too close to the split to tell.
        margin = str(datetime.fromisoformat(SPLIT) + timedelta(days=45))
        jobs[-1]["seen"] = order["date_demande"] < SPLIT if order else first["date_demande"] < margin
    for v in visits.values():
        parts = set(REF.findall(v["compte_rendu"])) & catalogue
        if v["intervention_id"] not in seen and v["symptome_client"] and len(parts) == 1:
            reports.append(example(v["equipement_id"], v["symptome_client"], parts.pop(), v["date_demande"], v["debut_intervention"]))
    for v in load_csv("interventions/interventions_lyon.csv"):
        parts = used[v["N° bon"]] | (set(REF.findall(v["Observations"])) & catalogue)
        if len(parts) == 1 and v["Panne signalée"] and v["Date interv"]:
            day, month, year = v["Date interv"].split("/")
            date = f"{2000 + int(year) % 100}-{month}-{day}"
            reports.append(example(v["Matériel"], v["Panne signalée"], parts.pop(), date, date))
    return jobs, reports, catalogue


def family(ref):
    return ref.split("-")[0]


def reference_weights(rows, catalogue):
    """family -> brand code -> reference -> weight: times fitted, plus two jobs' worth of the overall size mix."""
    fitted, sizes = Counter(r["part"] for r in rows), Counter(r["part"].split("-")[2] for r in rows)
    table = defaultdict(lambda: defaultdict(dict))
    for ref in sorted(catalogue):
        name, brand, size = ref.split("-")
        table[name][brand][ref] = round(fitted[ref] + 2 * sizes[size] / len(rows), 4)
    return table


def train():
    import torch
    from peft import LoraConfig, get_peft_model
    from safetensors.torch import save_file
    from transformers import AutoModel, AutoTokenizer
    from dispatch.predictor import text

    random.seed(0), torch.manual_seed(0)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    jobs, reports, catalogue = load()
    rows = [r for r in jobs + reports if r["fitted"] < SPLIT]
    assert all(r["call"] < SPLIT for r in rows)
    names = sorted({family(r["part"]) for r in rows})
    tok = AutoTokenizer.from_pretrained(BASE, revision=REVISION)
    encoder = AutoModel.from_pretrained(BASE, revision=REVISION)
    encoder = get_peft_model(encoder, LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, target_modules=["query", "key", "value"])).to(device)
    head = torch.nn.Linear(encoder.config.hidden_size, len(names)).to(device)
    lora = [p for p in encoder.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW([{"params": lora, "lr": LR}, {"params": head.parameters(), "lr": HEAD_LR}], weight_decay=0.01)
    steps = EPOCHS * math.ceil(len(rows) / BATCH)
    schedule = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda s: min(1, (s + 1) / (0.1 * steps)) * max(0.02, 1 - s / steps))
    encoder.train()
    for epoch in range(EPOCHS):
        random.shuffle(rows)
        total = 0
        for i in range(0, len(rows), BATCH):
            part = rows[i:i + BATCH]
            batch = tok([text(r, r["symptom"]) for r in part], padding=True, truncation=True, max_length=64, return_tensors="pt").to(device)
            mask = batch["attention_mask"].unsqueeze(-1)
            logits = head((encoder(**batch).last_hidden_state * mask).sum(1) / mask.sum(1))
            loss = torch.nn.functional.cross_entropy(logits, torch.tensor([names.index(family(r["part"])) for r in part], device=device))
            optimizer.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(lora, 1.0)
            optimizer.step()
            schedule.step()
            total += loss.item() * len(part)
        print(f"epoch {epoch + 1}: training loss {total / len(rows):.3f}", flush=True)
    encoder.cpu().save_pretrained(OUT / "adapter")
    (OUT / "adapter/README.md").unlink(missing_ok=True)  # empty model card template
    save_file({k: v.cpu().contiguous() for k, v in head.state_dict().items()}, OUT / "head.safetensors")
    table = reference_weights(rows, catalogue)
    (OUT / "model.json").write_text(json.dumps({
        "name": "multilingual-e5-small, LoRA fine-tuned on Brévane job history", "baseModel": BASE, "baseRevision": REVISION,
        "trainJobs": len(rows), "families": names, "references": {n: table[n] for n in names},
    }, ensure_ascii=False, separators=(",", ":")) + "\n")


def evaluate():
    from dispatch import predictor

    if not predictor.READY:  # imported before train() wrote the artefact
        importlib.reload(predictor)
    assert predictor.READY, predictor.INFO
    jobs, _, catalogue = load()
    before, test = [j for j in jobs if j["fitted"] < SPLIT], [j for j in jobs if j["call"] >= SPLIT and not j["seen"]]
    returns = [i for i, j in enumerate(test) if j["return"]]
    probabilities = predictor.families([predictor.text(j, j["symptom"]) for j in test])
    ours = [[r for r, _ in predictor.references(p, j, 15)] for p, j in zip(probabilities, test)]
    bayes = NaiveBayes(0.4, 2.5).fit(before)  # settings of pipeline/parts.py
    base = [[r for r, _ in bayes.predict(j)[:15]] for j in test]
    assert all(r in catalogue for refs in ours for r in refs)

    def share(lists, k, rows, key=lambda ref: ref):
        return round(sum(key(test[i]["part"]) in map(key, lists[i][:k]) for i in rows) / len(rows), 4)

    def measure(lists):
        every = range(len(test))
        return {"exactReference": {f"top{k}": share(lists, k, every) for k in (1, 3, 5, 15)},
                "partFamily": {f"top{k}": share(lists, k, every, family) for k in (1, 3, 5)},
                "returnAvoidable": {f"top{k}": share(lists, k, returns) for k in (3, 5, 15)}}

    ranked = [sorted(p, key=p.get, reverse=True) for p in probabilities]
    classifier = {f"top{k}": round(sum(family(j["part"]) in r[:k] for r, j in zip(ranked, test)) / len(test), 4) for k in (1, 3)}
    told = [[r for r, _ in predictor.references({family(j["part"]): 1.0}, j, 3)] for j in test]
    limit = {f"top{k}": share(told, k, range(len(test))) for k in (1, 3)}

    predictor.predict(test[0], test[0]["symptom"])
    start = time.perf_counter()
    for j in test[:50]:
        predictor.predict(j, j["symptom"])
    print(f"{(time.perf_counter() - start) / 50 * 1000:.0f} ms per request on CPU")
    return {
        "measuredOn": f"Paris jobs called on or after {SPLIT}, never used in training", "split": SPLIT, "testJobs": len(test), "returnVisits": len(returns),
        "excludedJobs": sum(j["call"] >= SPLIT and j["seen"] for j in jobs),
        "model": measure(ours), "naiveBayes": measure(base),
        "familyClassifier": classifier, "exactReferenceIfFamilyKnown": limit,
        "meaning": {"exactReference": "the catalogue reference fitted is the first suggestion (top1) or among the first 3, 5 or 15",
                    "partFamily": "the kind of part fitted (for example regulator, pump, door seal) is the first suggestion or among the first 3 or 5",
                    "returnAvoidable": "jobs that needed a second visit for a missing part: the part fitted was among the first 3, 5 or 15 "
                                       "suggestions at the first call, so loading them could have avoided the return if they were in stock",
                    "excludedJobs": "left out of the test: the report of their first visit was, or may have been, a training row",
                    "familyClassifier": "the fine-tuned model's own ranking of part families, before a size is chosen",
                    "exactReferenceIfFamilyKnown": "limit set by the data: the right family is given and only the size is guessed"},
    }


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--eval", action="store_true")
    only_eval = args.parse_args().eval
    if not only_eval:
        train()
        (OUT / "metrics.json").write_text("{}\n")
    metrics = evaluate()
    if not only_eval:
        (OUT / "metrics.json").write_text(json.dumps(metrics, ensure_ascii=False, indent=1) + "\n")
    print(json.dumps(metrics, ensure_ascii=False, indent=1))
