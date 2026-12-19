import { Check, ChevronRight, Printer, Send, Truck } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CityWindow } from "@/components/city-view";
import { CustomerDocument } from "@/components/customer-document";
import { QuoteLines } from "@/components/job-detail";
import { Customer, Diagnosis, PartSource, PRIORITY, Technicians, Visit, weekday } from "@/components/report-tabs";
import { day, eur, type Evidence, http, type Job, message, technicianOf, type Telegram } from "@/api";

export type ReportTab = "overview" | "customer" | "diagnosis" | "technician" | "visit" | "quote";
const STATUS = { scheduled: "Visit planned", quoted: "Quote to approve", approved: "Quote to sign", signed: "Signed" };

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
    const check = () => http<Telegram>("/api/telegram").then((t) => { if (!gone) setTelegram(t); }, () => {})
      .then(() => { if (!gone && again) timer = window.setTimeout(check, 2000); });
    check();
    return () => { gone = true; clearTimeout(timer); };
  }, [again]);
  return telegram?.configured && telegram.username ? telegram : null;
}

const Bot = ({ username }: { username: string }) => (
  <a href={`https://t.me/${username}`} target="_blank" rel="noopener" className="font-medium underline underline-offset-4">@{username}</a>
);

type LiveProps = { job: Job; evidence: Evidence | null; busy: boolean; live: boolean; van: "driving" | "arrived" | null; // null: this page did not see it leave
  onTab(tab: ReportTab): void; onAsk(): void };

