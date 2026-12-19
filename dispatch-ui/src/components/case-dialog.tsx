import { Check, PackageCheck, Printer, Send, Truck as Van, Warehouse, Wrench } from "lucide-react";
import { type FormEvent, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CustomerDocument } from "@/components/customer-document";
import { PartPictures } from "@/components/part-picture";
import { day, eur, http, type Job, type LiveStep, type Part, type Source, technicianOf, type Telegram } from "@/api";

export const STEPS = ["Request", "Diagnosis", "Technician", "Part", "Visit", "On site", "Quote", "Invoice"] as const;
export const [REQUEST, DIAGNOSIS, TECHNICIAN, PART, VISIT, ON_SITE, QUOTE, INVOICE] = STEPS.keys();
// The last step a job has reached. Before the visit only the van is missing.
export const reached = (job: Job) => (job.status === "signed" ? INVOICE : job.status === "scheduled" ? ON_SITE : QUOTE);

// How the step works at Brévane now, in their own documents (data/context-en). Interview figures are what people said.
const TODAY: { text: string; source: string }[] = [
  { text: "Four minutes to write down a request, then one or two more to find out if the customer has a contract. 40 times a day.", source: "Customer service, interview, 16 Nov 2026" },
  { text: "One breakdown in five needs a second visit.", source: "Operations Director's estimate, executive committee, 17 Sept 2026" },
  { text: "“Assignment, I do it by eye: who is closest, who knows the brand. There is no written rule.”", source: "Scheduler, interview, 16 Nov 2026" },
  { text: "Going back to a customer for a missing part: two or three times a week, an hour and a half each time.", source: "Senior technician, interview, 16 Nov 2026" },
  { text: "“I never know when the part arrives. The warehouse tells me on Teams, or doesn't.”", source: "Scheduler, interview, 16 Nov 2026" },
  { text: "“Quote requests from technicians arrive on a scrap of paper or a note in the report. Sometimes I discover them a week later.”", source: "Sales administration, interview, Nov 2026" },
  { text: "“We used to be at 2 days, now we're closer to a week” to send a quote.", source: "Sales Director, executive committee, 17 Sept 2026" },
  { text: "A visit that is not invoiced within six weeks is never invoiced.", source: "Contract terms, 2026 edition" },
];
const PRIORITY = {
  P1: "Goods are losing their cold, or the kitchen is down. Target: same day.",
  P2: "The fault disrupts the work. Target: 24 hours.",
  P3: "No urgency.",
};
const SLOTS = ["08:00-10:00", "10:00-12:00", "13:00-15:00", "15:00-17:00"];
const TIMED: LiveStep["step"][] = ["received", "parts", "technicians", "stock", "appointment"];
const percent = (p: Part) => `${Math.round(p.probability * 100)}%`;
const rise = "animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-500 motion-reduce:animate-none";
const after = (i: number) => ({ animationDelay: `${150 + i * 180}ms` });

function Fact({ label, children, i }: { label: string; children: ReactNode; i: number }) {
  return (
    <div className={cn("grid content-start gap-1 rounded-lg border p-4", rise)} style={after(i)}>
      <div className="text-muted-foreground">{label}</div>{children}
    </div>
  );
}

function Picture({ part, className }: { part: string; className?: string }) {
  const src = useContext(PartPictures)(part);
  return src ? <img src={src} alt="" className={cn("rounded-lg object-cover", className)} />
    : <span className={cn("grid place-items-center rounded-lg bg-muted text-muted-foreground", className)}><Wrench className="size-1/3" /></span>;
}

function Request({ job }: { job: Job }) {
  const { customer, machine, quote } = job.plan;
  return (
    <>
      <blockquote lang="fr" className={cn("border-l-2 border-foreground pl-5 text-2xl leading-snug font-medium text-balance sm:text-3xl", rise)}>« {job.text} »</blockquote>
      <div className="grid gap-3 sm:grid-cols-2">
        <Fact label="Customer" i={1}><b className="font-medium">{customer.name}</b>{customer.postcode} {customer.city}</Fact>
        <Fact label="Machine" i={2}><b className="font-medium">{machine.type} {machine.brand}</b>{machine.model}, {machine.location}</Fact>
        <Fact label="Contract" i={3}><b className="font-medium">{machine.plan === "none" ? "None" : machine.plan}</b>{quote.basis[0]}</Fact>
        <Fact label="Priority" i={4}><b className="font-medium">{job.request.priority}</b>{PRIORITY[job.request.priority]}</Fact>
      </div>
    </>
  );
}

