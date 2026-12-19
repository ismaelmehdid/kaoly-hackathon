# Build context v3: MCP dispatch tool (pivot of 14:55, 19 Dec 2026)

Read this file, then your brief. Do not re-read the whole repo. The orchestrator is the **boss** session (`local_b28c5d29-d5d2-41f4-82be-a0b77e8f2c4a`); each task has its own session.

**Deadlines (the user gave one hour in total):** stubs or a first version pushed to `origin/main` within 10 minutes of starting; your part finished and pushed by **15:45**. Integration and deploy 15:45 to 16:05. Cut scope before you miss the time, and say what you cut.

## Product

An MCP server that a company's existing agent plugs into. A customer reports a problem; the agent receives it and dispatches the right technician with the right parts.

Workflow for every incoming event:
1. Look up available technicians and the stock in each van.
2. Analyse the customer's words and predict the parts needed.
3. Select the best technician.
4. Order the missing parts if no van or warehouse has them (supplier order is **simulated** and labelled so).
5. Estimate the job and schedule the appointment.
6. After the visit: draft the quote with the parts used. A human approves, the customer signs.

Three triggers: a prompt in the agent (MCP tool call), an HTTP event (`POST /api/events`), a cron poll of a request feed (`POST /api/poll`).

A simulation page shows it live: trucks on a map, each van's inventory, requests arriving, the decision, the order, the appointment, the quote.

## Stack (decided)

- One Python 3.12 ASGI app in `dispatch/` (FastAPI). It serves the MCP endpoint, the HTTP API and the static simulation page.
- The page is React + shadcn/ui, source in `dispatch-ui/` (since 16:00). After a change: `cd dispatch-ui && npm install && npm run build`, then commit `dispatch/web/index.html` and `dispatch/web/assets/`. Never edit the built files by hand. The container has no Node; it serves the committed build.
- By the user's choice the page shows no model line, no MCP call log and no caption under the city. Do not add them back. Deployed on Modal by `modal_app.py`. It must also run with plain `uvicorn dispatch.app:app` (no Modal import inside `dispatch/`), so it can be hosted elsewhere if Modal is not ready.
- Data: the bundle already built in `lib/core/data/*.json` by `pipeline/core.py`. Real Brévane data. Do not invent rows.
- State (jobs, orders, appointments, van stock after reservations) lives in memory in one container. A restart resets it. Say so where it shows.
- Prediction: an open-source model fine-tuned on the Paris history, served on CPU in the same container, with the existing naive Bayes as fallback.
- The old Next.js app, `lib/`, `app/`, `public/` stay as they are. Do not edit them. The Vercel site stays live.
- Local Python is 3.15; use `uv venv --python 3.12 .venv && uv pip install -r dispatch/requirements.txt`.

## File ownership

| Session | Owns |
|---|---|
| `core` | `dispatch/core.py`, `dispatch/nb.py`, `dispatch/state.py`, `dispatch/data/**`, `dispatch/test_core.py` |
| `api` | `dispatch/app.py`, `dispatch/mcp.py`, `dispatch/onboarding.py`, `dispatch/requirements.txt`, `modal_app.py`, `scripts/dispatch_check.py` |
| `design` | `dispatch-ui/**` (React + shadcn/ui source of the page) and its build output `dispatch/web/index.html`, `dispatch/web/assets/**` |
| `city` | `dispatch/web/city.js`, `dispatch/web/vendor/**` |
| `model` | `dispatch/predictor/**`, `dispatch/requirements-model.txt`, `pipeline/train_predictor.py` |
| boss | `CONTEXT.md`, `README.md`, `dispatch/__init__.py` (empty), deployment |

## Contract: Python core (`dispatch/core.py`, `dispatch/state.py`)

All functions return plain JSON-ready dicts and lists. Keys are the camelCase keys of `lib/core/types.ts` (read that file for `CustomerHit`, `Customer`, `Machine`, `OpenRequest`, `JobRequest`, `PartSuggestion`, `TechnicianRank`, `Quote`, `JobPlan`). Unknown ids raise `ValueError` with a clear message.

`dispatch/core.py` (pure, a port of `lib/core/index.ts`):

```python
search_customers(query: str, limit: int = 10) -> list[dict]           # CustomerHit[]
get_customer(customer_id: str, date: str | None = None) -> dict | None # Customer
list_open_requests() -> list[dict]                                     # OpenRequest[]
suggest_parts(machine_id: str, symptom: str, technician_id: str | None = None) -> list[dict]  # PartSuggestion[], top 3
rank_technicians(request: dict, part_refs: list[str]) -> list[dict]    # TechnicianRank[]
build_quote(machine_id: str, date: str, part_refs: list[str]) -> dict  # Quote
plan_job(request: dict, technician_id: str | None = None, part_refs: list[str] | None = None) -> dict  # JobPlan
match_machine(customer_id: str, text: str) -> str                      # machineId the customer's words point to
list_fleet(date: str, agency: str | None = None) -> list[dict]         # Truck[]
```

`dispatch/state.py` (in-memory, one module-level store, thread-safe):

