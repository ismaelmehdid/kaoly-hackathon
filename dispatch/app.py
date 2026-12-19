"""The one web app: MCP endpoint, HTTP API, onboarding text and the simulation page."""
import json
import logging
import re
from queue import SimpleQueue
from threading import Thread
from time import perf_counter
from pathlib import Path

from fastapi import BackgroundTasks, Body, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from dispatch import mcp, state, telegram
from dispatch.onboarding import install_text

log = logging.getLogger(__name__)
WEB = Path(__file__).parent / "web"
OPTIONAL_BODY = Body(default=None)

app = FastAPI(title="Brévane dispatch")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.exception_handler(ValueError)
def bad_value(_: Request, e: ValueError):
    # The core raises ValueError for both bad input and unknown ids.
    unknown = re.search(r"unknown|not found", str(e), re.I)
    return JSONResponse({"error": str(e)}, 404 if unknown else 400)


@app.exception_handler(RequestValidationError)
def bad_body(_: Request, e: RequestValidationError):
    return JSONResponse({"error": "the body must be a JSON object"}, 400)


@app.exception_handler(HTTPException)
def http_error(_: Request, e: HTTPException):
    return JSONResponse({"error": str(e.detail)}, e.status_code, headers=e.headers)


@app.exception_handler(Exception)
def crash(_: Request, e: Exception):
    log.error("request failed", exc_info=e)
    return JSONResponse({"error": "internal error"}, 500)


@app.post("/mcp")
async def mcp_endpoint(request: Request):
    status, body = await run_in_threadpool(mcp.handle, await request.body(), request.headers)
    return Response(status_code=status) if body is None else JSONResponse(body, status)


@app.api_route("/mcp", methods=["GET", "DELETE"])
def mcp_post_only():
    return JSONResponse({"error": "this MCP server is stateless: use POST"}, 405, headers={"Allow": "POST"})


@app.post("/api/events", status_code=201)
def create_event(body: dict = Body()):
    return state.create_job({"source": "api", **mcp.validate(mcp.EVENT, body)})


@app.post("/api/poll")
def poll(body: dict | None = OPTIONAL_BODY):
    return {"ingested": state.poll_feed(mcp.validate(mcp.POLL, body or {}).get("limit", 1))}


@app.post("/api/poll/live")
def poll_live():
    """The next request of the feed, one JSON line per step, sent when the server has finished that step. `ms` is its duration."""
    lines: SimpleQueue = SimpleQueue()

    def work():
        start = last = perf_counter()

        def report(step: str, data: dict):
            nonlocal last
            now = perf_counter()
            lines.put({"step": step, "ms": round((now - last) * 1000, 1), **data})
            last = perf_counter()

        try:
            jobs = state.poll_feed(1, report)
            lines.put({"step": "done", "ms": round((perf_counter() - start) * 1000, 1), "job": jobs[0] if jobs else None})
        except ValueError as e:
            lines.put({"step": "error", "error": str(e)})
        except Exception as e:
            log.error("live poll failed", exc_info=e)
            lines.put({"step": "error", "error": "internal error"})
        lines.put(None)

    Thread(target=work, daemon=True).start()  # a page that closes early does not stop the job
    return StreamingResponse((json.dumps(line) + "\n" for line in iter(lines.get, None)), media_type="application/x-ndjson",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@app.get("/api/state")
def get_state():
    return state.get_state()


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    return state.get_job(job_id)


@app.get("/api/jobs/{job_id}/evidence")
def get_evidence(job_id: str):
    """The records behind the job: customer file, machine plate, past visits, similar repairs, the technician's day."""
    return state.get_evidence(job_id)


@app.post("/api/jobs/{job_id}/visit")
def visit(job_id: str, body: dict | None = OPTIONAL_BODY):
    return state.complete_visit(job_id, mcp.validate(mcp.VISIT, body or {}).get("usedPartRefs"))


@app.post("/api/jobs/{job_id}/approve")
def approve(job_id: str, body: dict = Body()):
    return state.approve_quote(job_id, mcp.validate(mcp.APPROVE, body)["by"])


@app.post("/api/jobs/{job_id}/sign")
def sign(job_id: str, body: dict = Body()):
    return state.sign_quote(job_id, mcp.validate(mcp.SIGN, body)["signer"])


@app.post("/api/jobs/{job_id}/ask")
def ask(job_id: str):
    return telegram.ask(job_id)


@app.get("/api/telegram")
def telegram_status(request: Request, setup: str = "", info: str = ""):
    if info:
        return telegram.webhook_info()
    return telegram.setup(base_url(request)) if setup else telegram.status()


@app.post("/api/telegram")
def telegram_webhook(request: Request, tasks: BackgroundTasks, body: dict = Body()):
    if not telegram.authorized(request.headers.get("x-telegram-bot-api-secret-token")):
        print("telegram webhook: wrong secret header", flush=True)
        return JSONResponse({"error": "bad secret"}, 401)
    tasks.add_task(telegram.handle, body)
    return {"ok": True}


@app.post("/api/reset")
def reset():
    return state.reset()


@app.get("/healthz")
def healthz():
    return {"ok": True}


def base_url(request: Request) -> str:
    def forwarded(name, default):
        return request.headers.get(name, default).split(",")[0].strip()

    proto = forwarded("x-forwarded-proto", request.url.scheme)
    host = forwarded("x-forwarded-host", request.url.netloc)
    # The host ends up in text an agent executes, so accept only a plain host[:port].
    if proto not in ("http", "https") or not re.fullmatch(r"[A-Za-z0-9.\-]+(:\d+)?", host):
        raise ValueError("invalid host header")
    return f"{proto}://{host}"


@app.get("/install", response_class=PlainTextResponse)
def install(request: Request):
    return install_text(base_url(request))


@app.get("/")
def index():
    page = WEB / "index.html"
    if page.is_file():
        return FileResponse(page)
    return PlainTextResponse(
        "Brevane dispatch server.\n\nPOST /mcp\nPOST /api/events\nPOST /api/poll\nPOST /api/poll/live\nGET /api/state\nGET /api/jobs/{id}\nGET /api/jobs/{id}/evidence\n"
        "POST /api/jobs/{id}/visit\nPOST /api/jobs/{id}/approve\nPOST /api/jobs/{id}/sign\nPOST /api/reset\n"
        "GET /install\nGET /healthz\n")


@app.get("/web")
@app.get("/web/")
@app.get("/web/index.html")
def web_index():
    # The page loads "web/sim.js" relative to its own URL, so it only works at "/".
    return RedirectResponse("/")


if WEB.is_dir():
    app.mount("/web", StaticFiles(directory=WEB))
