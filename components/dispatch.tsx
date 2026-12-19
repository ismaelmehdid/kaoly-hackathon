"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Parts } from "@/components/parts-card";
import { QuoteDocument } from "@/components/quote-card";
import { RequestCard } from "@/components/request-card";
import { SavedJobs, jobKey, readJobs, writeJobs, type SavedJob } from "@/components/saved-jobs";
import { LoadError, PlanBody, Step, agencyName } from "@/components/step";
import { Technicians } from "@/components/technician-card";
import { useLoad } from "@/components/use-load";
import { getCustomer, postPlan, type PlanInput } from "@/lib/api";
import type { JobRequest, OpenRequest } from "@/lib/core/types";

const EMPTY: JobRequest = { customerId: "", machineId: "", symptom: "", priority: "P2", date: "2026-12-01" };
type Choice = Pick<PlanInput, "technicianId" | "partRefs">;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function Dispatch() {
  const [request, setRequest] = useState(EMPTY);
  const [customerName, setCustomerName] = useState<string | null>(null);
  const [openRequest, setOpenRequest] = useState<OpenRequest | null>(null);
  const [choice, setChoice] = useState<Choice>({});
  const [jobs, setJobs] = useState<SavedJob[]>([]);
  const [copied, setCopied] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    // localStorage does not exist while the page is prerendered.
    setJobs(readJobs());
  }, []);

  const customer = useLoad(request.customerId ? `${request.customerId}|${request.date}` : null, (signal) =>
    getCustomer(request.customerId, request.date, signal),
  );
  const current = customer.data?.id === request.customerId ? customer.data : null;

  const trimmed = { ...request, symptom: request.symptom.trim() };
  const input: PlanInput = { request: trimmed, ...choice };
  const complete = Boolean(trimmed.customerId && trimmed.machineId && trimmed.symptom);
  const inputKey = complete ? JSON.stringify(input) : null;
  const result = useLoad(inputKey, (signal) => postPlan(input, signal), 250);
  const plan = result.data;

  // Which cards does the pending answer change? A new technician moves part sources; new parts move ranking and quote.
  const answered: PlanInput | null = result.dataKey ? JSON.parse(result.dataKey) : null;
  const newRequest = result.loading && !same(answered?.request, trimmed);
  const newTechnician = result.loading && answered?.technicianId !== choice.technicianId;
  const newParts = result.loading && !same(answered?.partRefs, choice.partRefs);

  function change(patch: Partial<JobRequest>) {
    setRequest({ ...request, ...patch });
    setChoice({});
    if (openRequest && ((patch.machineId && patch.machineId !== openRequest.machineId) || (patch.date && patch.date !== openRequest.date)))
      setOpenRequest(null);
  }

  function pickOpenRequest(r: OpenRequest) {
    setRequest({ customerId: r.customerId, machineId: r.machineId, symptom: "", priority: r.priority, date: r.date });
    setCustomerName(r.customerName);
    setOpenRequest(r);
    setChoice({});
  }

  function reopen({ plan: saved, openRequest: from }: SavedJob) {
    setRequest(saved.request);
    setCustomerName(saved.customer.name);
    setOpenRequest(from);
    setChoice({ technicianId: saved.technicianId, partRefs: saved.partRefs });
    window.scrollTo({ top: 0 });
  }

  function store(next: SavedJob[]) {
    try {
      writeJobs(next);
      setJobs(next);
      setSaveError(null);
    } catch {
      setSaveError("This browser refused to store the job.");
    }
  }

  const alreadySaved = plan && jobs.some((j) => j.key === jobKey(plan) && same(j.plan, plan));
  const agency = current?.agency ?? openRequest?.agency;

  return (
    <div className="mx-auto grid max-w-5xl gap-4 px-3 pb-8 text-sm sm:px-6 print:max-w-none print:p-0">
      <header className="flex h-12 items-center justify-between border-b print:hidden">
        <h1 className="font-semibold">One visit</h1>
        <p className="text-muted-foreground">{agency ? `${agencyName[agency]} agency` : "No job open"}</p>
      </header>

      <main className="grid gap-4">
        <div className="print:hidden">
          <RequestCard
            request={request}
            customerName={customerName}
            customer={{ ...customer, data: current }}
            openRequestId={openRequest?.id ?? null}
            onChange={change}
            onCustomer={(hit) => {
              setRequest({ ...request, customerId: hit.id, machineId: "", symptom: "" });
              setCustomerName(hit.name);
              setOpenRequest(null);
              setChoice({});
            }}
            onOpenRequest={pickOpenRequest}
          />
        </div>

        {result.error && <LoadError what="Plan not computed" message={result.error} retry={result.retry} />}

        <Step n={2} title="Technician" className="print:hidden">
          <PlanBody ready={Boolean(plan)} loading={newRequest || newParts} failed={Boolean(result.error)}>
            {plan && (
              <Technicians
                technicians={plan.technicians}
                selectedId={choice.technicianId ?? plan.technicianId}
                assignedId={openRequest?.assignedTechnicianId ?? null}
                onSelect={(technicianId) => setChoice({ ...choice, technicianId })}
              />
            )}
          </PlanBody>
        </Step>

        <Step n={3} title="Parts" className="print:hidden">
          <PlanBody ready={Boolean(plan)} loading={newRequest || newTechnician} failed={Boolean(result.error)}>
            {plan && (
              <Parts
                parts={plan.parts}
                kept={choice.partRefs ?? plan.partRefs}
                onKeep={(partRefs) => setChoice({ ...choice, partRefs })}
              />
            )}
          </PlanBody>
        </Step>

        <Step
          n={4}
          title="Quote"
          className="print:overflow-visible print:ring-0 print:[&>[data-slot=card-header]]:hidden"
          action={
            plan && (
              <span className="flex flex-wrap justify-end gap-1 print:hidden">
                <Button size="sm" variant="outline" disabled={result.loading} onClick={() => window.print()}>
                  Print / save as PDF
                </Button>
                <Button
                  size="sm"
                  disabled={result.loading || Boolean(alreadySaved)}
                  onClick={() =>
                    store([{ key: jobKey(plan), plan, openRequest }, ...jobs.filter((j) => j.key !== jobKey(plan))])
                  }
                >
                  {alreadySaved ? "Saved" : "Save job"}
                </Button>
              </span>
            )
          }
        >
          <PlanBody ready={Boolean(plan)} loading={newRequest || newParts} failed={Boolean(result.error)}>
            {plan && (
              <>
                <QuoteDocument plan={plan} />
                <ul className="mt-4 list-disc pl-4 text-xs text-muted-foreground print:hidden">
                  {plan.quote.basis.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </>
            )}
          </PlanBody>
          {saveError && (
            <p role="alert" className="mt-2 text-destructive print:hidden">
              {saveError}
            </p>
          )}
        </Step>
      </main>

      <SavedJobs jobs={jobs} onReopen={reopen} onDelete={(job) => store(jobs.filter((j) => j.key !== job.key))} />

      <footer className="border-t pt-3 text-xs text-muted-foreground print:hidden">
        <button
          type="button"
          className="rounded underline underline-offset-3 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => navigator.clipboard.writeText(`${location.origin}/api/mcp`).then(() => setCopied(true))}
        >
          MCP endpoint: /api/mcp
        </button>{" "}
        <span role="status">{copied ? "Address copied" : "Click to copy the address"}</span>
      </footer>
    </div>
  );
}