function Diagnosis({ job }: { job: Job }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {job.plan.parts.map((p, i) => {
        const kept = job.plan.partRefs.includes(p.ref);
        return (
          <div key={p.ref} className={cn("flex gap-4 rounded-lg border p-4 sm:flex-col", kept ? "border-foreground" : "text-muted-foreground", rise)} style={after(i)}>
            <Picture part={p.ref} className={cn("size-20 shrink-0 sm:aspect-4/3 sm:h-auto sm:w-full", !kept && "opacity-60")} />
            <div className="grid flex-1 content-between gap-3">
              <div><div className="font-medium text-balance">{p.name}</div><div className="text-xs text-muted-foreground">{p.ref}, {eur(p.price)}</div></div>
              <div className="grid gap-2"><div className="text-3xl font-semibold tabular-nums">{percent(p)}</div><Progress aria-hidden value={p.probability * 100} className={cn(!kept && "opacity-40")} /></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Technicians({ job }: { job: Job }) {
  const { technicians, partRefs, customer } = job.plan, chosen = technicianOf(job);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-0">Technician</TableHead>
          {partRefs.length > 0 && <TableHead>Part in van</TableHead>}
          <TableHead className="text-right max-sm:hidden">{customer.agency === "lyon" ? "Past repairs" : "Similar jobs"}</TableHead>
          <TableHead className="text-right max-sm:hidden">Distance</TableHead>
          <TableHead className="text-right max-sm:hidden">Jobs that day</TableHead>
          <TableHead className="pr-0 text-right">Score</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {technicians.filter((t, i) => i < 5 || t.id === chosen).map((t, i) => (
          <TableRow key={t.id} className={cn("h-14 tabular-nums", t.id === chosen ? "text-base font-medium" : "text-muted-foreground", rise)} style={after(i)}>
            <TableCell className="pl-0 whitespace-normal">{t.name}<div className="text-xs font-normal text-muted-foreground">{t.level}</div></TableCell>
            {partRefs.length > 0 && <TableCell>{t.partsInVan.length ? <Check aria-label="Yes" className="size-4" /> : "No"}</TableCell>}
            <TableCell className="text-right max-sm:hidden">{t.typeExperience}</TableCell>
            <TableCell className="text-right max-sm:hidden">{t.distanceKm === null ? "unknown" : `${t.distanceKm} km`}</TableCell>
            <TableCell className="text-right max-sm:hidden">{t.jobsThatDay}</TableCell>
            <TableCell className="w-32 pr-0 text-right"><span className={cn(t.id === chosen && "text-2xl font-semibold")}>{t.score}</span><Progress aria-hidden value={t.score} className={cn("mt-1", t.id !== chosen && "opacity-40")} /></TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PartSource({ job }: { job: Job }) {
  return job.plan.parts.filter((p) => job.plan.partRefs.includes(p.ref)).map((p) => {
    const order = job.orders.find((o) => o.ref === p.ref);
    const places: { id: Source; icon: typeof Van; title: string; text: string }[] = [
      { id: "van", icon: Van, title: "In the van", text: p.inVan ? `${p.inVan} on board` : "None on board" },
      { id: "warehouse", icon: Warehouse, title: "Agency warehouse", text: p.inWarehouse ? `${p.inWarehouse} in stock` : "None in stock" },
      { id: "order", icon: PackageCheck, title: "Supplier", text: order ? `Simulated order ${order.id}, expected ${day(order.expectedDate)}` : "No order needed" },
    ];
    return (
      <div key={p.ref} className="grid gap-5">
        <div className={cn("flex items-center gap-4", rise)}>
          <Picture part={p.ref} className="size-20" />
          <div><div className="text-lg font-medium">{p.name}</div><div className="text-muted-foreground">{p.ref}, {eur(p.price)}</div></div>
        </div>
        <ol className="grid gap-3 sm:grid-cols-3">
          {places.map(({ id, icon: Icon, title, text }, i) => (
            <li key={id} className={cn("grid gap-3 rounded-lg border p-4", id === p.source ? "border-foreground" : "text-muted-foreground", rise)} style={after(i + 1)}>
              <div className="flex items-center justify-between"><Icon className="size-6" />{id === p.source && <Badge>{id === "order" ? "Ordered" : "Reserved"}</Badge>}</div>
              <div><div className="font-medium">{title}</div><div className="text-muted-foreground">{text}</div></div>
            </li>
          ))}
        </ol>
      </div>
    );
  });
}

function Visit({ job }: { job: Job }) {
  const visit = job.appointment!;
  return (
    <>
      <div className={cn("text-3xl font-semibold tracking-tight sm:text-4xl", rise)}>
        {new Date(`${visit.date}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
      </div>
      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[...new Set([...SLOTS, visit.slot])].sort().map((slot, i) => (
          <li key={slot} aria-current={slot === visit.slot || undefined}
            className={cn("rounded-lg border p-4 tabular-nums", slot === visit.slot ? "border-foreground bg-primary font-medium text-primary-foreground" : "text-muted-foreground", rise)} style={after(i)}>
            {slot.replace("-", " – ")}
          </li>
        ))}
      </ol>
      <div className="grid gap-3 sm:grid-cols-3">
        <Fact label="Technician" i={4}><b className="font-medium">{visit.technicianName}</b></Fact>
        <Fact label="Expected work" i={5}><b className="font-medium">{visit.estimatedMinutes} min</b></Fact>
        <Fact label="Part" i={6}><b className="font-medium">{visit.waitsForOrder ? `Arrives ${day(job.orders.map((o) => o.expectedDate).sort().at(-1)!)}, before the visit` : "Ready"}</b></Fact>
      </div>
    </>
  );
}

function NameForm({ label, action, busy, onName }: { label: string; action: string; busy: boolean; onName(name: string): void }) {
  const [name, setName] = useState("");
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) onName(name.trim()); };
  return (
    <form onSubmit={submit} className="grid gap-3">
      <Field><FieldLabel htmlFor="person">{label}</FieldLabel>
        <Input id="person" autoFocus required maxLength={80} autoComplete="off" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Button type="submit" size="lg" disabled={busy || !name.trim()}>{action}</Button>
    </form>
  );
}

// Checked again every 2 seconds while `waiting` for the first phone to press Start.
function useTelegram(waiting: boolean) {
  const [telegram, setTelegram] = useState<Telegram | null>(null);
  const again = waiting && (!telegram || (telegram.configured && !telegram.chats));
  useEffect(() => {
    let timer = 0, gone = false;
    const check = () => http<Telegram>("/api/telegram").then((t) => { if (!gone) setTelegram(t); }, () => {}) // not reachable: the tick boxes are still there
      .then(() => { if (!gone && again) timer = window.setTimeout(check, 2000); });
    check();
    return () => { gone = true; clearTimeout(timer); };
  }, [again]);
  return telegram?.configured && telegram.username ? telegram : null;
}

const Bot = ({ username }: { username: string }) => (
  <a href={`https://t.me/${username}`} target="_blank" rel="noopener" className="font-medium underline underline-offset-4">@{username}</a>
);

type Props = {
  asked: string | null; // the bot that put the question to the technician
  onAsk(): void;
  job: Job; step: number; times: Partial<Record<LiveStep["step"], number>>; busy: boolean;
  onStep(step: number): void; onClose(): void; onDrive(): void;
  onVisited(partRefs: string[]): void; onApprove(name: string): void; onSign(name: string): void;
};

export function CaseDialog({ asked, onAsk, job, step, times, busy, onStep, onClose, onDrive, onVisited, onApprove, onSign }: Props) {
  const { plan } = job, quote = job.quote, kept = plan.parts.filter((p) => plan.partRefs.includes(p.ref));
  const name = job.appointment?.technicianName ?? plan.technicians.find((t) => t.id === technicianOf(job))!.name;
  const [used, setUsed] = useState(plan.partRefs);
  const body = useRef<HTMLDivElement>(null), last = reached(job);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [step]);
  const telegram = useTelegram(step === ON_SITE && last === ON_SITE);
  const status = useRef(job.status);
  useEffect(() => { // the technician answered in Telegram: the server has closed the visit
    if (status.current === "scheduled" && job.status === "quoted" && asked && step === ON_SITE) onStep(QUOTE);
  }, [job.status]);
  useEffect(() => { // show the signature as it lands on the paper; on a narrow screen the customer's form comes first
    if (status.current !== job.status && (job.status === "signed" || (job.status === "approved" && innerWidth >= 1024))) document.getElementById("paper")?.scrollIntoView({ block: "end", behavior: "smooth" });
    status.current = job.status;
  }, [job.status]);

  const title = [
    "A customer reports a breakdown",
    kept.length ? `Most likely part: ${kept[0].name}` : "No likely part found",
    plan.technicians[0].id === technicianOf(job) ? `${name} is the best of ${plan.technicians.length}` : `${name} was chosen out of ${plan.technicians.length}`,
    { van: "The part is already in the van", warehouse: "The part is in the agency warehouse", order: "The part has to be ordered", none: "No part to reserve" }[kept[0]?.source ?? "none"],
    "The visit is booked",
    last > ON_SITE ? "The repair is done" : `${name} is at the customer's`,
    job.status === "quoted" ? "The quote is ready to check" : job.status === "approved" ? "The customer can sign" : "The quote is signed",
    "The invoice is ready",
  ][step];
  const text = [
    plan.customer.name,
    "Read from the customer's words and the machine, compared with Brévane's past repairs.",
    `Everyone at work on ${day(job.request.date)} at this agency. The part in the van, experience, distance and workload make the score, out of 100.`,
    "The van first, then the agency warehouse, then the supplier.",
    "The slot the customer asked for, or the technician's next free one once the part is there.",
    last > ON_SITE ? "The parts used are on the quote." : "Which parts were fitted? They go on the quote.",
    "Priced from the 2026 rate card, the parts catalogue and the machine's contract.",
    "Same lines as the signed quote. Nothing typed twice.",
  ][step];

  const now = [
    "Customer, machine and contract found from the request itself.",
    "The likely parts are named before anyone drives.",
    `${plan.technicians.length} technicians compared by the same written rule, reasons shown.`,
    { van: "The part leaves with the technician.", warehouse: "The part is set aside before the van leaves.", order: "The part is ordered before the visit, not after it.", none: "Nothing to wait for." }[kept[0]?.source ?? "none"],
    "The slot already allows for the part's arrival.",
    telegram ? "The technician taps the part on the phone. It is on the quote." : "Tick the parts fitted. The quote is written from that.",
    "The quote exists the moment the visit ends.",
    "The invoice exists the moment the customer signs.",
  ][step];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[min(50rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl md:flex-row print:static print:block print:h-auto print:max-w-none print:translate-none print:overflow-visible print:bg-transparent print:ring-0">
        <nav aria-label="Steps" className="shrink-0 border-b p-4 pr-12 md:w-56 md:border-r md:border-b-0 md:p-6 print:hidden">
          <div className="mb-5 max-md:hidden"><div className="font-medium">{plan.customer.name}</div><div className="text-muted-foreground tabular-nums">{job.id}</div></div>
          <ol className="flex gap-1 md:grid">
            {STEPS.map((label, i) => {
              const ms = times[TIMED[i]], done = i < step || (i <= last && i !== step && last > ON_SITE);
              return (
                <li key={label} className="flex-1">
                  <button disabled={i > last || (i > step && last === ON_SITE)} aria-current={i === step ? "step" : undefined} aria-label={label} onClick={() => onStep(i)}
                    className={cn("flex w-full items-center gap-3 rounded-md py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-40 md:px-2", i === step ? "font-medium md:bg-muted" : "text-muted-foreground enabled:hover:text-foreground")}>
                    <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border text-[11px] tabular-nums max-md:h-1.5 max-md:w-full max-md:rounded-full max-md:border-0 max-md:bg-muted max-md:text-[0px]", (i === step || done) && "border-primary bg-primary! text-primary-foreground", done && "max-md:opacity-50")}>
                      {done ? <Check className="size-3 max-md:hidden" /> : i + 1}
                    </span>
                    <span className="max-md:hidden">{label}</span>
                    {ms !== undefined && i <= step && <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums max-md:hidden">{ms < 1 ? "< 1" : Math.round(ms)} ms</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col print:block">
          <div ref={body} className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-5 text-base sm:p-8 print:block print:overflow-visible print:p-0">
            <div key={step} className="grid gap-7">
              <div className="grid gap-1.5 pr-8 print:hidden">
                <div className="text-muted-foreground md:hidden">{STEPS[step]}</div>
                <DialogTitle className="text-xl leading-tight font-semibold tracking-tight text-balance sm:text-3xl">{title}</DialogTitle>
                <DialogDescription className="max-w-2xl text-base text-pretty">{text}</DialogDescription>
              </div>
              {step === REQUEST && <Request job={job} />}
              {step === DIAGNOSIS && <Diagnosis job={job} />}
              {step === TECHNICIAN && <Technicians job={job} />}
              {step === PART && <PartSource job={job} />}
              {step === VISIT && <Visit job={job} />}
              {step === ON_SITE && (
                <div className="grid gap-3">
                  {last === ON_SITE && (asked
                    ? <p role="status" className="flex items-center gap-3 rounded-lg bg-muted p-4"><Spinner /><span>Waiting for the answer in Telegram, <Bot username={asked} /></span></p>
                    : telegram && !telegram.chats && <p className="rounded-lg bg-muted p-4">Open <Bot username={telegram.username!} /> and press Start</p>)}
                  {(quote ? plan.parts.filter((p) => quote.lines.some((l) => l.kind === "part" && l.label === p.name)) : plan.parts).map((p, i) => (
                    <label key={p.ref} className={cn("flex items-center gap-4 rounded-lg border p-3 has-data-checked:border-foreground", rise)} style={after(i)}>
                      {!quote && <Checkbox checked={used.includes(p.ref)} onCheckedChange={(on) => setUsed(on ? [...used, p.ref] : used.filter((r) => r !== p.ref))} />}
                      <Picture part={p.ref} className="size-14 shrink-0" />
                      <span className="flex-1 font-medium">{p.name}<span className="block text-xs font-normal text-muted-foreground">{p.ref}</span></span>
                      <span className="tabular-nums">{eur(p.price)}</span>
                    </label>
                  ))}
                  {quote && !quote.lines.some((l) => l.kind === "part") && <p>No part was fitted.</p>}
                </div>
              )}
              {(step === QUOTE || step === INVOICE) && quote && (
                <div className={cn("grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_13rem] print:block", rise)}>
                  <CustomerDocument kind={step === INVOICE ? "invoice" : "quote"} job={job} quote={quote} reported={step === QUOTE && asked !== null} />
                  <div className="grid gap-5 max-lg:order-first lg:sticky lg:top-0 print:hidden">
                    {step === QUOTE && job.status === "quoted" && <NameForm key="approve" label="Checked at Brévane by" action="Approve the quote" busy={busy} onName={onApprove} />}
                    {step === QUOTE && job.status === "approved" && <NameForm key="sign" label="Customer's signature" action="Sign the quote" busy={busy} onName={onSign} />}
                    {step === INVOICE && <div><div className="text-sm text-muted-foreground">To pay</div><div className="text-3xl font-semibold tracking-tight tabular-nums">{eur(quote.totalInclVat)}</div></div>}
                    {step === INVOICE && <Button size="lg" onClick={() => print()}><Printer data-icon="inline-start" />Print or save PDF</Button>}
                    {step === QUOTE && <ul className="grid gap-2 text-xs text-muted-foreground max-lg:hidden">{quote.basis.map((b) => <li key={b}>{b}</li>)}</ul>}
                  </div>
                </div>
              )}
            </div>
            <dl key={`value-${step}`} className={cn("mt-auto grid overflow-hidden rounded-lg border sm:grid-cols-2 print:hidden", rise)} style={after(4)}>
              <div className="grid content-start gap-1.5 p-4 max-sm:border-b sm:border-r sm:p-5">
                <dt className="text-sm text-muted-foreground">Today at Brévane</dt>
                <dd className="text-pretty text-muted-foreground">{TODAY[step].text}<span className="mt-2 block text-xs">{TODAY[step].source}</span></dd>
              </div>
              <div className="grid content-start gap-1.5 bg-muted p-4 sm:p-5">
                <dt className="text-sm text-muted-foreground">With dispatch</dt>
                <dd className="text-lg leading-snug font-medium text-balance">{now}</dd>
              </div>
            </dl>
          </div>
          <footer className="flex items-center justify-end gap-3 border-t p-4 sm:px-8 print:hidden">
            {step > REQUEST && <Button size="lg" variant="ghost" className="mr-auto -ml-2.5" onClick={() => onStep(step - 1)}>Back</Button>}
            {step < VISIT && <Button size="lg" onClick={() => onStep(step + 1)}>Continue</Button>}
            {step === VISIT && (last === ON_SITE ? <Button size="lg" onClick={onDrive}><Van data-icon="inline-start" />Send the van</Button> : <Button size="lg" onClick={() => onStep(ON_SITE)}>Continue</Button>)}
            {step === ON_SITE && (last === ON_SITE ? (
              <>
                <Button size="lg" variant={telegram ? "outline" : "default"} disabled={busy} onClick={() => onVisited(used)}>Create the quote</Button>
                {telegram && telegram.chats > 0 && !asked && (
                  <Button size="lg" disabled={busy} onClick={onAsk}><Send data-icon="inline-start" /><span className="sm:hidden">Ask on Telegram</span><span className="max-sm:hidden">Ask the technician on Telegram</span></Button>
                )}
              </>
            ) : <Button size="lg" onClick={() => onStep(QUOTE)}>Continue</Button>)}
            {step === QUOTE && last === INVOICE && <Button size="lg" onClick={() => onStep(INVOICE)}>See the invoice</Button>}
            {step === INVOICE && <Button size="lg" variant="outline" onClick={onClose}>Close the case</Button>}
          </footer>
        </div>
      </DialogContent>
    </Dialog>
  );
}
