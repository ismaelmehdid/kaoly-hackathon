# One visit: everything done, everything billed

Kaoly Hackathon 2026, Brévane Froid & Cuisine.

| | |
|---|---|
| **Builders (2)** | Andrii Syvash · Ismael Mehdid |
| **Live app** | **https://kaoly-hackathon-ruddy.vercel.app** (no login) |
| **Demo link** | **https://kaoly-hackathon-ruddy.vercel.app** — the home page is the interactive demo: pick a problem and a solution, then follow one real job before and after |
| **Contract pitch** | https://kaoly-hackathon-ruddy.vercel.app/pitch/ |
| **AI orchestration chart** | [Below](#how-we-built-it-with-ai-agents), and as an image: [docs/orchestration-chart.png](docs/orchestration-chart.png) |
| **Product plan and evidence** | [Ideas/one-visit-all-done.md](Ideas/one-visit-all-done.md) |

## Test it in 60 seconds

1. Open the [live app](https://kaoly-hackathon-ruddy.vercel.app), pick **Unbilled part** and **Bill every part**, press **Start**. The job is a real Lyon visit.
2. Open [Telegram bot](https://kaoly-hackathon-ruddy.vercel.app/bot/), press **Ask** on *Grand Hôtel des Voyageurs Sud 49* (01/12, 13:30), then **Autre pièce**, and type `pompe vidange frigonord 128`. Claude picks one catalogue part; the bot prepares the invoice line. The same handler answers [@kaoly_hack_bot](https://t.me/kaoly_hack_bot) on Telegram.
3. Open [Billing check](https://kaoly-hackathon-ruddy.vercel.app/billing/), approve a case and export the invoice lines.

## What it does

Before a repair visit, the tool predicts the part to take and adds any maintenance due at the same customer. After it, it asks the technician on Telegram what was fitted and prepares the invoice line.

| Page | Problem | What you can do |
|---|---|---|
| [One job](https://kaoly-hackathon-ruddy.vercel.app/) | One real job per problem | Pick a problem and a solution, follow the truck before and after |
| [Two years](https://kaoly-hackathon-ruddy.vercel.app/sim/) | All four, over December 2024 to November 2026 | Tick solutions and watch trips, hours and euros change |
| [Parts](https://kaoly-hackathon-ruddy.vercel.app/parts/) | The part is not in the van | Get the three most likely parts, check van and warehouse stock, build a pick list |
| [Combine visits](https://kaoly-hackathon-ruddy.vercel.app/combine/) | Nearby visits are not combined | Create a job and add planned work due at that customer within 30 days |
| [Billing check](https://kaoly-hackathon-ruddy.vercel.app/billing/) | The part is fitted but not billed | Review 429 unbilled parts, approve and export invoice lines |
| [Telegram bot](https://kaoly-hackathon-ruddy.vercel.app/bot/) | The fitted part never reaches the office | Try the technician's chat on real Lyon jobs of 1–5 December |
| [Winter plan](https://kaoly-hackathon-ruddy.vercel.app/winter/) | Planned work fills the summer peak | Assign owed work to October–April and export the plan |
| [Contract](https://kaoly-hackathon-ruddy.vercel.app/pitch/) | What Brévane signs | See what each team gets on Monday, our cost, the price and the break-even |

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
```

- **One contract, many builders.** The orchestrator wrote `CONTEXT.md` first: who owns which files, the JSON format every problem session must publish for the simulation, and which claims are allowed. Nine sessions then worked in parallel without touching each other's files.
- **Model per task.** Sonnet for the pages built on an existing audit; Opus for the analyses that had to be rebuilt from definitions; the largest model only for orchestration.
- **No tuning to fit.** Each session had to recompute the plan's figures from raw data and report its own numbers when they differed. Three did (64% instead of 69%, 527 instead of 530, 542 visits instead of 541); the app shows the measured ones.
- **The LLM never invents a part.** The bot may ask Claude to choose among catalogue candidates; any reference outside `data/stock/catalogue_pieces.csv` is rejected.

## Run it

```bash
python3 scripts/audit_unbilled_parts.py
python3 pipeline/billing.py
python3 pipeline/combine.py
python3 pipeline/parts.py
python3 pipeline/winter.py
python3 pipeline/sim_base.py
python3 -m http.server 8000 -d public
```

The Telegram bot needs `TELEGRAM_BOT_TOKEN` and `ANTHROPIC_API_KEY` in the hosting environment. Both are set on the live app. Without the key, the bot shows the keyword shortlist instead of Claude's pick.

Built with [three.js](https://threejs.org) (MIT, vendored in `public/sim/vendor/`), the Telegram Bot API and the Claude API.

Hackathon rules and the data guide are in [docs/](docs/).
