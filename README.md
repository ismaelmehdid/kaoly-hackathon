# One visit: everything done, everything billed

Kaoly Hackathon 2026, Brévane Froid & Cuisine.

| | |
|---|---|
| **Builders (2)** | Andrii Syvash · Ismael Mehdid |
| **Live app** | **https://kaoly-hackathon-ruddy.vercel.app** (no login) |
| **Demo link** | **https://kaoly-hackathon-ruddy.vercel.app** — the home page is the product: pick an open request and get the technician, the parts and the quote |
| **MCP server** | `https://kaoly-hackathon-ruddy.vercel.app/api/mcp` (streamable HTTP, no auth) |
| **Contract pitch** | https://kaoly-hackathon-ruddy.vercel.app/pitch/ |
| **AI orchestration chart** | [Below](#how-we-built-it-with-ai-agents), and as an image: [docs/orchestration-chart.png](docs/orchestration-chart.png) |
| **Product plan and evidence** | [Ideas/one-visit-all-done.md](Ideas/one-visit-all-done.md) |

## Test it in 60 seconds

1. Open the [live app](https://kaoly-hackathon-ruddy.vercel.app). Under **Open requests**, pick *Grand Hôtel Lumière Gare 21* (a real breakdown on the 1 December schedule), then press **Use last recorded symptom**.
2. **Technician**: the list is ranked, with the reason for each score. Pick another one and watch the parts and quote follow.
3. **Parts**: three suggested parts, each marked *in the van*, *from the warehouse* or *order from the supplier*. Tick or untick them.
4. **Quote**: the French quote is ready, priced from the 2026 rate card and the machine's contract. Print it or save the job.
5. Same path from an AI client: `claude mcp add --transport http brevane https://kaoly-hackathon-ruddy.vercel.app/api/mcp`, then ask it to plan a job for a customer.

## What it does

One path, on the real dataset: **request → technician → parts → quote.**

| Step | Today at Brévane | In the tool |
|---|---|---|
| Request | The call taker spends 1–2 minutes finding out whether the customer has a contract | Customer and machine show the contract plan at once |
| Technician | "By eye: who is closest, who knows the brand. There is no written rule." | Ranked among those on the roster that day: parts already in the van, visits on this machine type, distance, load. Every score shows its reasons |
| Parts | The van kit dates from 2019; the part is known only on site, and 1 breakdown in 4 ends with "part to be ordered" | Three most likely parts from the machine and the customer's words, each with its source: van, warehouse or supplier order |
| Quote | Typed by hand from a note or a scrap of paper | Travel, labour and parts from the 2026 rate card, with the contract applied line by line |

The same functions are exposed three ways: the web app, an HTTP API (`/api/customers`, `/api/requests`, `/api/plan`) and an MCP server with seven tools (`search_customers`, `get_customer`, `list_open_requests`, `suggest_parts`, `rank_technicians`, `build_quote`, `plan_job`).

Limits: there is no database, so saved jobs stay in the browser. Part suggestions were measured on Paris jobs only (right part in the top three for 64% of unseen missing-part jobs). Lyon history has no machine id, so Lyon experience counts all breakdown visits. Our best-ranked technician matches Brévane's own choice on 3 of the 34 open requests: the tool applies a written rule, it does not reproduce the dispatcher.

After the visit, the [Telegram bot](https://kaoly-hackathon-ruddy.vercel.app/bot/) ([@kaoly_hack_bot](https://t.me/kaoly_hack_bot)) asks the Lyon technician which part was fitted and prepares the invoice line.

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
```

- **One contract, many builders.** The orchestrator wrote `CONTEXT.md` first: who owns which files, the JSON format every problem session must publish for the simulation, and which claims are allowed. Nine sessions then worked in parallel without touching each other's files.
- **We threw away the demo and kept the engine.** At 14:00 we judged that a simulation is not a product. The orchestrator wrote one type contract (`lib/core/types.ts`), and three sessions built the core, the API with the MCP server, and the screen in parallel against it. The classifier and the bot from the morning were reused as they were.
- **Model per task.** Sonnet for the pages built on an existing audit; Opus for the analyses that had to be rebuilt from definitions; the largest model only for orchestration.
- **No tuning to fit.** Each session had to recompute the plan's figures from raw data and report its own numbers when they differed. Three did (64% instead of 69%, 527 instead of 530, 542 visits instead of 541); the app shows the measured ones.
- **The LLM never invents a part.** The bot may ask Claude to choose among catalogue candidates; any reference outside `data/stock/catalogue_pieces.csv` is rejected.

## Run it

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
