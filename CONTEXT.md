# Build context v2: one product, one path

Read this file, then your brief. Do not re-read the whole repo. Everything built before 14:00 (static pages under `public/`, the simulation) is no longer the product; leave it alone.

Deadline: live and verified by **15:30 on 19 Dec 2026**. Submission closes 17:30.

## Product

A dispatcher's tool for Brévane (refrigeration and kitchen repair, agencies Paris/IDF and Lyon) that closes one path on the real dataset:

**request → technician → parts (van, warehouse or supplier order) → quote**

Delivered two ways over the same code: a SaaS web app (one screen, no login) and an MCP server.

Today at Brévane (source: `data/context-en/documents/procedure_depannage_2019.md` and interviews 05, 06, 08, 13): the call taker spends 1–2 minutes finding out whether the customer has a contract; the dispatcher assigns "by eye: who is closest, who knows the brand, there is no written rule"; the technician leaves with a van kit defined in 2019 and learns which part is needed only on site, so 1 breakdown in 4 ends with "part to be ordered" and a return visit; quotes are typed by hand from scraps of paper.

## Stack (decided)

- Next.js (App Router, TypeScript) at the repo root, Tailwind, shadcn/ui components. Deployed on Vercel.
- `lib/core/`: pure TypeScript library over JSON bundled in `lib/core/data/`. No database, no network. Contract: `lib/core/types.ts` (read it; do not change it).
- `pipeline/core.py` (Python standard library) builds `lib/core/data/*.json` from raw `data/`. Raw `data/` is not deployed.
- `app/api/**`: HTTP route handlers and the MCP endpoint, thin wrappers over `lib/core`.
- UI text in English, short. The quote document itself is in French (it goes to a French customer).

## File ownership

| Session | Owns |
|---|---|
| `core` | `pipeline/core.py`, `lib/core/index.ts`, `lib/core/*.ts` except `types.ts`, `lib/core/data/**`, `lib/core/*.test.ts` |
| `api` | `app/api/**`, `lib/mcp/**`, `scripts/mcp-check.mjs` |
| `ui` | Next.js scaffold and config (`package.json`, `tsconfig.json`, `next.config.*`, `components.json`, `postcss`/Tailwind config), `app/**` except `app/api/**`, `components/**`, `lib/utils.ts`, `lib/api.ts` |
| orchestrator | `CONTEXT.md`, `lib/core/types.ts`, `vercel.json`, `.vercelignore`, `README.md`, deployment |

## HTTP API (implemented by `api`, consumed by `ui`)

| Route | Returns |
|---|---|
| `GET /api/customers?q=text` | `CustomerHit[]` (max 10) |
| `GET /api/customers/[id]?date=YYYY-MM-DD` | `Customer` or 404 |
| `GET /api/requests` | `OpenRequest[]` |
| `POST /api/plan` with `{ request: JobRequest, technicianId?: string, partRefs?: string[] }` | `JobPlan` |
| `POST /api/mcp` | MCP over streamable HTTP, stateless JSON-RPC |

Errors: JSON `{ "error": "message" }` with status 400 or 404.

MCP tools (same functions): `search_customers`, `get_customer`, `list_open_requests`, `suggest_parts`, `rank_technicians`, `build_quote`, `plan_job`.

## Business rules (all from the data room)

Rate card 2026 (`grille_tarifaire_2026.md`), excl. VAT:

| | Paris/IDF | Lyon |
|---|---|---|
| Travel, flat fee | €79 | €69 |
| Labour per hour | €92 | €86 |

Labour is billed per half-hour started, one-hour minimum. Parts at catalogue selling price. VAT 20%.

Contract (`conditions_contrats_2026.md`), breakdown repair:

| | No contract | Essentiel | Confort | Premium |
|---|---|---|---|---|
| Travel | billed | included | included | included |
| Labour | billed | billed | included | included |
| Parts | billed | billed | billed | included |

A contract covers only the machines linked to it (`contrat_id` in `parc_equipements.csv`), and only if its `statut` is `actif` and the job date is within `date_debut`..`date_fin`.

Technician ranking. Candidates: technicians of the customer's agency whose roster status is `travail` on the job date. Score 0–100, each component rank-normalised among candidates and reported in `reasons`:
- 30: share of the kept parts already in their van;
- 30: completed visits on this machine type (Lyon: completed breakdown visits, because Lyon history has no machine id);
- 25: distance in km from the nearest of their jobs that day, or from the depot if they have none (postcode centroids);
- 15: fewer jobs already scheduled that day.

Parts: top 3 from the classifier already in the repo. Source per part: `van` if the chosen technician carries it, else `warehouse` if the agency warehouse has it, else `order`.

## Data facts already established

- History window 2024-12-01 to 2026-11-30. Roster and live schedule cover 2026-12-01 to 2026-12-05.
- Loading helpers: `examples/load_data.py` (`load_csv`, `parse_french_number`, `parse_lyon_duration_minutes`). Column map: `data/SCHEMA.json`.
- Lyon CSVs: `;`, `utf-8-sig`, French decimals, mixed `dd/mm/yy` and `dd/mm/yyyy`.
- `interventions_idf.csv` has 326 exact repeated rows: deduplicate by `intervention_id`.
- Customers: `data/crm/clients_idf_sellsy.csv` (id_client, raison_sociale, ville, code_postal) and `data/crm/clients_lyon_ebp.csv` (Code, Nom, Ville, CP).
- Machines: `data/parc/parc_equipements.csv` (equipement_id, client_ref, agence `Gennevilliers`|`Vénissieux`, type, marque, modele, contrat_id, localisation). Lyon customers' machines are in it too.
- Contracts: `data/contrats/contrats_maintenance.csv` (contrat_id, formule, date_debut, date_fin, statut: `actif` | `échu non renouvelé` | `résilié`).
- Technicians: `data/rh/salaries.csv` where `poste` starts with `Technicien` (72, of which 10 have left; `site`, `niveau_technique`: junior | confirmé | senior). Roster: `data/rh/planning_techniciens.csv` (date, matricule, statut: travail | conge | maladie | formation).
- Schedule: `data/interventions/interventions_planifiees.csv` (190 rows; `technicien` is a matricule in both agencies; `type` depannage | revisite | preventive; `creneau_prevu` like `08:00-10:00`).
- Paris history: `technicien` is a matricule; machine via `equipement_id`; `duree_sur_site_min`; `symptome_client`. Lyon history: `Tech` is 3-letter initials (`LMA` and `DDE` are each shared by two Lyon technicians: do not attribute those), no machine id, `Durée`.
- Classifier: `public/data/parts/model.json` and the 20-line `predict()` in `public/parts/model.js` (reference outputs in `public/data/parts/check.json`). Features: machine type, brand, symptom words. Measured: right part in the top three for 64% of unseen missing-part jobs, Paris only.
- Stock: `public/data/parts/stock.json` has `parts` (ref → [name, price, stock Gennevilliers, stock Vénissieux]) and `vans` (matricule → { name, site, stock: { ref: [quantity, kit target] } }). `seuil_reappro` is in `data/stock/stock_magasins.csv`.
- Postcode centroids: `pipeline/geo/*.json` (`codesPostaux`, `centre.coordinates` as [lon, lat]). Depots: Gennevilliers 92230, Vénissieux 69200.

## Hard rules

1. Real data only. No invented values, no placeholder rows, no fake delays, no dead buttons.
2. A part reference must exist in the catalogue.
3. No localhost URLs in shipped code.
4. Own your files only.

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

Your part works, has one small self-check that runs from the repo root, and is pushed to `origin/main`. Your final report: what works, what you did not verify, anything the orchestrator must do.
