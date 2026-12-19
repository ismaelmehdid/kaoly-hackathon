# One visit: everything done, everything billed

## The idea in one sentence

Before a repair visit, predict the part to take and add any maintenance due at the same customer. After it, ask the technician on Telegram what was done, then prepare the invoice line.

## Evidence check

We tried to break every result. Only the first one is a proven amount of money.

| Idea | Proven from records | What could still change the outcome | Verdict |
|---|---|---|---|
| Unbilled parts in Lyon | **€89,157 of fitted parts on 429 invoices that only charged labour and travel** | Whether the customer would accept the extra line | **Proven. Lead with this.** |
| Combined visits | 1,967 planned Paris visits came within 30 days of another visit to the same customer | Free time, skills, access and the changed route | Pattern proven, savings simulated |
| Winter planning | 1,306 hours of planned work done in Paris in July and August 2026 | Customer availability, and whether breakdown waits would fall | Hours proven, benefit not proven |
| Part prediction | Correct part in the top three for 69% of missing-part jobs, on unseen data | Stock, and whether the technician takes the part | Accuracy measured, benefit not proven |

## Three problems

1. **The part is not in the van.** The technician finds the fault, leaves without fixing it, and someone has to return.
2. **The part is fitted but not billed.** In Lyon, technicians write the part on a paper job sheet. It often never reaches the parts log or the invoice.
3. **Nearby visits are not combined.** A technician repairs a machine, then someone drives back within 30 days for planned maintenance or a leak check.

In all three cases, information from one step does not reach the next. One tool can follow the job from the call to the invoice.

## Real examples

### Missing and unbilled part: Café du Commerce Centre 94, Lyon

| Date | What happened |
|---|---|
| 19 December 2024 | Visit `LY24-0203`: the compressor `COMP-FRI-149` is needed but is not in the van. The visit is billed at €198. |
| 26 December 2024 | Return visit `LY24-0204`: the technician notes that the compressor was replaced. |
| 15 January 2025 | Invoice `LY-F2025-00079` for the return visit: **€86**. The catalogue price of the compressor is **€933.38**. |

The customer waited a week, Brévane made two trips, and the compressor is on neither invoice. The machine has no maintenance contract.

### Separate visits: Hôtel Saint-Paul II 69, Rueil-Malmaison

| Date | What happened |
|---|---|
| 31 March 2026, 13:10 | Visit `INT-IDF-2026-03997`: a technician is there for a noisy refrigerated counter. |
| 8 April 2026, 14:15 | Visit `INT-IDF-2026-04463`: another technician drives 99 minutes to do a 66-minute leak check. |

The first technician had enough free time to do the leak check during the first visit.

## What the data proves

All figures cover December 2024 to November 2026 and exclude VAT.

### Missing parts

- **Paris:** 5,883 of 24,003 completed breakdown visits (about 1 in 4) ended with "part to be ordered".
- **Lyon:** 1,896 of 7,965 breakdown jobs ended the same way.
- **Paris return visits:** 3,796 are explicitly linked to those jobs, of which 3,627 were completed. The 3,598 with valid times took 6,301 hours of travel and on-site work.
- **Van kit:** 94% of the missing parts in Paris are not in the standard kit, unchanged since 2019.

### Unbilled parts in Lyon

When a part is missing from the parts log, it is missing from the invoice too. We rebuilt each invoice from the recorded duration and the rate card, excluding Premium contracts:

- **Part logged:** all 904 linked invoices equal labour, travel if charged, and the part at its catalogue price.
- **Part not logged:** 631 invoices equal labour and travel only, although the technician's note says a part was replaced. Those parts are worth €122,899.

We then removed every case with another possible explanation:

| Cases kept | Invoices | Catalogue value of parts |
|---|---|---|
| Labour and travel only, part replaced | 631 | €122,899 |
| No other invoice to the customer could include the part | 511 | €107,792 |
| Customer has a SIRET and only one account | 452 | €92,008 |
| **Contract status is certain** | **429** | **€89,157** |

All 429 job sheets were typed in within six weeks, so the part could still have been billed under Brévane's own rule. Customers have already paid 402 of the 429 invoices they received.

This replaces our earlier figure of €100,731 on 256 invoices. That figure only compared the invoice total with the part price, and did not exclude all of these cases.

**Check it yourself:** [unbilled-parts-lyon.csv](unbilled-parts-lyon.csv) lists all 429 cases with the note, part price and invoice. [audit_unbilled_parts.py](../scripts/audit_unbilled_parts.py) rebuilds the list from the raw data:

