import { ChevronsUpDown, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tip } from "@/components/tip";
import { type CustomerHit, type Job, type Machine, mcp, message, type OpenRequest, openRequests } from "@/api";

type Customer = { id: string; name: string; machines: Machine[] };
const PRIORITIES = ["P1", "P2", "P3"];
const machineName = (m: Machine) => `${m.type} ${m.brand} ${m.model}, ${m.location}`;

// Before anything is typed: the customers with a planned request.
async function expected(): Promise<CustomerHit[]> {
  return [...new Map((await openRequests()).map((r) => [r.customerId, { id: r.customerId, name: r.customerName, city: r.agency === "idf" ? "Paris" : "Lyon" }])).values()];
}

function CustomerPicker({ value, onPick }: { value: Customer | null; onPick(customer: Customer): void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<CustomerHit[] | null>(null);
  useEffect(() => {
    if (!open) return;
    const text = query.trim();
    let stale = false;
    const timer = setTimeout(() => {
      (text ? mcp<{ customers: CustomerHit[] }>("search_customers", { query: text, limit: 10 }).then((out) => out.customers) : expected())
        .then((found) => { if (!stale) setHits(found); }, (e) => toast.error(message(e)));
    }, text ? 200 : 0);
    return () => { stale = true; clearTimeout(timer); };
  }, [open, query]);
  const pick = async (id: string) => {
    try { onPick(await mcp<Customer>("get_customer", { customerId: id })); setOpen(false); }
    catch (e) { toast.error(message(e)); }
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button id="customer" variant="outline" className="w-full justify-between font-normal" />}>
        <span className={value ? "truncate" : "text-muted-foreground"}>{value?.name ?? "Choose"}</span>
        <ChevronsUpDown className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--anchor-width) p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Name or city" value={query} onValueChange={setQuery} />
          <CommandList>
            {hits?.length === 0 && <CommandEmpty>No match</CommandEmpty>}
            {hits?.map((c) => (
              <CommandItem key={c.id} value={c.id} onSelect={() => pick(c.id)}>
                <span className="flex-1 truncate">{c.name}</span><span className="shrink-0 text-muted-foreground">{c.city}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// `planned` opens the dialog filled in with that request.
export function NewRequest({ planned, onClosed, onJob }: { planned: OpenRequest | null; onClosed(): void; onJob(job: Job): Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [machine, setMachine] = useState("");
  const [text, setText] = useState("");
  const [priority, setPriority] = useState("P2");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!planned) return;
    let stale = false;
    mcp<Customer>("get_customer", { customerId: planned.customerId }).then((found) => {
      if (stale) return;
      setCustomer(found); setMachine(planned.machineId); setPriority(planned.priority); setOpen(true);
      setText(found.machines.find((m) => m.id === planned.machineId)?.lastSymptom ?? "");
    }, (e) => { toast.error(message(e)); onClosed(); });
    return () => { stale = true; };
  }, [planned]);
  const change = (next: boolean) => {
    setOpen(next);
    if (next) return;
    if (planned) { setCustomer(null); setMachine(""); setText(""); setPriority("P2"); }
    onClosed();
  };
  const send = async () => {
    setBusy(true);
    try {
      await onJob(await mcp<Job>("dispatch_request", { source: "manual", customerId: customer!.id, machineId: machine, text: text.trim(), priority }));
      setCustomer(null); setMachine(""); setText(""); setPriority("P2"); setOpen(false); onClosed();
    } catch (e) { toast.error(message(e)); }
    finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={change}>
      <Tip text="New request">
        <DialogTrigger render={<Button variant="outline" size="icon" aria-label="New request" />}><Plus /></DialogTrigger>
      </Tip>
      <DialogContent>
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <DialogHeader><DialogTitle>New request</DialogTitle></DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="customer">Customer</FieldLabel>
              <CustomerPicker value={customer} onPick={(c) => { setCustomer(c); setMachine(c.machines[0]?.id ?? ""); }} />
            </Field>
            <Field data-disabled={!customer}>
              <FieldLabel htmlFor="machine">Machine</FieldLabel>
              <Select value={machine} onValueChange={(v) => setMachine(v ?? "")} disabled={!customer}
                items={customer?.machines.map((m) => ({ value: m.id, label: machineName(m) })) ?? []}>
                <SelectTrigger id="machine" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{customer?.machines.map((m) => <SelectItem key={m.id} value={m.id}>{machineName(m)}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor="problem">Problem</FieldLabel>
              <Textarea id="problem" required maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="priority">Priority</FieldLabel>
              <Select value={priority} onValueChange={(v) => setPriority(v ?? "P2")}>
                <SelectTrigger id="priority" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{PRIORITIES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </FieldGroup>
          <DialogFooter><Button type="submit" disabled={busy || !machine || !text.trim()}>Dispatch</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
