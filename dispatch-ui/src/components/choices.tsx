import type { ReactNode } from "react";
import { cn } from "cn";
import { Progress } from "@/components/ui/progress";
import { PartPicture } from "@/components/part-picture";
import { Tip } from "@/components/tip";
import type { Part, Source, Technician } from "@/api";

const FROM: Record<Source, string> = { van: "In the van", warehouse: "In the warehouse", order: "Simulated order" };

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

export function PartChoices({ parts, kept }: { parts: Part[]; kept: string[] }) {
  return (
    <div className="grid gap-3">
      {parts.map((p) => (
        <Choice key={p.ref} kept={kept.includes(p.ref)} percent={p.probability * 100} value={`${Math.round(p.probability * 100)}%`}>
          <PartPicture part={p.ref} /><Tip text={`${p.ref}. ${FROM[p.source]}.`}><span>{p.name}</span></Tip>
        </Choice>
      ))}
    </div>
  );
}

// The best four, and the one who goes if a dispatcher picked somebody else.
export function TechnicianChoices({ technicians, kept }: { technicians: Technician[]; kept: string }) {
  return (
    <div className="grid gap-3">
      {technicians.filter((t, i) => i < 4 || t.id === kept).map((t) => (
        <Choice key={t.id} kept={t.id === kept} percent={t.score} value={t.score}>
          <Tip text={t.reasons.join(", ")}><span>{t.name}</span></Tip>
        </Choice>
      ))}
    </div>
  );
}
