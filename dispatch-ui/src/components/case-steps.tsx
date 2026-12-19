import { ArrowRight, Check, Minus, PackageCheck, Phone, Truck as Van, Warehouse, Wrench } from "lucide-react";
import { type CSSProperties, type ReactNode, useContext, useEffect, useState } from "react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { siret } from "@/components/customer-document";
import { PartPictures } from "@/components/part-picture";
import { day, eur, type Evidence, type Job, type PastVisit, type Source, technicianOf } from "@/api";

// Things appear in the order the decision uses them. A step seen before shows at once: its parent carries `animate-none`.
export const rise = "animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-500 motion-reduce:animate-none";
export const at = (seconds: number): CSSProperties => ({ animationDelay: `${seconds}s` });
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

const number = new Intl.NumberFormat("en-GB");
const fullDay = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const weekday = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const GOOD = "border-emerald-500/60 bg-emerald-500/10", SOLID = "bg-emerald-500 text-emerald-950";

/** 0 to 1 over `seconds`, starting after `delay`. */
function useProgress(seconds: number, delay: number, play: boolean) {
  const [value, setValue] = useState(play && !calm ? 0 : 1);
  useEffect(() => {
    if (!play || calm) return;
    const start = performance.now() + delay * 1000;
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, Math.max(0, (now - start) / 1000 / seconds));
      setValue(t);
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, []); // eslint-disable-line -- plays once, when the step opens
  return value;
}

export function Picture({ part, className }: { part: string; className?: string }) {
  const src = useContext(PartPictures)(part);
  return src ? <img src={src} alt="" className={cn("rounded-lg object-cover", className)} />
    : <span className={cn("grid place-items-center rounded-lg bg-muted text-muted-foreground", className)}><Wrench className="size-1/3" /></span>;
}

