"""Check every route and every MCP tool of the dispatch server in-process, on real ids.

Run from the repo root: uv run --with fastapi --with httpx python scripts/dispatch_check.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1]))

from fastapi.testclient import TestClient  # noqa: E402

from dispatch.app import app  # noqa: E402
from dispatch.mcp import TOOLS  # noqa: E402

client = TestClient(app, raise_server_exceptions=False)
passed, failed, called = 0, [], set()


def check(name, ok, detail=""):
    global passed
    if ok:
        passed += 1
    else:
        failed.append(name)
        print(f"FAIL {name} {str(detail)[:300]}")


def http(method, path, body=None, status=200):
    r = client.request(method, path, json=body)
    check(f"{method} {path} -> {status}", r.status_code == status, f"got {r.status_code}: {r.text}")
    return r


def rpc(method, params=None, headers=None, status=200):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}, headers=headers)
    check(f"rpc {method} status", r.status_code == status, r.text)
    return r.json()


def tool(name, args, error=False):
    called.add(name)
    result = rpc("tools/call", {"name": name, "arguments": args}).get("result", {})
    check(f"tool {name}{' rejects bad input' if error else ''}", result.get("isError") is error, result)
    if not error:
        check(f"tool {name} returns an object", isinstance(result.get("structuredContent"), dict))
        check(f"tool {name} answer fits an agent", len(result["content"][0]["text"]) < 40_000, len(result["content"][0]["text"]))
    return result.get("structuredContent") or {}


# Plain routes
check("healthz", http("GET", "/healthz").json() == {"ok": True})
http("GET", "/")
for page in ("/web", "/web/", "/web/index.html"):
    check(f"{page} leads to the page", http("GET", page).url.path == "/")
http("GET", "/web/city.js")
http("GET", "/nothing", status=404)
install = client.get("/install", headers={"x-forwarded-proto": "https", "x-forwarded-host": "dispatch.example.com"}).text
check("install uses the forwarded URL", "brevane-dispatch https://dispatch.example.com/mcp" in install and "testserver" not in install)
check("install is under 80 lines", len(install.splitlines()) < 80)
check("install names every MCP tool it needs", all(t in install for t in TOOLS))
check("install refuses a bad host", client.get("/install", headers={"x-forwarded-host": "a b;rm"}).status_code == 400)
check("CORS", client.get("/healthz", headers={"origin": "https://a.example"}).headers.get("access-control-allow-origin") == "*")

# MCP protocol, both eras
http("GET", "/mcp", status=405)
check("initialize", rpc("initialize", {"protocolVersion": "2025-06-18"})["result"]["protocolVersion"] == "2025-06-18")
check("initialized is accepted", client.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"}).status_code == 202)
check("ping", rpc("ping")["result"] == {})
check("13 tools", len(rpc("tools/list")["result"]["tools"]) == 13)
check("unknown method", rpc("nope")["error"]["code"] == -32601)
check("parse error", client.post("/mcp", content=b"{").json()["error"]["code"] == -32700)
meta = {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}}}
modern = {"mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list"}
check("2026-07-28 tools/list", rpc("tools/list", meta, modern)["result"]["resultType"] == "complete")
check("2026-07-28 header mismatch", rpc("tools/list", meta, status=400)["error"]["code"] == -32020)

# HTTP path: event, visit, approve, sign
state = http("POST", "/api/reset").json()
check("reset empties the jobs", state["jobs"] == [] and state["trucks"])
check("state", http("GET", "/api/state").json()["feed"]["total"] > 0)
requests = tool("list_open_requests", {})["requests"]
customer_id = requests[0]["customerId"]
customer = tool("get_customer", {"customerId": customer_id})
machine = next(m for m in customer["machines"] if m.get("lastSymptom"))
event = {"customerId": customer_id, "machineId": machine["id"], "text": machine["lastSymptom"], "priority": "P1"}

job = http("POST", "/api/events", event, 201).json()
check("event: scheduled by api", (job["status"], job["source"]) == ("scheduled", "api"))
check("event: appointment and plan", job["appointment"]["technicianId"] and job["plan"]["parts"])
path = f"/api/jobs/{job['id']}"
check("get job", http("GET", path).json()["id"] == job["id"])
http("POST", f"{path}/sign", {"signer": "Check"}, 400)
quoted = http("POST", f"{path}/visit").json()
check("visit drafts the quote", quoted["status"] == "quoted" and quoted["quote"])
check("approve", http("POST", f"{path}/approve", {"by": "Check"}).json()["status"] == "approved")
check("sign", http("POST", f"{path}/sign", {"signer": "Check"}).json()["status"] == "signed")
ingested = http("POST", "/api/poll", {"limit": 2}).json()["ingested"]
check("poll ingests from the feed", len(ingested) == 2 and all(j["source"] == "cron" for j in ingested))
check("poll without a body", len(http("POST", "/api/poll").json()["ingested"]) == 1)

# HTTP errors
for body in ({}, [], {"customerId": customer_id}, {**event, "priority": "P9"}, {**event, "date": "2027-01-01"}, {**event, "x": 1}):
    check(f"error body for {str(body)[:40]}", "error" in http("POST", "/api/events", body, 400).json())
http("POST", "/api/events", {**event, "customerId": "CLI-nope"}, 404)
http("GET", "/api/jobs/JOB-9999", status=404)

# The other MCP tools, ending with the same path over MCP
technicians = tool("list_technicians", {"agency": "idf"})["technicians"]
check("agency filter", technicians and all(t["agency"] == "idf" for t in technicians))
check("other day", tool("list_technicians", {"date": "2026-12-03", "agency": "lyon"})["technicians"])
check("search", any(c["id"] == customer_id for c in tool("search_customers", {"query": customer_id})["customers"]))
parts = tool("predict_parts", {"machineId": machine["id"], "symptom": event["text"]})["parts"]
check("three parts", len(parts) == 3)
ranking = {"customerId": customer_id, "machineId": machine["id"], "symptom": event["text"], "priority": "P1", "date": "2026-12-01"}
carriers = tool("list_technicians", {"agency": "idf", "partRefs": [parts[0]["ref"]]})["technicians"]
check("stock filter", all(s["ref"] == parts[0]["ref"] for t in carriers for s in t["stock"]))
van = tool("list_technicians", {"technicianId": technicians[0]["technicianId"]})["technicians"]
check("one full van", len(van) == 1 and len(van[0]["stock"]) > 1)
check("ranking", tool("rank_technicians", {**ranking, "partRefs": [parts[0]["ref"]]})["technicians"])
check("ranking without parts", tool("rank_technicians", ranking)["technicians"])
job = tool("dispatch_request", {"customerId": customer_id, "text": event["text"]})
check("dispatch: source manual, machine matched", job["source"] == "manual" and job["request"]["machineId"])
orders = tool("order_parts", {"jobId": job["id"], "refs": [parts[1]["ref"]]})["orders"]
check("order is marked simulated", orders and all(o["simulated"] is True for o in orders))
check("get_job", tool("get_job", {"jobId": job["id"]})["id"] == job["id"])
check("list_jobs", job["id"] in [j["id"] for j in tool("list_jobs", {})["jobs"]])
check("complete_visit", tool("complete_visit", {"jobId": job["id"], "usedPartRefs": [parts[0]["ref"]]})["status"] == "quoted")
check("approve_quote", tool("approve_quote", {"jobId": job["id"], "by": "Check"})["status"] == "approved")
check("sign_quote", tool("sign_quote", {"jobId": job["id"], "signer": "Check"})["status"] == "signed")
tool("get_customer", {"customerId": "CLI-nope"}, error=True)
tool("order_parts", {"jobId": job["id"], "refs": ["NOT-A-REF"]}, error=True)
tool("dispatch_request", {"text": "x"}, error=True)

check("every tool called", called == set(TOOLS), set(TOOLS) - called)
http("POST", "/api/reset")
print(f"{passed} passed, {len(failed)} failed")
sys.exit(bool(failed))
