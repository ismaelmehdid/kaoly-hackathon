import { CalendarCheck, MessageSquare, Package, Timer, User, Wrench, X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { PartPicture } from "@/components/part-picture";
import { Row } from "@/components/row";
import { Tip } from "@/components/tip";
import { day, type LiveStep } from "@/api";

const took = (ms: number) => (ms < 1 ? "< 1 ms" : `${Math.round(ms)} ms`);

// What the server works on after each step, and how long the step stays on screen before the next one.
// Computing takes milliseconds: the pause lets people follow it, the times shown are the real ones.
export const PACE: Record<LiveStep["step"], { hold: number; next?: string }> = {
  received: { hold: 900, next: "Finding the part" },
  parts: { hold: 2200, next: "Comparing technicians" },
  technicians: { hold: 2800, next: "Reserving the part" },
  stock: { hold: 900, next: "Finding a slot" },
  appointment: { hold: 1200 },
  done: { hold: 0 },
};

function Choice({ kept, percent, value, children }: { kept: boolean; percent: number; value: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("grid gap-1.5", kept ? "font-medium" : "text-muted-foreground")}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">{children}</div>
        <span className="tabular-nums">{value}</span>
      </div>
      <Progress aria-hidden value={percent} className={cn(!kept && "opacity-40")} />
    </div>
  );
}

function Step({ step }: { step: LiveStep }) {
  switch (step.step) {
    case "received":
      return <Row icon={MessageSquare} label="Problem">{step.text}</Row>;
    case "parts":
      return (
        <Row icon={Wrench} label="Model's answer from the machine and the customer's words">
          <div className="grid gap-3">
            {step.parts.map((p) => (
              <Choice key={p.ref} kept={step.partRefs.includes(p.ref)} percent={p.probability * 100} value={`${Math.round(p.probability * 100)}%`}>
                <PartPicture part={p.ref} className="size-8" /><span>{p.name}</span>
              </Choice>
            ))}
          </div>
        </Row>
      );
    case "technicians":
      return (
        <Row icon={User}
          label={`Best of ${step.technicians.length} on ${day(step.date)}. Score out of 100: part in van, experience, distance, workload.`}>
          <div className="grid gap-3">
            {step.technicians.slice(0, 4).map((t, i) => (
              <Choice key={t.id} kept={i === 0} percent={t.score} value={t.score}>
                <Tip text={t.reasons.join(", ")}><span>{t.name}</span></Tip>
              </Choice>
            ))}
          </div>
        </Row>
      );
    case "stock":
      return (
        <Row icon={Package} label="Stock">
          {step.stock.map((p) => (
            <div key={p.ref}>{p.source === "order" ? `Simulated order, ${day(p.expectedDate!)}` : `Reserved in ${p.source}`}</div>
          ))}
        </Row>
      );
    case "appointment":
      return <Row icon={CalendarCheck} label="Appointment">{day(step.appointment.date)}, {step.appointment.slot}</Row>;
    case "done":
      return <Row icon={Timer} label="Real server time. Shown slower so you can follow it.">Decided in {took(step.ms)}</Row>;
  }
}

export function LiveDecision({ steps, running, onClose }: { steps: LiveStep[]; running: boolean; onClose(): void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [steps]);
  const [first] = steps, next = PACE[steps[steps.length - 1].step].next;
  return (
    <Card size="sm" aria-live="polite" className="shrink-0 ring-foreground/40">
      <CardHeader>
        <CardTitle>{first.step === "received" && first.customer.name}</CardTitle>
        {!running && <CardAction><Button variant="ghost" size="icon-xs" aria-label="Close" onClick={onClose}><X /></Button></CardAction>}
      </CardHeader>
      <CardContent className="grid gap-4">
        {steps.map((step) => (
          <div key={step.step} className="animate-in duration-300 fade-in slide-in-from-bottom-2 motion-reduce:animate-none"><Step step={step} /></div>
        ))}
        {running && next && <div className="flex items-center gap-2.5 text-muted-foreground"><Spinner />{next}</div>}
        <div ref={end} className="-mt-4" />
      </CardContent>
    </Card>
  );
}
