# Brévane dispatch: an MCP server that sends the right technician with the right parts

Kaoly Hackathon 2026, Brévane Froid & Cuisine.

| | |
|---|---|
| **Builders (2)** | Andrii Syvash · Ismael Mehdid |
| **Live app** | **https://andrsyv--brevane-dispatch-web.us-east.modal.run** (no login): the live dispatch page with a 3D city, vans, van stock and jobs |
| **Demo link** | **https://andrsyv--brevane-dispatch-web.us-east.modal.run** — press **Next request** and follow one case from the customer's words to the invoice |
| **MCP server** | `https://andrsyv--brevane-dispatch-web.us-east.modal.run/mcp` (streamable HTTP, no auth, 14 tools) |
| **Connect your agent** | https://andrsyv--brevane-dispatch-web.us-east.modal.run/install — one text to paste into Claude: it adds the MCP server, a skill and a scheduled poll |
| **Earlier web app** | https://kaoly-hackathon-ruddy.vercel.app (dispatcher screen and the morning's evidence pages, still live) |
| **AI orchestration chart** | [Below](#how-we-built-it-with-ai-agents), as an image: [docs/orchestration-chart.png](docs/orchestration-chart.png), and as a four-page PDF with the session timeline and the product architecture: [docs/architecture-flow.pdf](docs/architecture-flow.pdf) |
| **Project overview** | Three pages, the key figures and the two problems we solve: [docs/project-overview.pdf](docs/project-overview.pdf) |
| **Product plan and evidence** | [Ideas/one-visit-all-done.md](Ideas/one-visit-all-done.md) |

## Test it in 60 seconds

1. Open the [live app](https://andrsyv--brevane-dispatch-web.us-east.modal.run) and press **Next request**. A real breakdown from Brévane's 1–5 December schedule opens as a live report. **Overview** shows the technician's van driving to the customer in 3D, the list of what is done and what is waiting, and the quote as soon as it exists. The other tabs hold the records behind each decision: the customer's file, the machine's plate and past visits, past repairs with the same fault and the part that fixed them, every technician's score by criterion, the stock, and the technician's day.
2. **Diagnosis** shows the three most likely parts with a 3D model of each. **Technician** shows everyone at work that day compared by the same written rule. **Visit** shows the technician's day and where the part comes from: the van, the agency warehouse or a supplier order.
3. When the van arrives, the technician is asked on Telegram which part was fitted. To play the technician, open [@kaoly_hack_bot](https://t.me/kaoly_hack_bot) and press Start, then tap the part.
4. The quote is written from that answer, sent to the technician's phone as a PDF, and appears in the report. It is in French, priced from the 2026 rate card and the machine's contract. In the **Quote** tab, type a name to approve it, a name to sign it, then print the invoice. The quote cannot be created from the page.
5. From your own agent: use **Connect** at the bottom left of the page (Claude, ChatGPT, Gemini, Mistral, Perplexity), or open [https://andrsyv--brevane-dispatch-web.us-east.modal.run/install](https://andrsyv--brevane-dispatch-web.us-east.modal.run/install) and paste the text into Claude, or run `claude mcp add --transport http brevane-dispatch https://andrsyv--brevane-dispatch-web.us-east.modal.run/mcp`. Then say: *"The extraction hood at Grand Hôtel Lumière Gare 21 no longer heats. Send someone."* The job appears on the live page.
6. From any system, as an HTTP event:

```bash
curl -X POST https://andrsyv--brevane-dispatch-web.us-east.modal.run/api/events -H 'content-type: application/json' -d '{"customerId":"CLI-15949","text":"la hotte ne chauffe plus","priority":"P1"}'
```

## What the dispatch server does

A company keeps its own agent. This server gives that agent Brévane's dispatch as tools. For every request it runs the same seven steps on the real dataset:

| Step | What happens | MCP tool |
|---|---|---|
| 1. Fleet | Technicians on the roster that day, with the stock of each van | `list_technicians` |
| 2. Parts | The customer's words and the machine give the three most likely parts | `predict_parts` |
| 3. Technician | Ranked on parts already in the van, visits on this machine type, distance and load. Each score shows its reasons | `rank_technicians` |
| 4. Missing parts | Taken from the van, else from the agency warehouse, else ordered from the supplier | `order_parts` |
| 5. Appointment | First free slot of the chosen technician; later if a part is on order | `dispatch_request` does steps 1 to 5 in one call |
| 6. Part used | When the job is finished the technician gets a Telegram message with one button per likely part. His tap puts the part on the quote, and the bot sends the quote back in the chat as a PDF | `ask_technician` |
| 7. Quote | Drafted from the parts used; a human approves, the customer signs | `complete_visit`, `approve_quote`, `sign_quote` |

Other tools: `search_customers`, `get_customer`, `list_open_requests`, `get_job`, `list_jobs`.

Three ways in, one workflow: a prompt in the agent (MCP), an HTTP event (`POST /api/events`), and a poll of a request feed every 5 minutes (`POST /api/poll`, run by a scheduled function on Modal). The page's "Next request" button uses `POST /api/poll/live`, which sends each step (part, technician, stock, appointment) as soon as it is computed. The records shown in the report come from `GET /api/jobs/{id}/evidence`, read from `dispatch/data/history.sqlite`, which `python3 -m dispatch.data.build_history` builds from `data/`. The feed is the real breakdowns on the 1–5 December schedule, in order.

One Python container on Modal serves the MCP endpoint, the HTTP API and the simulation page. Code: [dispatch/](dispatch/), deployment: [modal_app.py](modal_app.py).

What is real and what is not:
- Customers, machines, contracts, technicians, roster, van and warehouse stock, catalogue prices and the rate card are Brévane's data.
- The supplier order is simulated: there is no supplier system in the dataset. It is labelled "simulated" wherever it shows, with an assumed delivery two days later.
- The invoice is drawn by the page from the signed quote and numbered with the job id. Brévane's SIRET, VAT number and payment term are not in the dataset, and the invoice says so.
- Jobs, reservations and appointments live in the memory of one container. A restart resets them.
- Telegram: the bot is [@kaoly_hack_bot](https://t.me/kaoly_hack_bot). A technician's phone is whoever pressed Start in the bot since the last restart; there is no login. This step exists because of the morning's finding: €89,157 of parts fitted in Lyon never reached an invoice, since the part was written on paper and not in the quote.
- Part prediction: `intfloat/multilingual-e5-small`, an open-source model, fine-tuned with a LoRA adapter on Brévane's job history; it runs on CPU in the same container. Measured on 2,119 Paris jobs it never saw: the exact catalogue reference is in the top three for 75.8% (naive Bayes: 70.0%), first for 44.5% (41.8%), in the top five for 83.5%, in the top fifteen for 95.3%; the right kind of part is among the three shown for 94.3%. What it misses is the size of the part: no table in the data room fixes it before the visit, and the same machine's earlier parts match no better than chance. If the model cannot load, the naive Bayes answers; `GET /api/state` names the model in use and its measured figures.

## Earlier today: the dispatcher web app

The same ranking, parts and quote rules first shipped as a one-screen web app on Vercel, with its own MCP endpoint at `https://kaoly-hackathon-ruddy.vercel.app/api/mcp`. It is still live: open the [web app](https://kaoly-hackathon-ruddy.vercel.app), pick *Grand Hôtel Lumière Gare 21* under **Open requests**, press **Use last recorded symptom**, change the technician or untick a part and watch the French quote follow.

### What the web app does

One path, on the real dataset: **request → technician → parts → quote.**

| Step | Today at Brévane | In the tool |
|---|---|---|
| Request | The call taker spends 1–2 minutes finding out whether the customer has a contract | Customer and machine show the contract plan at once |
| Technician | "By eye: who is closest, who knows the brand. There is no written rule." | Ranked among those on the roster that day: parts already in the van, visits on this machine type, distance, load. Every score shows its reasons |
| Parts | The van kit dates from 2019; the part is known only on site, and 1 breakdown in 4 ends with "part to be ordered" | Three most likely parts from the machine and the customer's words, each with its source: van, warehouse or supplier order |
| Quote | Typed by hand from a note or a scrap of paper | Travel, labour and parts from the 2026 rate card, with the contract applied line by line |

The same functions are exposed three ways: the web app, an HTTP API (`/api/customers`, `/api/requests`, `/api/plan`) and an MCP server with seven tools (`search_customers`, `get_customer`, `list_open_requests`, `suggest_parts`, `rank_technicians`, `build_quote`, `plan_job`).

Limits: there is no database, so saved jobs stay in the browser. Part suggestions were measured on Paris jobs only (right part in the top three for 64% of unseen missing-part jobs). Lyon history has no machine id, so Lyon experience counts all breakdown visits. Our best-ranked technician matches Brévane's own choice on 3 of the 34 open requests: the tool applies a written rule, it does not reproduce the dispatcher.

The Telegram bot ([@kaoly_hack_bot](https://t.me/kaoly_hack_bot)) first ran from this web app. It now runs from the dispatch server above: there it asks the technician which part was fitted and sends the quote back as a PDF.

### Evidence pages from the first half of the day

| Page | What it shows |
|---|---|
| [Billing check](https://kaoly-hackathon-ruddy.vercel.app/billing/) | 429 Lyon invoices where a fitted part was never billed |
| [Parts](https://kaoly-hackathon-ruddy.vercel.app/parts/) | The classifier and its measured accuracy |
| [Combine visits](https://kaoly-hackathon-ruddy.vercel.app/combine/) | Planned visits within 30 days of another visit to the same customer |
| [Winter plan](https://kaoly-hackathon-ruddy.vercel.app/winter/) | Planned work done in the summer peak |
| [Two-year replay](https://kaoly-hackathon-ruddy.vercel.app/sim/) and [one job](https://kaoly-hackathon-ruddy.vercel.app/sim/game.html) | The same history as a 3D before and after |
| [Contract](https://kaoly-hackathon-ruddy.vercel.app/pitch/) | What Brévane signs |

## What the data shows

Every figure is rebuilt from `data/` by a script in `pipeline/`. Each one carries a label on screen.

| Figure | Label |
|---|---|
| €89,157 of parts fitted in Lyon on 429 invoices that only charged labour and travel | Proven |
| 2,096 planned Paris visits within 30 days of another visit to the same customer | Proven |
| 527 of them fit the earlier technician's day (413 h of recorded driving) | Simulated |
| 1,312 h of planned work done in Paris in July and August 2026 | Proven |
| Right part in the top three for 64% of unseen missing-part jobs | Measured |
| 1,916 of 3,627 Paris return visits had the right part in the top three | Simulated |

We do not claim that customers would have paid the €89,157, nor any hours or euros saved by combining visits, loading parts or moving work to winter. The dataset is synthetic.

## How we built it with AI agents

```mermaid
flowchart TD
    subgraph P1["1 · Evidence (humans + Claude)"]
        RAW["Raw Brévane exports<br/>Paris and Lyon"]
        AUDIT["Audit script<br/>scripts/audit_unbilled_parts.py"]
        SPEC["Product plan<br/>Ideas/one-visit-all-done.md"]
        RAW --> AUDIT --> SPEC
    end

    subgraph P2["2 · Contract (orchestrator, Claude Fable 5.2)"]
        CTX["CONTEXT.md<br/>stack, file ownership, overlay format, claim rules"]
        SPEC --> CTX
    end

    subgraph P3["3 · Parallel build, one session per problem, each in its own worktree"]
        S1["Parts prediction<br/>Opus 5.5"]
        S2["Billing check<br/>Sonnet 5.5"]
        S3["Combine visits<br/>Opus 5.5"]
        S4["Winter plan<br/>Opus 5.5"]
        S5["Telegram bot<br/>Sonnet 5.5"]
        CTX --> S1 & S2 & S3 & S4 & S5
    end

    subgraph P4["4 · Simulation team"]
        LEAD["Simulation lead<br/>Opus 5.5"]
        D["Base data and geography"]
        SC["3D scene"]
        EN["Engine, tick boxes, metrics"]
        CTX --> LEAD
        LEAD --> D & SC & EN
    end

    OV["One overlay file per problem<br/>public/data/sim/*.json"]
    S1 & S2 & S3 & S4 --> OV --> EN

    subgraph P5["5 · Verify and ship (orchestrator)"]
        CHECK["Totals recomputed, pages opened in a browser,<br/>live URLs and bot endpoint called"]
        LIVE["Vercel"]
        CHECK --> LIVE
    end
    S5 --> CHECK
    D & SC & EN --> CHECK

    subgraph P6["6 · Pivot at 14:00: one product, three sessions on one type contract"]
        TYPES["lib/core/types.ts<br/>written by the orchestrator"]
        CORE["Core: data bundle, ranking, parts, quote<br/>Opus 5.5"]
        API["HTTP API and MCP server<br/>Sonnet 5.5"]
        UI["Dispatcher screen, Next.js + shadcn/ui<br/>Opus 5.5"]
        TYPES --> CORE & API & UI
        CORE --> API --> UI
    end
    LIVE --> TYPES
    S1 -. classifier reused .-> CORE
    S5 -. bot reused .-> API
    UI --> SHIP["Build, 29 self-checks, live API and MCP called,<br/>screen walked through in a browser"]

    subgraph P7["7 · Pivot at 14:55: MCP dispatch tool, one session per task, one hour"]
        BOSS["Boss session, Claude Fable 5.2<br/>CONTEXT.md v3: Python contracts, routes, MCP tools"]
        DC["Core: Python port, job state<br/>Opus 5.5"]
        DS["Server: MCP, HTTP API, Modal<br/>Opus 5.5"]
        DU["First simulation page over MCP<br/>Sonnet 5.5"]
        DCI["3D city: vans, stock on hover,<br/>10 part models · Opus 5.5"]
        DDE["Page in React + shadcn/ui,<br/>live report of each request · Opus 5.5"]
        DCO["Plain wording of server text<br/>Opus 5.5"]
        DM["Parts predictor: e5-small + LoRA,<br/>measured on unseen jobs · Opus 5.5"]
        BOSS --> DC & DS & DU & DM
        BOSS --> DCI & DDE & DCO
        DC --> DS --> DU --> DDE
        DCI --> DDE
        DM -. used when it measures better .-> DC
    end
    SHIP --> BOSS
    CORE -. rules ported .-> DC
    DDE --> MODAL["Modal: one container<br/>26 core tests, 156 route and tool checks,<br/>live page walked from request to signed quote"]
```

- **One contract, many builders.** The orchestrator wrote `CONTEXT.md` first: who owns which files, the JSON format every problem session must publish for the simulation, and which claims are allowed. Nine sessions then worked in parallel without touching each other's files.
- **We threw away the demo and kept the engine.** At 14:00 we judged that a simulation is not a product. The orchestrator wrote one type contract (`lib/core/types.ts`), and three sessions built the core, the API with the MCP server, and the screen in parallel against it. The classifier and the bot from the morning were reused as they were.
- **A supervisor that became the orchestrator.** A "boss" session first only watched the others every five minutes and answered their questions from the repo rules. At 14:55 we pivoted to an MCP dispatch tool with one hour left: the boss wrote the contracts, started one session per task (core, server, page, model, then 3D city, redesign and wording), checked every push with the test scripts and a browser, and deployed. A real test of the MCP server from Claude found two bugs (a wrong machine guessed, a visit moved to a Saturday); the core session fixed both within minutes.
- **Model per task.** Sonnet for the pages built on an existing audit; Opus for the analyses that had to be rebuilt from definitions; the largest model only for orchestration.
- **No tuning to fit.** Each session had to recompute the plan's figures from raw data and report its own numbers when they differed. Three did (64% instead of 69%, 527 instead of 530, 542 visits instead of 541); the app shows the measured ones.
- **The LLM never invents a part.** The bot may ask Claude to choose among catalogue candidates; any reference outside `data/stock/catalogue_pieces.csv` is rejected.

## Run it

Dispatch server (Python 3.12):

```bash
uv venv --python 3.12 .venv && uv pip install -r dispatch/requirements.txt httpx
.venv/bin/python -m unittest dispatch.test_core      # core rules and job workflow
.venv/bin/python scripts/dispatch_check.py           # every route and MCP tool
.venv/bin/uvicorn dispatch.app:app                   # the app, with the simulation page at /
modal deploy modal_app.py                            # deploy
```

Earlier web app:

```bash
npm ci
python3 pipeline/core.py          # rebuilds lib/core/data/ from data/
npm test                          # core and client checks
node --experimental-strip-types scripts/mcp-check.mjs   # HTTP routes and MCP tools
npm run dev
```

The Telegram bot needs `TELEGRAM_BOT_TOKEN` and `ANTHROPIC_API_KEY` in the hosting environment. Both are set on the live app. Without the key, the bot shows the keyword shortlist instead of Claude's pick.

Built with Next.js, shadcn/ui, [three.js](https://threejs.org) (MIT, vendored in `public/sim/vendor/`), the Telegram Bot API and the Claude API.

Hackathon rules and the data guide are in [docs/](docs/).
