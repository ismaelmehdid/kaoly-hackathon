"""MCP over streamable HTTP: stateless JSON-RPC, JSON responses only.

Serves both protocol eras: 2026-07-28 (per-request _meta, server/discover) and the older
initialize handshake. Port of lib/mcp/server.ts.
"""
import json
import logging
import re

from dispatch import core, state, telegram

log = logging.getLogger(__name__)

MODERN = "2026-07-28"
LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
META = "io.modelcontextprotocol/"
SERVER_INFO = {"name": "brevane-dispatch", "version": "2.0.0"}
DEFAULT_DATE = "2026-12-01"


def text(description, max_length=200):
    return {"type": "string", "minLength": 1, "maxLength": max_length, "description": description}


CUSTOMER = text("Customer id from search_customers.")
MACHINE = text("Machine id from get_customer.")
TECHNICIAN = text("Technician id from list_technicians.")
WORDS = text("The customer's own words, French or English.", 1000)
PRIORITY = {"type": "string", "enum": ["P1", "P2", "P3"], "description": "P1 is the most urgent."}
JOB = text("Job id, such as JOB-0001.")
# The roster and the live schedule only cover these five days.
DATE = {"type": "string", "pattern": "^2026-12-0[1-5]$", "description": "Job date, from 2026-12-01 to 2026-12-05."}


def refs(description):
    return {"type": "array", "items": {"type": "string"}, "maxItems": 10, "description": description}


def schema(properties, required=()):
    return {"type": "object", "properties": properties, "required": list(required), "additionalProperties": False}


EVENT = schema({
    "customerId": CUSTOMER,
    "machineId": {**MACHINE, "description": "Machine id. Leave it out and the server finds it from the words, or asks which one."},
    "text": WORDS,
    "priority": PRIORITY,
    "date": {**DATE, "description": DATE["description"] + " Default: 2026-12-01."},
    "source": {"type": "string", "enum": ["manual", "api", "cron"], "description": "Where the request came from."},
}, ["customerId", "text"])
POLL = schema({"limit": {"type": "integer", "minimum": 1, "maximum": 34}})
VISIT = schema({"usedPartRefs": refs("References of the parts used. Leave out if as planned.")})
APPROVE = schema({"by": text("Name of the person who approved.")}, ["by"])
SIGN = schema({"signer": text("Name of the customer who signed.")}, ["signer"])


def with_job(base):
    return schema({"jobId": JOB, **base["properties"]}, ["jobId", *base["required"]])


def validate(spec, value):
    """Check value against the JSON Schema subset used in this file. Returns it without null or empty fields."""
    if not isinstance(value, dict):
        raise ValueError("Wrong format, send a JSON object")
    value = {k: v for k, v in value.items() if v not in (None, "")}
    for key in spec["required"]:
        if key not in value:
            raise ValueError(f'"{key}" is missing, send it')
    for key, v in value.items():
        rule = spec["properties"].get(key)
        if rule is None:
            raise ValueError(f'"{key}" is not a known field, send only: {", ".join(spec["properties"]) or "no fields"}')
        kind = rule["type"]
        if kind == "string":
            if not isinstance(v, str) or not v.strip():
                raise ValueError(f'"{key}" must be text and not empty')
            if len(v) > rule.get("maxLength", 200):
                raise ValueError(f'"{key}" must be at most {rule.get("maxLength", 200)} characters')
            if "enum" in rule and v not in rule["enum"]:
                raise ValueError(f'"{key}" must be one of {", ".join(rule["enum"])}')
            if "pattern" in rule and not re.fullmatch(rule["pattern"], v):
                raise ValueError(f'"{key}" is not valid, send: {rule["description"]}')
        elif kind == "integer":
            if type(v) is not int or not rule["minimum"] <= v <= rule["maximum"]:
                raise ValueError(f'"{key}" must be a whole number from {rule["minimum"]} to {rule["maximum"]}')
        elif not isinstance(v, list) or len(v) > rule["maxItems"] or not all(isinstance(r, str) and r for r in v):
            raise ValueError(f'"{key}" must be a list of up to {rule["maxItems"]} part references')
    return value


