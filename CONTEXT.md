# Build context: One visit, everything done, everything billed

Single source of truth for every session building this. Read this file, then your brief. Do not re-read the whole repo.

Deadline: everything live by **14:34 on 19 Dec 2026**. Ship the smallest thing that is real, then improve.

## Product

Spec: `Ideas/one-visit-all-done.md` (250 lines, read it once). Four problems, one tool that follows a job from the call to the invoice.

| key | Problem | Solution | Claim allowed |
|---|---|---|---|
| `parts` | Part is not in the van, technician returns | Predict the 3 most likely parts before the visit, check van and warehouse stock | Accuracy measured by `pipeline/parts.py`: 64% top-3 on unseen missing-part jobs (spec said 69%). Avoided returns are simulated, never proven |
| `billing` | Part fitted in Lyon but not billed | Read the technician note, find the part, apply the contract, prepare the invoice line | **Proven: €89,157 on 429 invoices** |
| `combine` | Nearby visits not combined (Paris) | When scheduling, add planned work due at the same customer within 30 days | Measured by `pipeline/combine.py`: 2,096 pattern proven, 527 simulated, 413 h driving recorded (spec said 1,967 / 530 / 423 h; not proven savings) |
| `winter` | Planned work done in the summer peak | Move plannable work to October–April | Measured by `pipeline/winter.py`: 1,312 h on 542 visits in Jul–Aug 2026 proven (spec said 1,306 h / 541), benefit not proven |

Plus `bot`: Telegram bot for Lyon technicians (captures the fitted part right after the visit), and `sim`: 3D low-poly before/after simulation on the home page.

## Hard rules

1. **Real data only.** Every number on screen comes from `data/` through a committed script in `pipeline/`. No invented values, no placeholder rows, no fake spinners, no dead buttons. If a figure differs from the spec, show yours and say why in one line.
2. **Never overclaim.** Use the "Claim allowed" column and the "What we can and cannot claim" section of the spec. Label each figure as proven, measured or simulated.
3. **Both agencies.** Paris/IDF and Lyon. Lyon CSVs use `;`, `utf-8-sig`, French decimals (`1 140,00`), mixed `dd/mm/yy` and `dd/mm/yyyy`. Where Lyon lacks a field (driving time, start time), say so instead of guessing.
4. **A part reference must exist** in `data/stock/catalogue_pieces.csv`. An LLM never invents one.
5. **No localhost URLs** in shipped code. Use relative paths (`/data/...`, `/api/...`).
6. **UI text: short.** A label, a number, a unit. No paragraphs. English UI, French for messages sent to technicians.
7. **Own your files only** (table below). Never edit another owner's path.

## Stack (decided, do not change)

- Static site in `public/`, plain HTML + ES modules, no build step, no framework. Deployed on Vercel: `public/` is the web root, `api/*.js` are Node serverless functions.
- Data pipeline: Python 3 standard library only, in `pipeline/`. Reuse `examples/load_data.py` (`load_csv`, `parse_french_number`, `parse_lyon_duration_minutes`) and `scripts/audit_unbilled_parts.py`. Scripts write JSON under `public/data/`. Commit the JSON.
- Every page includes `<link rel="stylesheet" href="/shared.css">` and `<script type="module" src="/nav.js"></script>` (injects the top navigation). Use the CSS variables in `public/shared.css`; do not redefine colours.
- Local preview: `python3 -m http.server 8000 -d public` (pick another port if taken).
- Raw `data/` is not deployed. Pages and functions read only the JSON under `public/data/` (functions may also bundle JSON next to themselves under `api/_<key>/`).

## File ownership