// The request as it happens: the van, the quote when the technician's phone has answered, and every step so far.
function Overview({ job, evidence, busy, live, van, onTab, onAsk }: LiveProps) {
  const { plan, quote } = job, visit = job.appointment, part = plan.parts.find((p) => plan.partRefs.includes(p.ref));
  const place = plan.technicians.findIndex((t) => t.id === technicianOf(job)), technician = plan.technicians[place];
  const order = job.orders.find((o) => o.ref === part?.ref), similar = evidence?.similar;
  const telegram = useTelegram(!quote), has = (step: string) => job.timeline.some((t) => t.step === step), asked = has("asked"), sent = has("sent");
  const fitted = quote?.lines.filter((l) => l.kind === "part").map((l) => l.label).join(", ");
  const stock = { van: "already in the van", warehouse: "reserved in the agency warehouse", order: `on order, expected ${order && day(order.expectedDate)} (simulated order)` };
  const bot = telegram && <Bot username={telegram.username!} />;
  const driving = van === "driving", there = van ? "At the customer's" : "Not asked yet";
  const waiting: [ReactNode, ReactNode] = driving ? ["On the way", `${technician.name} is driving to ${plan.customer.name}.`]
    : asked ? ["Asked on Telegram", <>Which part was fitted? Waiting for the answer in {bot ?? "the bot"}.</>]
    : !telegram ? [there, "Telegram is not connected, so the technician cannot be asked."]
    : telegram.chats ? [there, "The technician names the part fitted on Telegram."]
    : [there, <>Open {bot} and press Start to receive the question.</>];
  const rows: { tab?: ReportTab; label: string; answer: ReactNode; why: ReactNode; state?: "now" | "later" }[] = [
    { tab: "customer", label: "Request", answer: <span lang="fr">« {job.text} »</span>, why: `${plan.machine.type} ${plan.machine.brand}, ${plan.machine.location}` },
    { tab: "diagnosis", label: "Likely part", answer: part ? part.name : "No part is likely enough to send",
      why: !similar ? <Skeleton className="h-5 w-64" /> : part && `${Math.round(part.probability * 100)}% likely. ${similar.similar ? `This kind of part fixed ${similar.fitted[part.ref]} of ${similar.similar} past repairs with the same fault.` : "No past repair has the same fault."}` },
    { tab: "technician", label: "Technician", answer: technician.name, why: `${place ? `Number ${place + 1}` : "Best score"} of ${plan.technicians.length}. ${technician.reasons.map((r, i) => (i ? r[0].toLowerCase() + r.slice(1) : r)).join(", ")}.` },
    { tab: "visit", label: "Visit", answer: visit ? `${weekday(visit.date)}, ${visit.slot.replace("-", " – ")}` : "Not planned", why: part ? `The part is ${stock[part.source]}.` : "No part to wait for." },
    quote ? { label: "On site", answer: fitted || "No part fitted", why: sent ? "The technician answered on Telegram." : "Recorded by a connected agent." }
      : { label: "On site", answer: waiting[0], why: waiting[1], state: "now" },
    { tab: "quote", label: "Quote", state: !quote ? "later" : job.status === "signed" ? undefined : "now",
      answer: { scheduled: "Not written yet", quoted: "Waits for approval", approved: "Waits for the customer's signature", signed: "Signed" }[job.status],
      why: { scheduled: "It is written from the technician's answer.", quoted: sent ? "Sent to the technician on Telegram." : "Written from the part fitted.", approved: `Approved by ${job.approvedBy}.`, signed: `Signed by ${job.signedBy}. The invoice is ready.` }[job.status] },
  ];
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      {live && (
        <div className="relative h-64 overflow-hidden rounded-xl border bg-black sm:h-full sm:min-h-72">
          <CityWindow />
          <div role="status" className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-lg bg-background/85 px-4 py-2.5 text-sm font-medium">
            {driving ? <Spinner /> : quote || van ? <Check className="size-4 text-emerald-400" /> : <Truck className="size-4" />}
            {driving ? `${technician.name} is driving to ${plan.customer.name}` : quote ? "The visit is over" : van ? `${technician.name} is at ${plan.customer.name}` : `${technician.name}'s van`}
          </div>
        </div>
      )}
      <section className={cn("flex flex-col rounded-xl border p-4 sm:min-h-72", !live && "lg:col-start-2 lg:row-start-1")}>
        <h3 className="text-lg font-semibold tracking-tight">Quote</h3>
        {quote ? (
          <>
            <p className="mb-3 text-sm text-muted-foreground">{sent ? "Sent to the technician on Telegram" : "Written from the part fitted"}</p>
            <QuoteLines quote={quote} />
            <Button size="lg" className="mt-auto" variant={job.status === "signed" ? "outline" : "default"} onClick={() => onTab("quote")}>
              {{ scheduled: "", quoted: "Check and approve", approved: "Sign", signed: "See the invoice" }[job.status]}
            </Button>
          </>
        ) : <Empty className="p-0"><EmptyHeader><EmptyTitle>No quote yet</EmptyTitle><EmptyDescription>It appears here when the technician answers on Telegram.</EmptyDescription></EmptyHeader></Empty>}
      </section>
      <ol className={cn("divide-y rounded-xl border", live ? "lg:col-span-2" : "lg:col-start-1 lg:row-start-1")}>
        {rows.map(({ tab, label, answer, why, state }) => {
          const content = (
            <>
              <span className={cn("grid size-6 place-items-center rounded-full max-sm:row-span-3 max-sm:self-start", state ? "border" : "bg-emerald-500 text-emerald-950")}>
                {state === "now" ? <Spinner className="size-3.5" /> : state ? null : <Check className="size-3.5" />}
              </span>
              <span className="text-sm text-muted-foreground">{label}</span>
              <span className="min-w-0"><span className={cn("block font-semibold text-balance", state === "later" && "text-muted-foreground")}>{answer}</span><span className="block text-sm text-pretty text-muted-foreground">{why}</span></span>
            </>
          );
          const row = "grid w-full grid-cols-[auto_1fr] items-center gap-x-4 px-4 py-2 text-left max-sm:py-3 sm:grid-cols-[auto_6rem_1fr_auto] sm:px-5";
          return (
            <li key={label}>
              {tab
                ? <button onClick={() => onTab(tab)} className={cn(row, "outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50")}>{content}<ChevronRight className="size-5 text-muted-foreground max-sm:hidden" /></button>
                : <div className={row}>{content}
                    {!quote && !driving && !asked && Boolean(telegram?.chats) && <Button className="max-sm:col-start-2 max-sm:mt-2 max-sm:w-fit" disabled={busy} onClick={onAsk}><Send data-icon="inline-start" />Ask on Telegram</Button>}
                  </div>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

type QuoteProps = { job: Job; evidence: Evidence | null; busy: boolean; onApprove(name: string): void; onSign(name: string): void };

function QuoteTab({ job, evidence, busy, onApprove, onSign }: QuoteProps) {
  const { quote } = job, signed = job.status === "signed";
  const status = useRef(job.status);
  useEffect(() => { // show the signature as it lands on the paper; on a narrow screen the customer's form comes first
    if (status.current !== job.status && (signed || (job.status === "approved" && innerWidth >= 1024))) document.getElementById("paper")?.scrollIntoView({ block: "end", behavior: "smooth" });
    status.current = job.status;
  }, [job.status]);
  if (!quote) return <Empty className="min-h-80"><EmptyHeader><EmptyTitle>No quote yet</EmptyTitle><EmptyDescription>It appears here when the technician answers on Telegram.</EmptyDescription></EmptyHeader></Empty>;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_16rem] print:block">
      <CustomerDocument kind={signed ? "invoice" : "quote"} job={job} quote={quote} evidence={evidence} reported={!signed && job.timeline.some((t) => t.step === "sent")} />
      <div className="grid gap-5 max-lg:order-first lg:sticky lg:top-0 print:hidden">
        <div><div className="text-sm text-muted-foreground">{signed ? "To pay" : "Total with VAT"}</div><div className="text-3xl font-semibold tracking-tight tabular-nums">{eur(quote.totalInclVat)}</div></div>
        {job.status === "quoted" && <NameForm key="approve" label="Checked at Brévane by" action="Approve the quote" busy={busy} onName={onApprove} />}
        {job.status === "approved" && <NameForm key="sign" label="Customer's signature" action="Sign the quote" busy={busy} onName={onSign} />}
        {signed && <Button size="lg" onClick={() => print()}><Printer data-icon="inline-start" />Print or save PDF</Button>}
        <ul className="grid gap-2 text-xs text-muted-foreground max-lg:hidden">{quote.basis.map((b) => <li key={b}>{b}</li>)}</ul>
      </div>
    </div>
  );
}

type Props = Omit<LiveProps & QuoteProps, "evidence"> & { tab: ReportTab; onClose(): void };

export function RequestReport({ job, tab, busy, live, van, onTab, onClose, onAsk, onApprove, onSign }: Props) {
  const { customer, machine } = job.plan, [target, , color] = PRIORITY[job.request.priority];
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  useEffect(() => { http<Evidence>(`/api/jobs/${job.id}/evidence`).then(setEvidence, (e) => toast.error(message(e))); }, [job.id]);
  const records = { job, evidence };
  const tabs: [ReportTab, string, ReactNode][] = [
    ["overview", "Overview", <Overview {...records} {...{ busy, live, van, onTab, onAsk }} />],
    ["customer", "Customer", <Customer {...records} />],
    ["diagnosis", "Diagnosis", <Diagnosis {...records} />],
    ["technician", "Technician", <Technicians {...records} />],
    ["visit", "Visit", <><Visit {...records} /><PartSource {...records} /></>],
    ["quote", job.status === "signed" ? "Invoice" : "Quote", <QuoteTab {...records} {...{ busy, onApprove, onSign }} />],
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[min(58rem,calc(100dvh-2rem))] flex-col overflow-hidden p-0 sm:max-w-6xl print:static print:block print:h-auto print:max-w-none print:translate-none print:overflow-visible print:bg-transparent print:ring-0">
        <Tabs value={tab} onValueChange={(value) => onTab(value as ReportTab)} className="min-h-0 flex-1 gap-0 print:block">
          <header className="grid gap-4 border-b p-5 sm:px-8 sm:pt-7 print:hidden">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pr-8">
              <DialogTitle className="text-2xl leading-tight font-semibold tracking-tight text-balance">{customer.name}</DialogTitle>
              <Badge className={cn("h-6", color)}>{job.request.priority}, {target.toLowerCase()}</Badge>
              <Badge variant="outline" className="h-6">{STATUS[job.status]}</Badge>
              <DialogDescription className="w-full tabular-nums">{job.id}, {machine.type} {machine.brand}, {customer.postcode} {customer.city}</DialogDescription>
            </div>
            <TabsList className="max-sm:grid max-sm:h-auto! max-sm:w-full max-sm:grid-cols-3 sm:h-10!">
              {tabs.map(([value, label]) => <TabsTrigger key={value} value={value} className="max-sm:h-8 sm:px-4">{label}</TabsTrigger>)}
            </TabsList>
          </header>
          {tabs.map(([value, , content]) => (
            <TabsContent key={value} value={value} className="grid min-h-0 grid-cols-1 content-start gap-7 overflow-y-auto p-5 text-base sm:p-8 print:block print:overflow-visible print:p-0">{content}</TabsContent>
          ))}
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