def _list_technicians(a):
    date, agency = a.get("date", DEFAULT_DATE), a.get("agency")
    current = state.get_state()
    # The state's trucks carry the stock left after reservations; other days only have the plain fleet.
    trucks = current["trucks"] if date == current["date"] else core.list_fleet(date, agency)
    wanted, only = a.get("partRefs"), a.get("technicianId")

    def view(truck):
        stock = truck["stock"]
        row = {**truck, "partsInStock": sum(s["quantity"] for s in stock)}
        if wanted is not None:
            row["stock"] = [s for s in stock if s["ref"] in wanted]
        elif only is None:  # every van in full is 250 KB, more than an agent reads from one call
            del row["stock"]
        return row

    return {"date": date, "technicians": [
        view(t) for t in trucks if agency in (None, t["agency"]) and only in (None, t["technicianId"])
    ]}


def _list_jobs(_):
    return {"jobs": [{
        **{k: job[k] for k in ("id", "createdAt", "source", "status", "text", "appointment", "orders")},
        "customer": job["plan"]["customer"]["name"], "partRefs": job["plan"]["partRefs"],
    } for job in state.list_jobs()]}


def _get_customer(a):
    customer = core.get_customer(a["customerId"], a.get("date"))
    if not customer:
        raise ValueError(f"Unknown customer: {a['customerId']}, send an id from search_customers")
    return customer


def _rank(a):
    kept = a.pop("partRefs", None)
    if kept is None:
        kept = [p["ref"] for p in core.suggest_parts(a["machineId"], a["symptom"])[:1]]
    return {"technicians": core.rank_technicians(a, kept)}


# name: (description, input schema, function)
TOOLS = {
    "list_technicians": (
        "Call this to see where technicians are and, with partRefs or technicianId, what is in their vans.",
        schema({"date": DATE, "agency": {"type": "string", "enum": ["idf", "lyon"], "description": "idf is Paris, lyon is Lyon."}, "technicianId": TECHNICIAN,
                "partRefs": refs("Part references to look for.")}),
        _list_technicians),
    "search_customers": (
        "Call this first to find a customer by name, city or id.",
        schema({"query": text("Name, city or id, in full or in part."), "limit": {"type": "integer", "minimum": 1, "maximum": 10}}, ["query"]),
        lambda a: {"customers": core.search_customers(a["query"], a.get("limit", 10))}),
    "get_customer": (
        "Call this to see a customer's machines and contracts.",
        schema({"customerId": CUSTOMER, "date": {"type": "string", "pattern": r"^\d{4}-\d{2}-\d{2}$", "description": "Date to check the contracts on, YYYY-MM-DD."}}, ["customerId"]),
        _get_customer),
    "list_open_requests": (
        "Call this to see the open breakdowns of 1 to 5 December 2026.",
        schema({}), lambda a: {"requests": core.list_open_requests()}),
    "predict_parts": (
        "Call this to get the three most likely parts for a breakdown, with price and stock.",
        schema({"machineId": MACHINE, "symptom": WORDS, "technicianId": TECHNICIAN}, ["machineId", "symptom"]),
        lambda a: {"parts": core.suggest_parts(a["machineId"], a["symptom"], a.get("technicianId"))}),
    "rank_technicians": (
        "Call this to compare the technicians available for a job, best first, with reasons.",
        schema({"customerId": CUSTOMER, "machineId": MACHINE, "symptom": WORDS, "priority": PRIORITY, "date": DATE,
                "partRefs": refs("Part references needed. Default: the most likely part.")},
               ["customerId", "machineId", "symptom", "priority", "date"]),
        _rank),
    "dispatch_request": (
        "Call this to create a job: it picks the technician, reserves parts or places a simulated order, and books the visit.",
        EVENT, lambda a: state.create_job({"source": "manual", **a})),
    "order_parts": (
        "Call this to order extra parts for a job; the order is simulated, nothing is sent.",
        schema({"jobId": JOB, "refs": refs("Part references to order.")}, ["jobId", "refs"]),
        lambda a: {"orders": state.order_parts(a["jobId"], a["refs"])}),
    "get_job": (
        "Call this to see everything about one job.",
        schema({"jobId": JOB}, ["jobId"]), lambda a: state.get_job(a["jobId"])),
    "list_jobs": (
        "Call this to see all jobs in short; a server restart clears them.",
        schema({}), _list_jobs),
    "ask_technician": (
        "Call this when the visit is done, to ask the technician on Telegram which part was used; the answer drafts the quote.",
        schema({"jobId": JOB}, ["jobId"]), lambda a: telegram.ask(a["jobId"])),
    "complete_visit": (
        "Call this when the visit is done, to draft the quote from the parts used.",
        with_job(VISIT), lambda a: state.complete_visit(a["jobId"], a.get("usedPartRefs"))),
    "approve_quote": (
        "Call this only after a named person has read the quote and said yes.",
        with_job(APPROVE), lambda a: state.approve_quote(a["jobId"], a["by"])),
    "sign_quote": (
        "Call this only after the customer has signed the approved quote.",
        with_job(SIGN), lambda a: state.sign_quote(a["jobId"], a["signer"])),
}