```bash
python3 scripts/audit_unbilled_parts.py
```

### The link between missing and unbilled parts

In **305 of the 429 cases (€79,446)**, the same part had already been requested for the same customer in the previous 60 days. Brévane knew which part to expect before billing the visit.

### Visits that could be combined

We replayed every completed preventive visit and leak check in Paris with valid times: 5,864 visits. A visit counts if someone had been at the same customer in the previous 30 days.

| Test | Visits | Driving time recorded for those visits |
|---|---|---|
| None: another visit in the previous 30 days | 1,967 | 1,558 h |
| First technician's day stays within 7 hours, with free time before the next job and finished by 18:00 | 720 | 567 h |
| Same, plus the technician had done this type of work before | 677 | 532 h |
| **Same, plus the contract was active on the earlier date** | **530** | **423 h** |

The first row is a count from the records. The other rows are a simulation: they use a 7-hour day, and we know how each day ended, which a dispatcher would not.

The hours are the driving time recorded for those visits, **not proven savings**. Removing a stop also changes the drive to the next job, and the data does not show that new route.

In Lyon, 629 of 1,786 planned visits came within 30 days of another visit. Lyon does not record driving time or start times, so we cannot apply the same test or claim hours there.

## How it works

1. **Before the visit:** the customer describes the fault. The model suggests the three most likely parts. For a return visit, the part is already known from the first visit.
2. **While scheduling:** the app looks for preventive visits and leak checks due at the same customer in the next 30 days. If there is time, it suggests adding them, and the dispatcher decides.
3. **Before leaving:** the app checks the van and warehouse, and the dispatcher confirms what to take.
4. **After the visit:** the technician confirms which part was fitted and whether the added work was done.
5. **Before invoicing:** the app applies the contract terms and prepares the invoice line. A person in accounting approves it.
6. **Afterwards:** the confirmed part becomes training data for the model.

## Lyon: Telegram

Lyon technicians do not have the field app. They already use WhatsApp to send photos of job sheets, so a chat message fits how they work. We use Telegram.

The bot sends one message in French at the end of each appointment:

> **Café du Commerce Centre 94**
> Compresseur Frigonord posé ?
>
> [ Oui ] [ Autre pièce ] [ Aucune pièce ] [ Pas terminé ]

| Answer | What happens |
|---|---|
| Oui | The part is logged and the invoice line is prepared. |
| Autre pièce | The technician types or says which part. An LLM matches it to the catalogue and asks for confirmation. |
| Aucune pièce | The visit is closed with no part to bill. |
| Pas terminé | The bot asks again later. |

- If planned work was added, the bot also asks "Contrôle d'étanchéité fait ?" ("Was the leak check done?"). If not, it goes back on the schedule.
- If no part was predicted, the bot asks "Quelle pièce as-tu posée ?" ("Which part did you fit?").
- No answer never counts as "no part". The visit stays on a list for the office to check.
- The Lyon schedule gives a time slot, not the actual finish time. The message goes out at the end of the slot, and "Pas terminé" covers late jobs.
- A Telegram bot cannot contact someone first, so each technician must open the bot and press Start once.

Paris technicians can answer the same question in their existing app.

## Billing rules

Parts are billed at the catalogue price, depending on the contract:

| Customer | Part billed? |
|---|---|
| No contract | Yes |
| Essentiel | Yes |
| Confort | Yes |
| Premium | No, included |

Brévane never invoices a report more than six weeks after the visit, so confirmation must be quick.

## Prediction test

A simple text classifier was trained on 5,456 Paris jobs from before June 2026 and tested on 2,103 later jobs. It only used information available at the time of the call.

| Information used | Correct part in top 3, all jobs | Correct part in top 3, missing-part jobs |
|---|---|---|
| Symptom only | 42% | 29% |
| Machine type and brand only | 49% | 50% |
| **Machine type, brand and symptom** | **72%** | **69%** |
| Same, plus exact model name | 70% | 66% |

The exact model name does not help: there are 5,643 different names, so each has too few examples.

## Fourth idea: sell in winter, repair in summer