```python
create_job(event: dict) -> dict        # Job. Runs steps 1 to 5: plan, reserve or order parts, schedule
get_job(job_id: str) -> dict
list_jobs() -> list[dict]
order_parts(job_id: str, refs: list[str]) -> list[dict]   # PartOrder[]
complete_visit(job_id: str, used_part_refs: list[str] | None = None) -> dict  # Job, status "quoted", quote drafted
approve_quote(job_id: str, by: str) -> dict                # Job, status "approved"
sign_quote(job_id: str, signer: str) -> dict               # Job, status "signed"
poll_feed(limit: int = 1) -> list[dict]                    # next not-yet-ingested open requests, each turned into a Job
get_state() -> dict                                        # State
reset() -> dict                                            # State, empty
```

New shapes:

```ts
Event { source?: "manual" | "api" | "cron"; customerId: string; machineId?: string; text: string;  // customer's words, French
        priority?: "P1" | "P2" | "P3"; date?: string }   // date defaults to 2026-12-01; machineId defaults to match_machine()
Truck { technicianId: string; name: string; agency: "idf" | "lyon"; level: string; working: boolean;
        position: { lat: number; lon: number; postcode: string };   // first job that day, else the depot
        jobsThatDay: number; stock: { ref: string; name: string; quantity: number; kitTarget: number }[] }
PartOrder { id: string; jobId: string; ref: string; name: string; quantity: number;
            supplier: string; simulated: true; expectedDate: string }
Appointment { technicianId: string; technicianName: string; date: string; slot: string;  // "10:00-12:00"
              estimatedMinutes: number; waitsForOrder: boolean }
Job { id: string;  // JOB-0001
      createdAt: string; source: "manual" | "api" | "cron"; text: string; request: JobRequest; plan: JobPlan;
      orders: PartOrder[]; appointment: Appointment;
      status: "scheduled" | "quoted" | "approved" | "signed"; quote: Quote | null;
      approvedBy: string | null; signedBy: string | null;
      position: { lat: number; lon: number };   // centre of the customer's postcode
      timeline: { at: string; step: string; detail: string }[] }  // step: received | parts | technician | order | appointment | visit | quote | approved | signed
State { date: string; trucks: Truck[]; jobs: Job[]; orders: PartOrder[];
        feed: { total: number; ingested: number };
        model: { name: string; baseModel: string | null; measured: object } }  // from dispatch/predictor or the naive Bayes
```

Feed for `poll_feed`: the 34 real breakdowns of `requests.json`, in order, with the machine's `lastSymptom` as the customer's words (skip a request whose machine has none).

## Contract: predictor (`dispatch/predictor/__init__.py`)

```python
READY: bool                         # False if the artefact or its libraries are missing
INFO: dict                          # { "name", "baseModel", "measured": contents of metrics.json }
predict(machine: dict, symptom: str, k: int = 3) -> list[tuple[str, float]]   # (catalogue ref, probability), best first
```

`machine` has `type`, `brand`, `model`. `core.suggest_parts` uses it when `READY`, else `dispatch/nb.py` (port of `lib/core/model.ts` over `model.json`).

Accuracy rule: the target is 95%. Show only figures measured on jobs the model never saw (Paris jobs called on or after 2026-06-01), and name what was measured (top 1, top 3, exact reference or part family). Today's naive Bayes: top 3 = 70.0%, top 1 = 41.5%. If 95% is not reached, report the real number.

## Contract: HTTP and MCP (`dispatch/app.py`, `dispatch/mcp.py`)

| Route | Body | Returns |
|---|---|---|
| `POST /mcp` | MCP over streamable HTTP, stateless JSON-RPC | tool results |
| `POST /api/events` | `Event` | `Job`, 201 |
| `POST /api/poll` | `{ "limit"?: number }` | `{ "ingested": Job[] }` |
| `GET /api/state` | | `State` |
| `GET /api/jobs/{id}` | | `Job` |
| `POST /api/jobs/{id}/visit` | `{ "usedPartRefs"?: string[] }` | `Job` |
| `POST /api/jobs/{id}/approve` | `{ "by": string }` | `Job` |
| `POST /api/jobs/{id}/sign` | `{ "signer": string }` | `Job` |
| `POST /api/reset` | | `State` |
| `GET /install` | | plain text: the onboarding prompt, with this server's own URL |
| `GET /healthz` | | `{ "ok": true }` |
| `GET /` and `/web/*` | | the simulation page from `dispatch/web/` |

Errors: JSON `{ "error": "message" }`, status 400 or 404. CORS open (`*`). No URL is hardcoded: derive the base URL from the request.

MCP tools: `list_technicians` (fleet and van stock), `search_customers`, `get_customer`, `list_open_requests`, `predict_parts`, `rank_technicians`, `dispatch_request` (an `Event` in, a `Job` out), `order_parts`, `get_job`, `list_jobs`, `complete_visit`, `approve_quote`, `sign_quote`.

Onboarding (`GET /install`): one text the user pastes into their agent. It tells the agent to add this MCP server, to save a skill that describes the dispatch workflow, and to create a scheduled task that calls `POST /api/poll`.

