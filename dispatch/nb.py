"""Naive Bayes part classifier. Port of lib/core/model.ts over data/model.json."""
import json
import math
import re
import unicodedata
from pathlib import Path

MODEL = json.loads((Path(__file__).parent / "data" / "model.json").read_text("utf-8"))
STOP = set("le la les l de des du d un une on a au aux en et est qui que se s ne n y il elle ce c nous notre dans sur".split())


def unaccent(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.category(c).startswith("M"))


def words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", unaccent(text)) if w not in STOP]


def predict(machine: dict, symptom: str, k: int = 3) -> list[tuple[str, float]]:
    """Top parts as (ref, probability), best first. Empty when nothing in the input is known to the model."""
    kind, brand = machine["type"], machine["brand"]
    counts, alpha, parts = MODEL["counts"], MODEL["alpha"], MODEL["parts"]
    features = [f"T={kind}", f"B={brand}", f"TB={kind}|{brand}"] if kind else []
    known = [f for f in features + [f"w={w}" for w in words(symptom)] if f in counts]
    if not known:
        return []
    vocab = len(counts)
    score = [
        math.log(n) - len(known) * math.log(total + alpha * vocab) + len(known) * math.log(alpha)
        for n, total in zip(MODEL["n"], MODEL["total"])
    ]
    for f in known:
        c = counts[f]
        for part, count in zip(c[::2], c[1::2]):
            score[part] += math.log(count + alpha) - math.log(alpha)
    top = max(score)
    e = [math.exp((s - top) / MODEL["temperature"]) for s in score]
    z = sum(e)
    return sorted(((ref, x / z) for ref, x in zip(parts, e)), key=lambda r: (-r[1], r[0]))[:k]
