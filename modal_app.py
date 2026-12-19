"""Modal deployment of the dispatch server: modal deploy modal_app.py"""
import json
import urllib.request
from pathlib import Path

import modal

HERE = Path(__file__).parent
MODEL_REQUIREMENTS = HERE / "dispatch/requirements-model.txt"

image = modal.Image.debian_slim(python_version="3.12").pip_install_from_requirements(
    str(HERE / "dispatch/requirements.txt"))
MODEL_META = HERE / "dispatch/predictor/model.json"
if MODEL_REQUIREMENTS.exists() and MODEL_META.exists():
    meta = json.loads(MODEL_META.read_text())
    base = f"pretrained_model_name_or_path='{meta['baseModel']}', revision='{meta['baseRevision']}'"
    # CPU wheels of torch, then the base model baked into the image so a container starts without a download.
    image = image.pip_install_from_requirements(
        str(MODEL_REQUIREMENTS), extra_index_url="https://download.pytorch.org/whl/cpu"
    ).run_commands(
        'python -c "from transformers import AutoModel, AutoTokenizer; '
        f'AutoModel.from_pretrained({base}); AutoTokenizer.from_pretrained({base})"')
# add_local_dir, not add_local_python_source: the latter skips the JSON data and the web page.
image = image.add_local_dir(HERE / "dispatch", "/root/dispatch", ignore=["**/__pycache__"])

app = modal.App("brevane-dispatch", image=image)


# One container holds the in-memory state. The 5-minute poll keeps it inside the 20-minute idle window.
@app.function(max_containers=1, scaledown_window=1200, cpu=2, memory=4096,
              secrets=[modal.Secret.from_name("brevane-telegram")])
@modal.concurrent(max_inputs=50)
@modal.asgi_app()
def web():
    from dispatch.app import app as asgi

    return asgi


@app.function(schedule=modal.Period(minutes=5))
def poll():
    request = urllib.request.Request(
        web.get_web_url() + "/api/poll", data=json.dumps({"limit": 1}).encode(),
        headers={"content-type": "application/json"}, method="POST")
    with urllib.request.urlopen(request, timeout=120) as response:
        jobs = json.load(response)["ingested"]
    print("ingested:", ", ".join(j["id"] for j in jobs) or "nothing new")