| key | Owns |
|---|---|
| `parts` | `pipeline/parts*.py`, `public/parts/**`, `public/data/parts/**`, `public/data/sim/parts.json`, `api/predict.js` if needed |
| `billing` | `pipeline/billing*.py`, `public/billing/**`, `public/data/billing/**`, `public/data/sim/billing.json` |
| `combine` | `pipeline/combine*.py`, `public/combine/**`, `public/data/combine/**`, `public/data/sim/combine.json` |
| `winter` | `pipeline/winter*.py`, `public/winter/**`, `public/data/winter/**`, `public/data/sim/winter.json` |
| `bot` | `api/telegram.js`, `api/_bot/**`, `pipeline/bot*.py`, `public/bot/**`, `public/data/bot/**` |
| `sim` | `pipeline/sim*.py`, `pipeline/geo/**`, `public/index.html`, `public/sim/**`, `public/data/sim/base*.json`, `public/data/sim/geo*.json` |
| orchestrator | `CONTEXT.md`, `vercel.json`, `.vercelignore`, `public/shared.css`, `public/nav.js`, `README.md`, deployment |

## Git

You work in your own worktree. The project rule is: commit and push straight to `main`, no branches, no pull requests.

```bash
git add <your paths only>
git commit -m "<what changed>"
git pull --rebase origin main
git push origin HEAD:main
```

If the push is rejected, repeat the last two commands. Never force-push. Push early and often: other sessions read your JSON from `origin/main` (`git fetch origin && git show origin/main:public/data/sim/<key>.json`).

## Simulation overlay contract

The simulation replays every real visit from December 2024 to November 2026 as a truck leaving the depot (Gennevilliers for Paris, Vénissieux for Lyon) for the customer's postcode. "Before" is the recorded history. "After" applies the ticked solutions. Each problem session publishes one overlay file. **Push it first, before building your page**: the simulation is blocked on it.

`public/data/sim/<key>.json`:

```json
{
  "key": "billing",
  "label": "Bill every part",
  "claim": "proven",
  "claim_note": "Catalogue value of parts fitted in Lyon and never invoiced.",
  "totals": {"events": 429, "eur": 89157.0, "minutes": 0},
  "source": "pipeline/billing.py",
  "events": [
    {"visit_id": "LY24-0204", "effect": "bill_part", "eur": 933.38, "minutes": 0, "into_visit_id": null, "why": "COMP-FRI-149 fitted, not invoiced"}
  ]
}
```

- `visit_id`: the real ID of the visit the event changes. Paris: `intervention_id` (`INT-IDF-...`). Lyon: `N° bon` (`LYyy-....`).
- `effect`:
  - `bill_part`: the visit stays, `eur` is added to billed revenue.
  - `remove_trip`: the truck trip disappears in "After". `into_visit_id` is the earlier visit that absorbs the work (combined visit, or the first visit of a missing-part return). `minutes` is the recorded time no longer spent.
  - `move_trip`: the trip leaves the summer peak. Optional `to_date` (`YYYY-MM-DD`) only if a rule from the data gives it; otherwise omit it.
- `eur`: euros excluding VAT, 0 if none. `minutes`: recorded minutes, 0 if none. Only values taken from records.
- `why`: at most 60 characters, shown on hover.
- `claim`: `proven`, `measured` or `simulated`. `claim_note`: at most 120 characters, states what the number is and is not.
- `label`: at most 4 words, used on the tick box.
- `totals` must equal the sums over `events`. The script must be deterministic.

Fixed keys the simulation loads: `parts`, `billing`, `combine`, `winter`. A missing file shows that tick box as unavailable.

## Data map

Schema with French to English column names: `data/SCHEMA.json` (15 KB). English memos and interviews: `data/context-en/`. Rate card: `data/context-en/documents/grille_tarifaire_2026.md`. Contract terms: `conditions_contrats_2026.md`. Van kit: `kit_vehicule_2019.md`.

History window: 2024-12-01 to 2026-11-30. Live schedule: 2026-12-01 to 2026-12-05.

CSV headers:

- `data/interventions/interventions_idf.csv` (41,277 rows): intervention_id,date_demande,canal,client_ref,equipement_id,type,priorite,symptome_client,technicien,debut_intervention,trajet_min,duree_sur_site_min,statut,resultat,code_panne,compte_rendu,rapport,contrat_id,intervention_origine,nb_equipements
- `data/interventions/interventions_lyon.csv` (12,942 rows, `;`, BOM): N° bon;Date demande;Canal;Code client;Client;Matériel;Type;Prio;Panne signalée;Tech;Date interv;Durée;Etat;Résultat;Observations;Saisi le
- `data/interventions/interventions_planifiees.csv` (190 rows): planif_id,date_prevue,creneau_prevu,agence,client_ref,client_nom,equipement_id,type,priorite,technicien,statut,piece_attendue,intervention_origine,notes_dispatch
- `data/interventions/pieces_utilisees.csv` (9,128 rows): intervention_id,ref_piece,quantite,origine
- `data/contrats/contrats_maintenance.csv`: contrat_id,client_ref,formule,date_debut,reconduction,prix_annuel_ht,nb_equipements,date_fin,statut,dernier_renouvellement
- `data/stock/catalogue_pieces.csv` (571 parts): ref,libelle,famille,marque,prix_achat_ht,prix_vente_ht
- `data/stock/stock_magasins.csv`: ref,stock_gennevilliers,stock_venissieux,seuil_reappro
- `data/stock/stock_vehicules.csv`: technicien,ref,quantite,quantite_cible_kit
- `data/parc/parc_equipements.csv` (28,580 machines): equipement_id,client_ref,agence,type,marque,modele,numero_serie,date_mise_en_service,vendu_par_brevane,fluide,charge_kg,contrat_id,dernier_controle_etancheite,localisation
- `data/rh/planning_techniciens.csv`: date,matricule,statut,astreinte
- `data/rh/salaries.csv`: matricule,prenom,nom,initiales,poste,service,site,manager,date_entree,date_sortie,contrat,temps_travail_pct,niveau_technique,cout_annuel_charge_tranche,email
- `data/finance/factures_idf_sage.csv`: numero,date_facture,client_ref,client_libelle,nature,intervention_id,contrat_id,montant_ht,tva,montant_ttc,date_echeance,date_reglement,nb_relances
- `data/finance/factures_lyon_ebp.csv` (`;`, BOM): N° pièce;Date;Code client;Nature;Réf. bon;Total HT;Total TTC;Echéance;Réglée le;Relances
- `data/crm/clients_idf_sellsy.csv`: id_client,raison_sociale,enseigne_groupe,segment,adresse,code_postal,ville,siret,contact_principal,telephone,email,commercial_id,date_creation,statut
- `data/crm/clients_lyon_ebp.csv` (`;`, BOM): Code;Nom;Adresse 1;CP;Ville;Tél;Siret;Catégorie;Date création;Encours autorisé;Actif;Représentant

Known facts:

- There are no coordinates in the data. Only postcode and city. The simulation places customers from postcode centroids (public reference data, not Brévane data).
- Lyon records no driving time and no start time. Lyon technician initials are not unique across staff.
- A return visit in Paris points to its first visit through `intervention_origine`.
- `interventions_idf.csv` has 326 exact repeated rows: deduplicate by `intervention_id` before counting or summing.
- `scripts/audit_unbilled_parts.py` already rebuilds the 429 unbilled cases into `Ideas/unbilled-parts-lyon.csv` (columns: job_sheet, visit_date, typed_in_date, customer_id, contract, technician_note, part_ref, part_name, catalogue_price_eur, invoice, invoiced_eur, recorded_minutes, expected_labour_eur, travel_charged_eur, invoice_paid, part_requested_in_previous_60_days).

## Done means

- Your script runs from the repo root with `python3 pipeline/<name>.py` and rewrites your JSON.
- Your page loads from `/your-key/` with no console errors, every control does something real, and each headline figure shows its claim label.
- Your work is pushed to `origin/main`.
- Your final report says: what is live, the headline numbers with their claim, what you did not verify, and any secret or setup the orchestrator must provide.