function Heading({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  return <h3 className={cn("text-lg font-semibold tracking-tight", rise)} style={at(delay)}>{children}</h3>;
}

const OUTCOME: Record<string, [string, string]> = {
  "resolu": ["Repaired", "bg-emerald-500/15 text-emerald-400"],
  "piece a commander": ["Part missing", "bg-amber-500/15 text-amber-400"],
  "non resolu": ["Not repaired", "bg-red-500/15 text-red-400"],
  "devis a faire": ["Quote to write", "bg-sky-500/15 text-sky-400"],
};
function Outcome({ visit }: { visit: PastVisit }) {
  if (!visit.repair && visit.outcome === "resolu") return <Badge variant="secondary">Done</Badge>; // a leak check or a yearly service
  const known = OUTCOME[visit.outcome.replaceAll("_", " ")];
  return known ? <Badge className={known[1]}>{known[0]}</Badge> : null;
}

export type StepProps = { job: Job; evidence: Evidence | null; play: boolean };

// ---------- 1. Request ----------
const PRIORITY = {
  P1: ["Same day", "Goods are losing their cold, or the kitchen is down", "bg-red-500 text-white"],
  P2: ["Within 24 hours", "The fault disrupts the work", "bg-amber-400 text-amber-950"],
  P3: ["Not urgent", "", "bg-muted text-foreground"],
};
const CHANNEL: Record<string, string> = { telephone: "by phone", email: "by email", whatsapp: "on WhatsApp", portail: "on the customer portal" };

function source(job: Job, evidence: Evidence | null) {
  if (job.source === "manual") return "Entered on this page or by a connected agent.";
  if (job.source === "api") return "Sent by another system or agent.";
  const call = evidence?.call;
  return `Breakdown on Brévane's schedule for ${day(job.request.date)}.${call
    ? ` The schedule holds no description, so these are the words of the last recorded call, ${fullDay(call.called.slice(0, 10))} at ${call.called.slice(11, 16)}${CHANNEL[call.channel] ? ` ${CHANNEL[call.channel]}` : ""}.` : ""}`;
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return children ? <div className="flex justify-between gap-6 py-2"><dt className="text-muted-foreground">{label}</dt><dd className="text-right font-medium tabular-nums">{children}</dd></div> : null;
}
// The metal plate on the machine
function PlateLine({ label, children }: { label: string; children: ReactNode }) {
  return children ? <div className="flex justify-between gap-6 border-b border-neutral-400/60 py-1.5 last:border-0"><dt className="text-neutral-600">{label}</dt><dd className="text-right font-semibold">{children}</dd></div> : null;
}

export function Request({ job, evidence, play }: StepProps) {
  const { customer, machine, quote } = job.plan, [target, why, color] = PRIORITY[job.request.priority];
  const typed = useProgress(Math.min(2.2, job.text.length * 0.035), 0.5, play), shown = Math.round(job.text.length * typed);
  const file = evidence?.customer, plate = evidence?.machine, history = evidence?.history, then = play ? 2.4 : 0;
  const who = file?.contact || customer.name;
  return (
    <>
      <div className={cn("grid gap-4 rounded-xl border-2 p-5 sm:p-6", rise)}>
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid size-11 place-items-center rounded-full bg-primary font-semibold text-primary-foreground">{who.split(" ").slice(0, 2).map((w) => w[0]).join("")}</span>
          <div className="mr-auto">
            <div className="font-semibold">{who}</div>
            <div className="flex items-center gap-1.5 text-sm text-muted-foreground">{file?.phone ? <><Phone className="size-3.5" />{file.phone}</> : customer.name}</div>
          </div>
          <div className="text-right max-sm:w-full max-sm:text-left">
            <Badge className={cn("h-7 px-3 text-sm font-semibold", color)}>{job.request.priority}, {target.toLowerCase()}</Badge>
            {why && <div className="mt-1 text-sm text-muted-foreground">{why}</div>}
          </div>
        </div>
        <blockquote lang="fr" aria-label={job.text} className="text-3xl leading-tight font-semibold text-balance sm:text-4xl">
          « {job.text.slice(0, shown)}<span className={cn("text-transparent", typed < 1 && "select-none")}>{job.text.slice(shown)}</span> »
        </blockquote>
        <p className="text-sm text-muted-foreground">{evidence ? source(job, evidence) : " "}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section className={cn("rounded-xl border p-5", rise)} style={at(then)}>
          <h3 className="mb-2 text-lg font-semibold tracking-tight">{customer.name}</h3>
          <dl className="divide-y text-sm">
            <Line label="Address">{file?.address && <>{file.address}<br /></>}{customer.postcode} {customer.city}</Line>
            <Line label="Business">{file?.segment}</Line>
            <Line label="SIRET">{file?.siret && siret(file.siret)}</Line>
            <Line label="Customer since">{file?.since && fullDay(file.since)}</Line>
            <Line label="Contract">{quote.basis[0]}</Line>
          </dl>
        </section>
        <section className={cn("relative rounded-xl bg-linear-to-br from-neutral-200 via-neutral-300 to-neutral-200 p-5 px-8 text-neutral-900 shadow-inner", rise)} style={at(then + 0.3)}>
          {["top-2.5 left-2.5", "top-2.5 right-2.5", "bottom-2.5 left-2.5", "right-2.5 bottom-2.5"].map((corner) => <i key={corner} aria-hidden className={cn("absolute size-2.5 rounded-full bg-neutral-500 shadow-inner", corner)} />)}
          <div className="flex items-baseline justify-between gap-4"><h3 className="text-xl font-bold tracking-wide uppercase">{machine.brand}</h3><span className="text-sm">{machine.type}</span></div>
          <dl className="mt-2 font-mono text-[13px]">
            <PlateLine label="Model">{machine.model}</PlateLine>
            <PlateLine label="Serial no.">{plate?.serial}</PlateLine>
            <PlateLine label="Installed">{plate?.installed && fullDay(plate.installed)}</PlateLine>
            <PlateLine label="Refrigerant">{plate?.refrigerant && `${plate.refrigerant}, ${plate.chargeKg} kg`}</PlateLine>
            <PlateLine label="Last leak check">{plate?.leakCheck && fullDay(plate.leakCheck)}</PlateLine>
            <PlateLine label="Where">{machine.location}</PlateLine>
          </dl>
        </section>
      </div>
      {!evidence && <Skeleton className="h-40" />}
      {history && history.total > 0 && (
        <section className="grid gap-3">
          <Heading delay={then + 0.7}>{history.total === 1 ? "One past visit" : `${history.total} past visits`} to this {history.of}</Heading>
          <ol className="grid gap-2">
            {history.visits.map((v, i) => (
              <li key={v.id} className={cn("grid gap-x-5 gap-y-1 rounded-lg border p-4 text-sm sm:grid-cols-[7rem_1fr_auto]", rise)} style={at(then + 0.9 + i * 0.25)}>
                <div className="tabular-nums"><div className="font-medium">{fullDay(v.date)}</div><div className="text-xs text-muted-foreground">{v.id}</div></div>
                <div lang="fr">{v.words && <div className="font-medium">« {v.words} »</div>}<div className="text-muted-foreground">{v.report}</div>
                  {v.technician && <div className="mt-1 text-xs text-muted-foreground">{v.technician}{v.minutes !== null && `, ${v.minutes} min`}</div>}</div>
                <div><Outcome visit={v} /></div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

// ---------- 2. Diagnosis ----------
function Count({ value, label, delay, play, strong }: { value: number; label: string; delay: number; play: boolean; strong?: boolean }) {
  const t = useProgress(0.9, delay, play);
  return (
    <div className={cn("rounded-xl border p-4 max-sm:flex max-sm:items-center max-sm:gap-4 max-sm:py-3 sm:p-5", strong && GOOD, rise)} style={at(delay)}>
      <div className="text-3xl font-semibold tracking-tight tabular-nums max-sm:min-w-20 sm:text-5xl">{number.format(Math.round(value * (1 - (1 - t) ** 3)))}</div>
      <div className="text-sm text-balance text-muted-foreground sm:mt-1">{label}</div>
    </div>
  );
}

export function Diagnosis({ job, evidence, play }: StepProps) {
  if (!evidence) return <Skeleton className="h-96" />;
  const { similar } = evidence, { machine, parts, partRefs } = job.plan;
  const rows = similar.examples.slice(0, 4), answer = 3.1 + rows.length * 0.45;
  return (
    <>
      <div className="grid items-stretch gap-2 sm:grid-cols-3 sm:gap-4">
        <Count value={similar.repairs} label="past repairs with the part that fixed them" delay={0} play={play} />
        <Count value={similar.sameType} label={`on the same kind of machine: ${machine.type}`} delay={1} play={play} />
        <Count value={similar.similar} label="with the same fault" delay={2} play={play} strong />
      </div>
      <div className={cn("grid items-start gap-6", rows.length > 0 && "lg:grid-cols-[minmax(0,1fr)_23rem]")}>
        {rows.length > 0 && (
          <section className="grid gap-3">
            <Heading delay={2.8}>What fixed it last time</Heading>
            <ol className="grid gap-2 text-sm">
              {rows.map((v, i) => (
                <li key={v.id} className={cn("grid gap-1 rounded-lg border px-4 py-3", rise)} style={at(3.1 + i * 0.45)}>
                  <div className="flex justify-between gap-4"><span lang="fr" className="font-medium">« {v.words} »</span><span className="shrink-0 text-muted-foreground tabular-nums">{fullDay(v.date)}</span></div>
                  <div className="flex flex-wrap items-center justify-between gap-x-4">
                    <span className="flex items-center gap-2 font-medium text-emerald-400"><ArrowRight className="size-4 shrink-0" />{v.parts.join(", ")}</span>
                    <span className="text-xs text-muted-foreground">{v.customer}, {v.brand}</span>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}
        <section className="grid gap-3">
          <Heading delay={answer}>The model's answer for this machine</Heading>
          {parts.map((p, i) => {
            const kept = partRefs.includes(p.ref);
            return (
              <div key={p.ref} className={cn("flex items-center gap-4 rounded-xl border p-3", kept && GOOD, rise)} style={at(answer + 0.2 + i * 0.3)}>
                <Picture part={p.ref} className={cn("shrink-0", kept ? "size-24" : "size-16")} />
                <div className="min-w-0 flex-1">
                  <div className={cn("font-semibold tracking-tight tabular-nums", kept ? "text-4xl" : "text-2xl text-muted-foreground")}>{Math.round(p.probability * 100)}%</div>
                  <div className="font-medium text-balance">{p.name}</div>
                  <div className="text-xs text-muted-foreground tabular-nums">{similar.similar > 0 ? `This kind of part fixed ${similar.fitted[p.ref]} of the ${similar.similar}` : p.ref}</div>
                </div>
                {kept && <span className={cn("grid size-7 shrink-0 place-items-center self-start rounded-full", SOLID)}><Check className="size-4" /></span>}
              </div>
            );
          })}
        </section>
      </div>
    </>
  );
}

// ---------- 3. Technician ----------
const POINTS = [["part", "Part in van", "bg-emerald-500", 30], ["experience", "Experience", "bg-sky-500", 30], ["distance", "Distance", "bg-violet-500", 25], ["load", "Free time", "bg-amber-400", 15]] as const;

export function Technicians({ job }: StepProps) {
  const { technicians, partRefs, customer } = job.plan, chosen = technicianOf(job);
  return (
    <>
      <div className={cn("flex flex-wrap gap-x-6 gap-y-2 text-sm", rise)}>
        {POINTS.map(([key, label, color, most]) => <span key={key} className="flex items-center gap-2"><i aria-hidden className={cn("size-3 rounded-sm", color)} />{label}, up to {most}</span>)}
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-0">Technician</TableHead>
            {partRefs.length > 0 && <TableHead className="max-sm:hidden">Part in van</TableHead>}
            <TableHead className="text-right max-sm:hidden">{customer.agency === "lyon" ? "Past repairs" : "Similar jobs"}</TableHead>
            <TableHead className="text-right max-sm:hidden">Distance</TableHead>
            <TableHead className="text-right max-sm:hidden">Jobs that day</TableHead>
            <TableHead className="w-[38%] pr-3">Score out of 100</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {technicians.filter((t, i) => i < 6 || t.id === chosen).map((t, i) => {
            const kept = t.id === chosen;
            return (
              <TableRow key={t.id} className={cn("h-16 text-base tabular-nums", kept ? "bg-emerald-500/10 font-medium hover:bg-emerald-500/10" : "text-muted-foreground", rise)} style={at(0.5 + i * 0.3)}>
                <TableCell className="pl-3 whitespace-normal">{t.name}<div className="text-xs font-normal text-muted-foreground">{t.level}</div></TableCell>
                {partRefs.length > 0 && <TableCell className="max-sm:hidden">{t.partsInVan.length ? <Check aria-label="Yes" className="size-5 text-emerald-400" /> : <Minus aria-label="No" className="size-5" />}</TableCell>}
                <TableCell className="text-right max-sm:hidden">{t.typeExperience}</TableCell>
                <TableCell className="text-right max-sm:hidden">{t.distanceKm === null ? "unknown" : t.distanceKm ? `${t.distanceKm} km` : "same area"}</TableCell>
                <TableCell className="text-right max-sm:hidden">{t.jobsThatDay}</TableCell>
                <TableCell className="pr-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-3.5 flex-1 overflow-hidden rounded-full bg-muted">
                      {POINTS.map(([key, , color]) => <i key={key} className={cn(color, !kept && "opacity-45")} style={{ width: `${t.points[key]}%` }} />)}
                    </div>
                    <span className={cn("w-9 text-right", kept && "text-2xl font-semibold")}>{t.score}</span>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </>
  );
}

// ---------- 4. Part ----------
export function PartSource({ job }: StepProps) {
  return job.plan.parts.filter((p) => job.plan.partRefs.includes(p.ref)).map((p) => {
    const order = job.orders.find((o) => o.ref === p.ref), used = (["van", "warehouse", "order"] as Source[]).indexOf(p.source);
    const places = [
      { icon: Van, title: `${job.plan.technicians.find((t) => t.id === technicianOf(job))!.name}'s van`, stock: p.inVan },
      { icon: Warehouse, title: `Agency warehouse, ${job.plan.customer.agency === "idf" ? "Gennevilliers" : "Vénissieux"}`, stock: p.inWarehouse },
      { icon: PackageCheck, title: "Supplier", stock: null },
    ];
    return (
      <div key={p.ref} className="grid gap-6">
        <div className={cn("flex items-center gap-5", rise)}>
          <Picture part={p.ref} className="size-28" />
          <div><div className="text-2xl font-semibold tracking-tight text-balance">{p.name}</div><div className="text-muted-foreground tabular-nums">{p.ref}, {eur(p.price)}</div></div>
        </div>
        <ol className="grid gap-4 md:grid-cols-3">
          {places.map(({ icon: Icon, title, stock }, i) => (
            <li key={title} className={cn("grid content-between gap-6 rounded-xl border p-5", i === used ? GOOD : "text-muted-foreground", i > used && "border-dashed", rise)} style={at(0.5 + i * 0.7)}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 font-medium text-balance"><Icon className="size-6 shrink-0" />{title}</div>
                {i === used && <Badge className={cn("h-6", SOLID)}>{order ? "Ordered" : "Reserved"}</Badge>}
              </div>
              {i > used ? <div>Not needed</div>
                : stock === null ? <div><div className="text-2xl font-semibold tracking-tight">{day(order!.expectedDate)}</div><div className="text-sm">Expected delivery. Order {order!.id} is simulated: there is no supplier system in the data.</div></div>
                : i === used ? <div><div className="flex items-center gap-3 text-4xl font-semibold tabular-nums">{stock}<ArrowRight className="size-6 text-emerald-400" />{stock - 1}</div>
                    <div className="text-sm">in stock, before and after this job{p.reorder && `. Below the reorder level of ${p.reorderLevel}`}</div></div>
                : <div><div className="text-4xl font-semibold tabular-nums">0</div><div className="text-sm">in stock</div></div>}
            </li>
          ))}
        </ol>
      </div>
    );
  });
}

// ---------- 5. Visit ----------
const FIRST = 8, LAST = 18; // hours shown
const hour = (text: string) => { const [h, m] = text.split(":").map(Number); return h + m / 60; };

export function Visit({ job, evidence }: StepProps) {
  const visit = job.appointment!, jobs = evidence?.day ?? [];
  const x = (h: number) => `${(Math.min(LAST, Math.max(FIRST, h)) - FIRST) / (LAST - FIRST) * 100}%`;
  return (
    <>
      <div className={cn("flex flex-wrap items-end justify-between gap-x-8 gap-y-2", rise)}>
        <div className="text-4xl font-semibold tracking-tight sm:text-5xl">{weekday(visit.date)}</div>
        <div className="text-3xl font-semibold tracking-tight text-emerald-400 tabular-nums">{visit.slot.replace("-", " – ")}</div>
      </div>
      <section className="grid gap-3">
        <Heading delay={0.4}>{visit.technicianName}'s day</Heading>
        {!evidence ? <Skeleton className="h-40" /> : (
          <div className={cn("rounded-xl border p-4 sm:p-5", rise)} style={at(0.6)}>
            <div className="sm:pl-64"><div className="relative h-6 text-xs text-muted-foreground tabular-nums">
              {[8, 10, 12, 14, 16].map((h) => <span key={h} className="absolute" style={{ left: x(h) }}>{h}:00</span>)}
            </div></div>
            <ol className="grid gap-3">
              {jobs.map((j, i) => {
                const [start, end] = j.slot.split("-").map(hour);
                return (
                  <li key={i} className={cn("grid items-center gap-x-4 gap-y-1.5 sm:grid-cols-[15rem_1fr]", rise)} style={at(j.thisJob ? 1.1 + jobs.length * 0.3 : 0.9 + i * 0.3)}>
                    <div className={cn("min-w-0 text-sm", !j.thisJob && "text-muted-foreground")}>
                      <div className="truncate font-semibold">{j.customer ?? "Visit"}</div>
                      <div className="truncate text-xs text-muted-foreground tabular-nums">{j.machine && `${j.machine}, `}{j.postcode}</div>
                    </div>
                    <div className="h-11 rounded-lg bg-muted/40">
                      <div className={cn("flex h-full items-center rounded-lg px-2 text-xs font-medium whitespace-nowrap tabular-nums sm:px-3 sm:text-sm", j.thisJob ? SOLID : "bg-muted-foreground/30")} style={{ marginLeft: x(start), width: `${(end - start) / (LAST - FIRST) * 100}%` }}>
                        <span className="max-sm:hidden">{j.slot.replace("-", " – ")}</span><span className="sm:hidden">{j.slot.split("-")[0]}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </section>
      <div className={cn("grid gap-x-8 gap-y-3 sm:grid-cols-3", rise)} style={at(1.4 + jobs.length * 0.3)}>
        <div><div className="text-sm text-muted-foreground">Expected work</div><div className="text-xl font-semibold">{visit.estimatedMinutes} min</div></div>
        <div><div className="text-sm text-muted-foreground">Part</div><div className="text-xl font-semibold">{visit.waitsForOrder ? `Arrives ${day(job.orders.map((o) => o.expectedDate).sort().at(-1)!)}` : "Ready"}</div></div>
        <div><div className="text-sm text-muted-foreground">Other visits that day</div><div className="text-xl font-semibold">{evidence ? jobs.filter((j) => !j.thisJob).length : ""}</div></div>
      </div>
    </>
  );
}