class RpcError(Exception):
    def __init__(self, code, message, status=200, data=None):
        super().__init__(message)
        self.code, self.message, self.status, self.data = code, message, status, data


def call_tool(params):
    name, args = params.get("name"), params.get("arguments")
    if not isinstance(name, str) or name not in TOOLS:
        raise RpcError(-32602, f"Unknown tool: {name}")
    _, spec, run = TOOLS[name]
    try:
        result = run(validate(spec, {} if args is None else args))
        return {"content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
                "structuredContent": result, "isError": False}
    except ValueError as e:  # goes back to the model so it can correct the call
        message = str(e)
    except Exception:
        log.exception("tool %s failed", name)
        message = "The server failed, check list_jobs before trying again"
    return {"content": [{"type": "text", "text": message}], "isError": True}


def check_modern(headers, method, params, meta):
    version = meta[META + "protocolVersion"]

    def match(name, expected):
        if headers.get(name) != expected:
            raise RpcError(-32020, f"Header mismatch: {name}", 400)

    match("MCP-Protocol-Version", version)
    if version != MODERN:
        raise RpcError(-32022, "Unsupported protocol version", 400, {"supported": [MODERN, *LEGACY], "requested": version})
    match("Mcp-Method", method)
    if method == "tools/call":
        match("Mcp-Name", params.get("name"))
    if not isinstance(meta.get(META + "clientCapabilities"), dict):
        raise RpcError(-32602, "Missing clientCapabilities in _meta", 400)


def dispatch(method, params, modern):
    cache = {"ttlMs": 3_600_000, "cacheScope": "public"}
    if method == "tools/list":
        tools = [{"name": n, "description": d, "inputSchema": s} for n, (d, s, _) in TOOLS.items()]
        return {"tools": tools, **(cache if modern else {})}
    if method == "tools/call":
        return call_tool(params)
    if method == "server/discover":
        return {"supportedVersions": [MODERN, *LEGACY], "capabilities": {"tools": {}}, **cache}
    if not modern and method == "ping":
        return {}
    if not modern and method == "initialize":
        asked = params.get("protocolVersion")
        if not isinstance(asked, str):
            raise RpcError(-32602, '"protocolVersion" is required')
        return {"protocolVersion": asked if asked in LEGACY else LEGACY[0],
                "capabilities": {"tools": {}}, "serverInfo": SERVER_INFO}
    raise RpcError(-32601, f"Method not found: {method}", 404 if modern else 200)


def handle(body: bytes, headers) -> tuple[int, dict | None]:
    """One JSON-RPC message in, (HTTP status, response body or None) out."""
    msg_id = None
    try:
        try:
            message = json.loads(body)
        except ValueError:
            raise RpcError(-32700, "Parse error", 400) from None
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0" or not isinstance(message.get("method"), str):
            raise RpcError(-32600, "Invalid request", 400)
        # Notifications (initialized, cancelled) need no work here.
        if "id" not in message:
            return 202, None
        msg_id, method = message["id"], message["method"]
        params = message.get("params") or {}
        if not isinstance(params, dict):
            raise RpcError(-32602, '"params" must be an object')
        meta = params.get("_meta")
        meta = meta if isinstance(meta, dict) else {}
        modern = META + "protocolVersion" in meta
        if modern:
            check_modern(headers, method, params, meta)
        result = dispatch(method, params, modern)
        if modern:
            result = {"resultType": "complete", **result, "_meta": {META + "serverInfo": SERVER_INFO}}
        return 200, {"jsonrpc": "2.0", "id": msg_id, "result": result}
    except RpcError as e:
        error = {"code": e.code, "message": e.message, **({"data": e.data} if e.data is not None else {})}
        return e.status, {"jsonrpc": "2.0", "id": msg_id, "error": error}
    except Exception:
        log.exception("MCP request failed")
        return 500, {"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32603, "message": "Internal error"}}