Source: [L'hiver vend, l'été répare](https://claude.ai/artifact/5YRTvCumecV95edunMJoRq)

Technicians are overloaded in July and August and have spare time from October to April. The idea is to do all the work that can be planned in winter and keep summer for breakdowns.

- **October to April:** leak checks, preventive visits and equipment reviews.
- **May, June and September:** finish preventive work and load likely parts into the vans.
- **July and August:** breakdowns only.

It fits the rest of the product: the same scheduling step that combines visits can also decide which month planned work belongs in.

### We checked its numbers

Figures cover December 2025 to November 2026 unless stated. Occupancy is travel plus on-site time, divided by 7 hours per day worked.

| Claim | Artifact | Our check | Result |
|---|---|---|---|
| Average occupancy, Paris | 63% | 64–69% | Close |
| Average occupancy, Lyon | 47% | 49% | Close; travel time is assumed |
| August occupancy, Paris | 114% | 116–122% | Confirmed |
| Unused hours per year, below a 75% target | 18,600 h | 15,400–17,500 h | Lower; depends on how invalid durations are handled |
| Paris technician days on leave in August | 41% | 41% | Confirmed |
| Machines without an active contract that need leak checks | 4,112 | 4,112 | Confirmed |
| Of those, overdue | 3,495 | 3,536 | Close |
| Of those, never checked | 1,902 | 1,902 | Confirmed |
| Machines with 3 or more breakdowns in 24 months | 2,795 | 2,737 | Close |
| Median wait for a P1 breakdown in Paris, July and August | 75 h | 74 h | Confirmed |
| Median wait for a P1 breakdown in Paris, rest of the year | 6 h | 17 h | **Different:** 15% of P1 visits start before their recorded request time. We exclude them. |

We did not check the number of owners without a replacement quote, the number of customers with frequent breakdowns, or the hours removed from the summer peak.

### What is provable

- In July and August 2026, Paris spent **1,306 hours on 541 preventive visits and leak checks**. We removed quote visits from our earlier figure because customers ask for those.
- Some winter work is **already owed to contract customers**, so it needs no new sale: 298 preventive visits with no recorded attempt in the last 12 months, and 279 machines under active contract with an overdue leak check. The 298 excludes customers with duplicate accounts and counts visits where the customer was absent as attempted.

### What is not provable

The artifact estimates €285–400k a year from leak checks, €0.5–1.0M from replacements and €310–640k from new contracts. All three depend on guesses about how many customers say yes. Replacements also assume a 40% margin. **Do not present these amounts as results.**

Its 75% parts prediction uses the fault code, which is recorded with the visit and may not be known beforehand. Use our 69% instead, which only uses information from the call.

## What we can and cannot claim

**We can claim**

- €89,157 of parts were fitted in Lyon but not billed, on 429 invoices. Each case links a technician's note, a catalogue price and an invoice that only charges labour and travel.
- 1,967 planned Paris visits came within 30 days of another visit to the same customer. In a simulation, 530 fit the earlier technician's day.
- Paris spent 1,306 hours on planned work in July and August 2026.
- The model put the correct part in its top three for 69% of missing-part jobs it had never seen. This covers jobs where the part and machine are known.

**We cannot claim**

- That customers would have paid the €89,157. It is money not invoiced.
- Hours or euros saved by combining visits.
- Shorter summer waits from moving planned work to winter.
- A number of avoided return visits. There is no history of stock levels.
- Extra revenue from selling winter visits, replacements or contracts.
- 100% prediction accuracy, or any prediction result for Lyon.
- That every technician will answer the bot.

The dataset is synthetic, so real-world results may differ.

## Hackathon scope

**Build first**

1. The billing check: read the technician's note, find the part, apply the contract and prepare the missing invoice line. It works on existing notes, so the €89,157 does not depend on anyone answering a message.
2. The Telegram bot, with real Lyon jobs from the December 1–5 schedule. It gets the same information sooner, without waiting for the paper job sheet.
3. Visit combining: when a new job is scheduled, suggest planned work due at the same customer within 30 days, if the technician has time. This is a simple rule and needs no AI.
4. A replay page listing the 429 unbilled parts and the 530 visits that could be combined, each with its source records.

**Build next**

5. Part prediction for a new symptom, with a stock check.
6. A winter work list, starting with visits already owed to contract customers.

For the live demo, create a new job. Only 2 of the 45 preventive visits scheduled for December 1–5 are at a customer with another job that week.

**Leave for later**

- Automatic supplier orders, warranty claims and a redesigned van kit.

The LLM reads free text. It must never invent a part: every reference must exist in `data/stock/catalogue_pieces.csv`.
