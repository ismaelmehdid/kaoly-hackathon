"""Part prediction from the customer's words. Contract: CONTEXT.md, "Contract: predictor".

A LoRA adapter and a linear head on a small open-source encoder read "type | brand | symptom" and give a
probability per part family (REGUL, POMPE, ...). The reference follows: the brand code comes from the machine, the size
from how often each size was fitted in that family. Trained and measured by pipeline/train_predictor.py.
"""
import json
from pathlib import Path

HERE = Path(__file__).parent
READY = False
INFO = {"name": "part predictor (not loaded)", "baseModel": None, "measured": {}}
_net = None


def text(machine: dict, symptom: str) -> str:
    # The machine model number is left out: on the training jobs it says nothing about the part or its size.
    return " | ".join([machine.get("type") or "", machine.get("brand") or "", symptom or ""]).lower()


def families(texts: list[str]) -> list[dict[str, float]]:
    """Probability of each part family, one dict per text."""
    import torch

    tok, encoder, head, names = _net
    out = []
    with torch.inference_mode():
        for i in range(0, len(texts), 64):
            batch = tok(texts[i:i + 64], padding=True, truncation=True, max_length=64, return_tensors="pt")
            mask = batch["attention_mask"].unsqueeze(-1)
            mean = (encoder(**batch).last_hidden_state * mask).sum(1) / mask.sum(1)
            out += [dict(zip(names, row)) for row in head(mean).softmax(1).tolist()]
    return out


def references(family: dict[str, float], machine: dict, k: int) -> list[tuple[str, float]]:
    """Split each family's probability over its catalogue references for this brand."""
    code, ranked = (machine.get("brand") or "")[:3].upper(), []
    for name, p in family.items():
        brands = _refs[name]
        # UNI parts fit every brand. Unknown brand: keep all brands of the family.
        refs = brands.get("UNI") or brands.get(code) or {r: w for b in brands.values() for r, w in b.items()}
        total = sum(refs.values())
        ranked += [(ref, p * w / total) for ref, w in refs.items()]
    return sorted(ranked, key=lambda x: (-x[1], x[0]))[:k]


def predict(machine: dict, symptom: str, k: int = 3) -> list[tuple[str, float]]:
    """Catalogue references with their probability, best first."""
    if not READY:
        raise RuntimeError("predictor artefact or its libraries are missing")
    return references(families([text(machine, symptom)])[0], machine, k)


try:
    _meta = json.loads((HERE / "model.json").read_text())
    _refs = _meta["references"]
    INFO = {"name": _meta["name"], "baseModel": _meta["baseModel"], "measured": json.loads((HERE / "metrics.json").read_text())}

    import torch
    from peft import PeftModel
    from safetensors.torch import load_file
    from transformers import AutoModel, AutoTokenizer

    _base = {"pretrained_model_name_or_path": _meta["baseModel"], "revision": _meta["baseRevision"]}
    _encoder = PeftModel.from_pretrained(AutoModel.from_pretrained(**_base), HERE / "adapter").merge_and_unload().eval()
    _head = torch.nn.Linear(_encoder.config.hidden_size, len(_meta["families"]))
    _head.load_state_dict(load_file(HERE / "head.safetensors"))
    _net = (AutoTokenizer.from_pretrained(**_base), _encoder, _head, _meta["families"])
    READY = True
except Exception as error:  # libraries, artefact or base model missing: the caller falls back to the naive Bayes
    INFO = {**INFO, "unavailable": f"{type(error).__name__}: {error}"[:200]}
