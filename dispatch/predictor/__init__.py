"""Part prediction from the customer's words. Contract: CONTEXT.md, "Contract: predictor"."""

READY = False
INFO = {"name": "not trained yet", "baseModel": None, "measured": {}}


def predict(machine: dict, symptom: str, k: int = 3) -> list[tuple[str, float]]:
    raise RuntimeError("predictor artefact or its libraries are missing")
