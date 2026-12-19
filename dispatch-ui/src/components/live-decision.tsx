import { CalendarCheck, MessageSquare, Package, Timer, User, Wrench } from "lucide-react";
import { useEffect, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { PartChoices, TechnicianChoices } from "@/components/choices";
import { Row } from "@/components/row";
import { day, type LiveStep } from "@/api";

const took = (ms: number) => (ms < 1 ? "< 1 ms" : `${Math.round(ms)} ms`);

// What the server works on after each step, and how long the step stays on screen before the next one.
// Computing takes milliseconds: the pause lets people follow it, the time shown is the real one.
export const PACE: Record<LiveStep["step"], { hold: number; next?: string }> = {
  received: { hold: 900, next: "Finding the part" },
  parts: { hold: 2200, next: "Comparing technicians" },
  technicians: { hold: 2800, next: "Reserving the part" },
  stock: { hold: 900, next: "Finding a slot" },
  appointment: { hold: 1200 },
  done: { hold: 1500 },
};

function Step({ step }: { step: LiveStep }) {
  switch (step.step) {
    case "received":
      return <Row icon={MessageSquare} label="Problem">{step.text}</Row>;
    case "parts":
      return (
        <Row icon={Wrench} label="Model's answer from the machine and the customer's words">
          <PartChoices parts={step.parts} kept={step.partRefs} />
        </Row>
      );
    case "technicians":
      return (
        <Row icon={User}
          label={`Best of ${step.technicians.length} on ${day(step.date)}. Score out of 100: part in van, experience, distance, workload.`}>
          <TechnicianChoices technicians={step.technicians} kept={step.technicians[0].id} />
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

export function LiveDecision({ steps }: { steps: LiveStep[] }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [steps]);
  const [first] = steps, next = PACE[steps[steps.length - 1].step].next;
  return (
    <Card aria-live="polite" className="max-h-full">
      <CardHeader><CardTitle>{first.step === "received" && first.customer.name}</CardTitle></CardHeader>
      <CardContent className="grid min-h-0 gap-4 overflow-y-auto">
        {steps.map((step) => (
          <div key={step.step} className="animate-in duration-300 fade-in slide-in-from-bottom-2 motion-reduce:animate-none"><Step step={step} /></div>
        ))}
        {next && <div className="flex items-center gap-2.5 text-muted-foreground"><Spinner />{next}</div>}
        <div ref={end} className="-mt-4" />
      </CardContent>
    </Card>
  );
}
