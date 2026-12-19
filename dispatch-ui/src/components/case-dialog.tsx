import { Check, Printer, Send, Truck as Van } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { at, Diagnosis, PartSource, Picture, Request, rise, type StepProps, Technicians, Visit } from "@/components/case-steps";
import { CustomerDocument } from "@/components/customer-document";
import { day, eur, type Evidence, http, type Job, type LiveStep, message, technicianOf, type Telegram } from "@/api";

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
const FROM = { van: "In the van", warehouse: "In the warehouse", order: "Ordered, simulated" };
const DECISION: Record<number, (props: StepProps) => React.ReactNode> = { [REQUEST]: Request, [DIAGNOSIS]: Diagnosis, [TECHNICIAN]: Technicians, [PART]: PartSource, [VISIT]: Visit };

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
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  useEffect(() => { http<Evidence>(`/api/jobs/${job.id}/evidence`).then(setEvidence, (e) => toast.error(message(e))); }, [job.id]);
  // a step plays once, when the person first reaches it
  const furthest = useRef(step - 1), play = step > furthest.current;
  useEffect(() => () => { furthest.current = Math.max(furthest.current, step); }, [step]);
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

  const source = kept[0]?.source;
  const title = [
    "A customer reports a breakdown",
    "What is most likely broken?",
    "Who should go?",
    "Where is the part?",
    "When can we be there?",
    last > ON_SITE ? "The repair is done" : `${name} is at the customer's`,
    job.status === "quoted" ? "The quote is ready to check" : job.status === "approved" ? "The customer can sign" : "The quote is signed",
    "The invoice is ready",
  ][step];
  const text = [
    "",
    "The customer's words and the machine, compared with Brévane's own repair history in Paris.",
    `${plan.technicians.length} technicians are at work at this agency on ${day(job.request.date)}. All are scored by the same rule.`,
    "The van first, then the agency warehouse, then the supplier.",
    "The slot on the schedule, or the technician's next free one once the part is there.",
    last > ON_SITE ? "The parts used are on the quote." : "Which parts were fitted? They go on the quote.",
    "Priced from the 2026 rate card, the parts catalogue and the machine's contract.",
    "Same lines as the signed quote. Nothing typed twice.",
  ][step];
  const now = [
    evidence?.history.total ? `The contract, the machine and its history are on one screen.` : "The contract and the machine are on one screen.",
    "The likely parts are known before anyone drives.",
    `All ${plan.technicians.length} compared by one written rule, with the reasons on screen.`,
    { van: "The part leaves with the technician.", warehouse: "The part is set aside before the van leaves.", order: "The part is ordered before the visit, not after it.", none: "Nothing to wait for." }[source ?? "none"],
    "The slot already allows for the part's arrival.",
    telegram ? "The technician taps the part on the phone. It is on the quote." : "Tick the parts fitted. The quote is written from that.",
    "The quote exists the moment the visit ends.",
    "The invoice exists the moment the customer signs.",
  ][step];
  // what each finished step decided, kept in view on the left
  const decided = [
    `${plan.machine.type} ${plan.machine.brand}`,
    kept[0]?.name ?? "No likely part",
    name,
    source ? FROM[source] : "No part",
    job.appointment && `${day(job.appointment.date)}, ${job.appointment.slot.split("-")[0]}`,
    quote && `${quote.lines.filter((l) => l.kind === "part").length} part fitted`.replace(/^(0|[2-9]|\d\d) part/, "$1 parts"),
    quote && eur(quote.totalInclVat),
    job.signedBy && `Signed by ${job.signedBy}`,
  ];
  const Step = DECISION[step], total = times.done;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[min(58rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-7xl md:flex-row print:static print:block print:h-auto print:max-w-none print:translate-none print:overflow-visible print:bg-transparent print:ring-0">
        <nav aria-label="Steps" className="shrink-0 border-b p-4 pr-12 md:flex md:w-68 md:flex-col md:border-r md:border-b-0 md:p-6 print:hidden">
          <div className="mb-5 max-md:hidden"><div className="text-base font-semibold">{plan.customer.name}</div><div className="text-muted-foreground tabular-nums">{job.id}</div></div>
          <ol className="flex gap-1 md:grid md:grid-cols-1">
            {STEPS.map((label, i) => {
              const done = i < step || (i <= last && i !== step && last > ON_SITE);
              return (
                <li key={label} className="flex-1">
                  <button disabled={i > last || (i > step && last === ON_SITE)} aria-current={i === step ? "step" : undefined} aria-label={label} onClick={() => onStep(i)}
                    className={cn("flex w-full items-start gap-3 rounded-md py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:px-2", i === step ? "md:bg-muted" : "enabled:hover:bg-muted/50 disabled:text-muted-foreground")}>
                    <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs tabular-nums max-md:h-1.5 max-md:w-full max-md:rounded-full max-md:border-0 max-md:bg-muted max-md:text-[0px]",
                      i === step && "border-primary bg-primary! text-primary-foreground", done && "border-emerald-500 bg-emerald-500! text-emerald-950")}>
                      {done ? <Check className="size-3.5 max-md:hidden" /> : i + 1}
                    </span>
                    <span className="min-w-0 max-md:hidden"><span className="block font-medium">{label}</span>{done && decided[i] && <span className="block truncate text-xs text-muted-foreground">{decided[i]}</span>}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {total !== undefined && (
            <p className="mt-auto pt-4 text-xs text-pretty text-muted-foreground max-md:hidden">These lookups take the server {total < 1000 ? `${Math.max(1, Math.round(total))} ms` : `${(total / 1000).toFixed(1)} s`}. They play slowly here so you can check each one.</p>
          )}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col print:block">
          <div ref={body} className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-5 text-base sm:p-8 print:block print:overflow-visible print:p-0">
            <div key={step} className={cn("grid grid-cols-1 gap-7", !play && "**:animate-none")}>
              <div className="grid gap-1.5 pr-8 print:hidden">
                <div className="text-muted-foreground md:hidden">{STEPS[step]}</div>
                <DialogTitle className="text-xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl">{title}</DialogTitle>
                <DialogDescription className={cn("max-w-2xl text-base text-pretty", !text && "sr-only")}>{text || plan.customer.name}</DialogDescription>
              </div>
              {Step && <Step job={job} evidence={evidence} play={play} />}
              {step === ON_SITE && (
                <div className="grid gap-3">
                  {last === ON_SITE && (asked
                    ? <p role="status" className="flex items-center gap-3 rounded-lg bg-muted p-4"><Spinner /><span>Waiting for the answer in Telegram, <Bot username={asked} /></span></p>
                    : telegram && !telegram.chats && <p className="rounded-lg bg-muted p-4">Open <Bot username={telegram.username!} /> and press Start</p>)}
                  {(quote ? plan.parts.filter((p) => quote.lines.some((l) => l.kind === "part" && l.label === p.name)) : plan.parts).map((p, i) => (
                    <label key={p.ref} className={cn("flex items-center gap-4 rounded-lg border p-3 has-data-checked:border-foreground", rise)} style={at(0.2 + i * 0.2)}>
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
                  <CustomerDocument kind={step === INVOICE ? "invoice" : "quote"} job={job} quote={quote} evidence={evidence} reported={step === QUOTE && asked !== null} />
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
            <dl key={`value-${step}`} className={cn("mt-auto grid shrink-0 overflow-hidden rounded-lg border sm:grid-cols-2 print:hidden", play && rise)} style={at(0.6)}>
              <div className="grid content-start gap-1.5 p-4 max-sm:border-b sm:border-r sm:p-5">
                <dt className="text-sm text-muted-foreground">Today at Brévane</dt>
                <dd className="text-pretty text-muted-foreground">{TODAY[step].text}<span className="mt-2 block text-xs">{TODAY[step].source}</span></dd>
              </div>
              <div className="grid content-start gap-1.5 bg-emerald-500/10 p-4 sm:p-5">
                <dt className="text-sm text-emerald-400">With dispatch</dt>
                <dd className="text-lg leading-snug font-medium text-balance">{now}</dd>
              </div>
            </dl>
          </div>
          <footer className="flex flex-wrap items-center justify-end gap-3 border-t p-4 sm:px-8 print:hidden">
            {step > REQUEST && <Button size="lg" variant="ghost" className="mr-auto -ml-2.5" onClick={() => onStep(step - 1)}>Back</Button>}
            {step < VISIT && <Button size="lg" onClick={() => onStep(step + 1)}>Continue</Button>}
            {step === VISIT && (last === ON_SITE ? <Button size="lg" onClick={onDrive}><Van data-icon="inline-start" />Send the van</Button> : <Button size="lg" onClick={() => onStep(ON_SITE)}>Continue</Button>)}
            {step === ON_SITE && (last === ON_SITE ? (
              <>
                <Button size="lg" variant={telegram ? "outline" : "default"} disabled={busy} onClick={() => onVisited(used)}>Create the quote</Button>
                {telegram && telegram.chats > 0 && !asked && (
                  <Button size="lg" className="max-sm:order-first max-sm:w-full" disabled={busy} onClick={onAsk}><Send data-icon="inline-start" />Ask the technician on Telegram</Button>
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
