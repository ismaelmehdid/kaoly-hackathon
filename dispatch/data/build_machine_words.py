"""Build machine_words.json: the words customers use for each machine type, counted in the Paris history.

Run from the repo root: python3 -m dispatch.data.build_machine_words
Keeps a term (1 or 2 consecutive words) when it was said at least 20 times and 95% of its uses fall on one or two
machine types. Then takes the most used terms first and drops a term that names no new machine: "panne" only appears
next to "glaçons", so it says nothing by itself. Words of a type's own name that customers rarely use are added when
they belong to that type alone.
"""
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

from dispatch import core

HISTORY = Path(__file__).parents[2] / "data/interventions/interventions_idf.csv"
MIN_USES, COVERAGE, MAX_TYPES = 20, 0.95, 2
GENERIC = {"machine"}  # only said with ice machines in the history, but any machine is a "machine"


def rows() -> list[tuple[str, str, str]]:
    """(call date, symptom, machine type), one per visit: the file repeats 326 rows."""
    with HISTORY.open(encoding="utf-8-sig") as f:
        visits = {r["intervention_id"]: r for r in csv.DictReader(f)}
    return [
        (r["date_demande"], r["symptome_client"], core._machines[r["equipement_id"]]["type"])
        for r in visits.values() if r["symptome_client"] and r["equipement_id"] in core._machines
    ]


def build(history: list[tuple[str, str, str]]) -> dict[str, list[str]]:
    uses, calls = defaultdict(Counter), defaultdict(set)
    for i, (_, symptom, kind) in enumerate(history):
        for term in core.terms(symptom):
            uses[term][kind] += 1
            calls[term].add(i)
    kept = []
    for term, kinds in uses.items():
        if term in GENERIC:
            continue
        top = kinds.most_common(MAX_TYPES)
        while len(top) > 1 and sum(n for _, n in top[:-1]) >= COVERAGE * kinds.total():
            top.pop()
        if kinds.total() >= MIN_USES and sum(n for _, n in top) >= COVERAGE * kinds.total():
            kept.append((len(top), -kinds.total(), len(term), term, [kind for kind, _ in top]))
    found, named = {}, set()
    for *_, term, kinds in sorted(kept):
        if len(calls[term] - named) >= MIN_USES:
            found[term] = kinds
            named |= calls[term]
    types = {m["type"] for m in core._machines.values()}
    owners = defaultdict(set)
    for kind in types:
        for word in core.nb.words(kind):
            owners[word].add(kind)
    for word, kinds in owners.items():
        if len(kinds) == 1 and word not in GENERIC and uses[word].total() < MIN_USES:
            found[word] = list(kinds)
    return dict(sorted(found.items()))


if __name__ == "__main__":
    path = Path(__file__).parent / "machine_words.json"
    path.write_text(json.dumps(build(rows()), ensure_ascii=False, indent=0) + "\n", "utf-8")
    print(len(json.loads(path.read_text("utf-8"))), "terms")
