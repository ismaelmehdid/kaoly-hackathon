"use client";

import { Button } from "@/components/ui/button";
import { dayLabel } from "@/components/step";
import type { JobPlan, OpenRequest } from "@/lib/core/types";

const KEY = "one-visit.jobs";
const euro = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });

export interface SavedJob {
  key: string;
  plan: JobPlan;
  openRequest: OpenRequest | null;
}

// One saved job per machine and day: saving again replaces it.
export const jobKey = (plan: JobPlan) => `${plan.request.machineId}|${plan.request.date}`;

export function readJobs(): SavedJob[] {
  try {
    const jobs = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(jobs) ? jobs.filter((j) => j?.key && j.plan?.quote) : [];
  } catch {
    return [];
  }
}

export const writeJobs = (jobs: SavedJob[]) => localStorage.setItem(KEY, JSON.stringify(jobs));

export function SavedJobs(props: {
  jobs: SavedJob[];
  onReopen: (job: SavedJob) => void;
  onDelete: (job: SavedJob) => void;
}) {
  return (
    <section aria-labelledby="saved-jobs" className="print:hidden">
      <h2 id="saved-jobs" className="mb-2 font-medium">
        Saved jobs <span className="font-normal text-muted-foreground tabular-nums">{props.jobs.length}</span>
      </h2>
      {props.jobs.length === 0 ? (
        <p className="text-muted-foreground">None yet. Saved jobs stay in this browser.</p>
      ) : (
        <ul className="divide-y rounded-xl bg-card ring-1 ring-foreground/10">
          {props.jobs.map((job) => {
            const { plan } = job;
            const technician = plan.technicians.find((t) => t.id === plan.technicianId);
            return (
              <li key={job.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0">
                  <span className="block">{plan.customer.name}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {dayLabel(plan.request.date)} · {plan.machine.type} · {technician?.name ?? plan.technicianId} ·{" "}
                    {euro.format(plan.quote.totalInclVat)} incl. VAT
                  </span>
                </span>
                <span className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => props.onReopen(job)}>
                    Reopen<span className="sr-only"> {plan.customer.name}</span>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => props.onDelete(job)}>
                    Delete<span className="sr-only"> {plan.customer.name}</span>
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
