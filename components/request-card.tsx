"use client";

import { useState } from "react";
import { ChevronsUpDownIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { LoadError, PlanBadge, Step, agencyName, dayLabel } from "@/components/step";
import { useLoad } from "@/components/use-load";
import { listRequests, searchCustomers } from "@/lib/api";
import type { Agency, Customer, CustomerHit, JobRequest, OpenRequest, Priority } from "@/lib/core/types";
import { cn } from "@/lib/utils";

const DATES = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const PRIORITIES: Priority[] = ["P1", "P2", "P3"];

export function RequestCard(props: {
  request: JobRequest;
  customerName: string | null;
  customer: { data: Customer | null; error: string | null; loading: boolean; retry: () => void };
  openRequestId: string | null;
  onChange: (patch: Partial<JobRequest>) => void;
  onCustomer: (hit: CustomerHit) => void;
  onOpenRequest: (request: OpenRequest) => void;
}) {
  const { request, customer } = props;
  const machines = customer.data?.machines ?? [];
  const machine = machines.find((m) => m.id === request.machineId);

  return (
    <Step n={1} title="Request">
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid content-start gap-4">
          <div className="grid gap-1.5">
            <Label id="customer-label">Customer</Label>
            <CustomerSearch name={props.customerName} onSelect={props.onCustomer} />
            {customer.data && (
              <p className="text-xs text-muted-foreground">
                {customer.data.id} · {customer.data.postcode} {customer.data.city} ·{" "}
                {agencyName[customer.data.agency]} agency
              </p>
            )}
          </div>

          {customer.error && (
            <LoadError what="Customer not loaded" message={customer.error} retry={customer.retry} />
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="machine">Machine</Label>
            <Select
              value={request.machineId || null}
              onValueChange={(id) => id && props.onChange({ machineId: id })}
              disabled={!machines.length}
            >
              <SelectTrigger id="machine" className="h-auto min-h-9 w-full whitespace-normal">
                <SelectValue>
                  {machine ? (
                    <span className="text-left">
                      {machine.type}, {machine.brand}
                      <span className="text-muted-foreground"> · {machine.location}</span>
                    </span>
                  ) : customer.loading ? (
                    "Loading machines"
                  ) : customer.data && !machines.length ? (
                    "No machine on record"
                  ) : (
                    "Choose a machine"
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false} align="start">
                {machines.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    <span className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 whitespace-normal">
                      <span>
                        {m.type}, {m.brand} {m.model}
                        <span className="block text-xs text-muted-foreground">
                          {m.location} · {m.id}
                        </span>
                      </span>
                      <PlanBadge plan={m.plan} />
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {machine && (
              <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <PlanBadge plan={machine.plan} />
                {machine.plan !== "none"
                  ? `Under contract ${machine.contractId} on ${dayLabel(request.date)}`
                  : machine.contractId
                    ? `Contract ${machine.contractId} is not active on ${dayLabel(request.date)}`
                    : "This machine is not linked to a contract"}
              </p>
            )}
          </div>

          <div className="grid gap-1.5">
            <div className="flex min-h-6 items-center justify-between gap-2">
              <Label htmlFor="symptom">Symptom, in the customer&apos;s words (French)</Label>
              {machine?.lastSymptom && (
                <Button size="xs" variant="outline" onClick={() => props.onChange({ symptom: machine.lastSymptom! })}>
                  Use last recorded symptom
                </Button>
              )}
            </div>
            <Textarea
              id="symptom"
              rows={2}
              maxLength={1000}
              value={request.symptom}
              onChange={(e) => props.onChange({ symptom: e.target.value })}
            />
          </div>

          <div className="flex flex-wrap gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="priority">Priority</Label>
              <Select value={request.priority} onValueChange={(p) => p && props.onChange({ priority: p })}>
                <SelectTrigger id="priority" className="w-24">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="date">Date</Label>
              <Select value={request.date} onValueChange={(d) => d && props.onChange({ date: d })}>
                <SelectTrigger id="date" className="w-36 tabular-nums">
                  <SelectValue>{dayLabel(request.date)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DATES.map((d) => (
                    <SelectItem key={d} value={d}>
                      {dayLabel(d)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <OpenRequests selectedId={props.openRequestId} onSelect={props.onOpenRequest} />
      </div>
    </Step>
  );
}

function CustomerSearch({ name, onSelect }: { name: string | null; onSelect: (hit: CustomerHit) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const q = text.trim();
  const hits = useLoad(open && q.length > 1 ? q : null, (signal) => searchCustomers(q, signal), 200);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            id="customer"
            variant="outline"
            aria-labelledby="customer-label customer"
            className="h-9 w-full justify-between font-normal"
          />
        }
      >
        <span className={cn("truncate", !name && "text-muted-foreground")}>{name ?? "Search by name, city or code"}</span>
        <ChevronsUpDownIcon className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--anchor-width) p-0">
        <Command shouldFilter={false} label="Customer search">
          <CommandInput value={text} onValueChange={setText} placeholder="Name, city or code" />
          <CommandList aria-busy={hits.loading}>
            {hits.error ? (
              <p role="alert" className="p-3 text-destructive">
                Search failed: {hits.error}
              </p>
            ) : hits.data?.length ? (
              hits.data.map((hit) => (
                <CommandItem
                  key={hit.id}
                  value={hit.id}
                  onSelect={() => {
                    onSelect(hit);
                    setOpen(false);
                  }}
                >
                  <span className="min-w-0">
                    <span className="block truncate">{hit.name}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">
                      {hit.postcode} {hit.city} · {count(hit.machineCount, "machine")} ·{" "}
                      {count(hit.activeContracts, "active contract")}
                    </span>
                  </span>
                </CommandItem>
              ))
            ) : (
              <p role="status" className="p-3 text-muted-foreground">
                {q.length < 2 ? "Type at least two letters." : hits.loading ? "Searching" : "No customer found."}
              </p>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

const FILTERS: { value: Agency | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "idf", label: "Paris" },
  { value: "lyon", label: "Lyon" },
];

function OpenRequests({ selectedId, onSelect }: { selectedId: string | null; onSelect: (r: OpenRequest) => void }) {
  const requests = useLoad("requests", listRequests);
  const [agency, setAgency] = useState<Agency | null>(null);
  const shown = requests.data?.filter((r) => !agency || r.agency === agency) ?? [];

  return (
    <section aria-labelledby="open-requests" className="grid min-w-0 content-start gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="open-requests" className="font-medium">
          Open requests{" "}
          {requests.data && <span className="font-normal text-muted-foreground tabular-nums">{shown.length}</span>}
        </h3>
        <div role="group" aria-label="Agency" className="flex gap-1">
          {FILTERS.map((f) => (
            <Button
              key={f.label}
              size="xs"
              variant={agency === f.value ? "secondary" : "ghost"}
              aria-pressed={agency === f.value}
              onClick={() => setAgency(f.value)}
            >
              {f.label}
            </Button>
          ))}
        </div>
      </div>
      {requests.error ? (
        <LoadError what="Open requests not loaded" message={requests.error} retry={requests.retry} />
      ) : requests.loading ? (
        <Skeleton className="h-40" aria-label="Loading" />
      ) : (
        <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
          {shown.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                aria-pressed={r.id === selectedId}
                onClick={() => onSelect(r)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-pressed:bg-primary/10"
              >
                <span className="min-w-0">
                  <span className="block truncate">{r.customerName}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {dayLabel(r.date)}, {r.slot} · {agencyName[r.agency]}
                  </span>
                </span>
                <Badge variant={r.priority === "P1" ? "destructive" : "outline"}>{r.priority}</Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
