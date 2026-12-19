"""Multinomial naive Bayes over the facts known when the customer calls (standard library only)."""
import math
import re
import unicodedata
from collections import Counter, defaultdict

STOP = set("le la les l de des du d un une on a au aux en et est qui que se s ne n y il elle ce c nous notre dans sur".split())


def words(text):
    """Lower case, no accents, single words. public/parts/model.js must do exactly the same."""
    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return [t for t in re.findall(r"[a-z0-9]+", text) if t not in STOP]


def features(job, use=("machine", "symptom")):
    out = []
    if "machine" in use and job["type"]:
        out += ["T=" + job["type"], "B=" + job["brand"], "TB=" + job["type"] + "|" + job["brand"]]
    if "symptom" in use:
        out += ["w=" + w for w in words(job["symptom"])]
    return out


class NaiveBayes:
    def __init__(self, alpha=0.05, temperature=1.0, use=("machine", "symptom")):
        self.alpha, self.temperature, self.use = alpha, temperature, use
        self.n, self.total, self.counts, self.vocab = Counter(), Counter(), defaultdict(Counter), set()

    def add(self, job):
        self.n[job["part"]] += 1
        for f in features(job, self.use):
            self.counts[f][job["part"]] += 1
            self.total[job["part"]] += 1
            self.vocab.add(f)

    def fit(self, jobs):
        for job in jobs:
            self.add(job)
        return self

    def scores(self, job):
        feats = [self.counts[f] for f in features(job, self.use) if f in self.vocab]
        a, v = self.alpha, len(self.vocab)
        out = {}
        for part, n in self.n.items():
            base = math.log(self.total[part] + a * v)
            out[part] = math.log(n) + sum(math.log(c.get(part, 0) + a) - base for c in feats)
        return out

    def predict(self, job):
        """[(part, probability)] best first; ties broken by reference so runs are repeatable."""
        s = {p: x / self.temperature for p, x in self.scores(job).items()}
        top = max(s.values())
        e = {p: math.exp(x - top) for p, x in s.items()}
        z = sum(e.values())
        return sorted(((p, x / z) for p, x in e.items()), key=lambda t: (-t[1], t[0]))