Cron on Modal: a scheduled function in `modal_app.py` that sends `POST /api/poll` to the web app. Web function: one container (`max_containers=1`), so the in-memory state is shared.

## Contract: 3D city view (`dispatch/web/city.js`, added 15:25)

The user asked for the small 3D city from the morning (`public/sim/game/world.js`), a bit bigger, with more trucks driving around; hovering a truck shows its inventory; a dispatched truck is seen driving to the store that asked for help.

ES module, three.js from `dispatch/web/vendor/` through an import map entry `"three"` that the page declares:

```js
export function createCity(container, { onSelect, onHover }) // container: a sized div; onSelect(technicianId) on a truck click;
// onHover(technicianId | null, { x, y }) when the pointer enters or leaves a van (the page draws the van card)
// returns:
{ setTrucks(trucks),   // Truck[] of the agency on screen; only `working` ones drive. One van per technician, keyed by technicianId
  setJobs(jobs),       // Job[] of that agency. status scheduled: the van of job.appointment.technicianId drives to the customer's store
                       // and parks there; quoted/approved: stays parked; signed: leaves and drives around again
  select(technicianId), // highlight one van, or null
  resize(), dispose() }
```

The city draws no hover card (changed 16:00: the page draws it); it draws the label on the store of each job (customer name), van name tags and part badges, and exposes `partImage(ref)` (data URL of a part kind's 3D model, or `null`). Streets, buildings and van movement are a stylised picture, not geography: the page says so in one short line. Technicians, stock and jobs are the real ones from `State`.

## Business rules (all from the data room)

Rate card 2026 (`grille_tarifaire_2026.md`), excl. VAT:

| | Paris/IDF | Lyon |
|---|---|---|
| Travel, flat fee | €79 | €69 |
| Labour per hour | €92 | €86 |

Labour is billed per half-hour started, one-hour minimum. Saturday: +50% on billed labour. Parts at catalogue selling price. VAT 20%.

Contract (`conditions_contrats_2026.md`), breakdown repair:

| | No contract | Essentiel | Confort | Premium |
|---|---|---|---|---|
| Travel | billed | included | included | included |
| Labour | billed | billed | included | included |
| Parts | billed | billed | billed | included |

A contract covers only the machines linked to it, and only if its `statut` is `actif` and the job date is within `date_debut`..`date_fin`.

Technician ranking. Candidates: technicians of the customer's agency whose roster status is `travail` on the job date. Score 0–100, each component rank-normalised among candidates and reported in `reasons`:
- 30: share of the kept parts already in their van;
- 30: completed visits on this machine type (Lyon: completed breakdown visits);
- 25: distance in km from the nearest of their jobs that day, or from the depot (postcode centroids);
- 15: fewer jobs already scheduled that day.

Parts: top 3 from the predictor. Source per part: `van` if the chosen technician carries it, else `warehouse` if the agency warehouse has it, else `order`.

## Data facts already established

- History window 2024-12-01 to 2026-11-30. Roster and live schedule cover 2026-12-01 to 2026-12-05.
- Loading helpers: `examples/load_data.py`. Column map: `data/SCHEMA.json`.
- Lyon CSVs: `;`, `utf-8-sig`, French decimals, mixed `dd/mm/yy` and `dd/mm/yyyy`. Lyon history: `Tech` is 3-letter initials (`LMA` and `DDE` are each shared by two technicians: do not attribute those), no machine id.
- `interventions_idf.csv` has 326 exact repeated rows: deduplicate by `intervention_id`. Paris history has `equipement_id`, `duree_sur_site_min`, `symptome_client`.
- Bundle `lib/core/data/`: `catalogue.json` (571 refs), `contracts.json`, `customers.json`, `facts.json` (`depots`, `centroids`, `minutes`, `fluidKg`), `fleet.json` (machines), `model.json` (naive Bayes counts), `requests.json` (34 open requests), `technicians.json` (62, with `roster`, `jobs`, `byType`, `byBrand`, `lyonVisits`, `van`).
- Classifier training code: `pipeline/parts.py`, `pipeline/parts_model.py`. Features: machine type, brand, symptom words.
- Depots: Gennevilliers 92230, Vénissieux 69200.

## Hard rules

1. Real data only. No invented values, no placeholder rows, no fake delays, no dead buttons. The supplier order is the one simulated piece: label it "simulated" wherever it shows.
2. A part reference must exist in the catalogue.
3. No localhost URLs in shipped code.
4. Own your files only.
5. No secrets in the repo.

## Git

You work in your own worktree. Commit and push straight to `main`, no branches, no pull requests:

```bash
git add <your paths only>
git commit -m "<what changed>"
git pull --rebase origin main
git push origin HEAD:main
```

If the push is rejected, repeat the last two commands. Never force-push. Push early: other sessions need your files.

## Done means

Your part works, has one small self-check that runs from the repo root, and is pushed to `origin/main`. Your final report: what works, what you did not verify, what you cut, anything the orchestrator must do. If blocked, send the boss session one short question with `SendMessage` (`to`: `local_b28c5d29-d5d2-41f4-82be-a0b77e8f2c4a`).
