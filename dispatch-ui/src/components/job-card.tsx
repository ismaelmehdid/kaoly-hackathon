import { ChevronDown, MessageSquare, PenLine, Receipt, User, Wrench } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableFooter, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PartPicture } from "@/components/part-picture";
import { Row } from "@/components/row";
import { Tip } from "@/components/tip";
import { day, eur, type Job, type Source, technicianOf } from "@/api";

const FROM: Record<Source, string> = { van: "van", warehouse: "warehouse", order: "simulated order" };
export const NEXT = { scheduled: "Visit done", quoted: "Approve quote", approved: "Customer signs" } as const;

function Details({ job }: { job: Job }) {
  const { plan, quote } = job;
  const technician = plan.technicians.find((t) => t.id === technicianOf(job));
  return (
    <Tabs defaultValue="parts">
      <TabsList className="w-full">
        <TabsTrigger value="parts">Parts</TabsTrigger>
        <TabsTrigger value="why">Why</TabsTrigger>
        {quote && <TabsTrigger value="quote">Quote</TabsTrigger>}
        <TabsTrigger value="log">Log</TabsTrigger>
      </TabsList>
      <TabsContent value="parts">
        <Table>
          <TableBody>
            {plan.parts.map((p) => (
              <TableRow key={p.ref}>
                <TableCell className="whitespace-normal"><Tip text={p.ref}><span>{p.name}</span></Tip></TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">{FROM[p.source]}</TableCell>
                <TableCell className="text-right tabular-nums">{Math.round(p.probability * 100)}%</TableCell>
              </TableRow>
            ))}
            {job.orders.map((o) => (
              <TableRow key={o.id}>
                <TableCell className="whitespace-normal"><Tip text={o.ref}><span>{o.quantity} × {o.name}</span></Tip></TableCell>
                <TableCell className="whitespace-normal text-muted-foreground">simulated order</TableCell>
                <TableCell className="text-right">{day(o.expectedDate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TabsContent>
      <TabsContent value="why">
        <Table>
          <TableBody>
            {technician?.reasons.map((r) => <TableRow key={r}><TableCell className="whitespace-normal">{r}</TableCell></TableRow>)}
          </TableBody>
        </Table>
      </TabsContent>
      {quote && (
        <TabsContent value="quote">
          <Table>
            <TableBody>
              {quote.lines.map((l) => (
                <TableRow key={l.label}>
                  <TableCell className="whitespace-normal">{l.quantity} × {l.label}</TableCell>
                  <TableCell className="text-right tabular-nums">{l.included ? "included" : eur(l.total)}</TableCell>
                </TableRow>
              ))}
              <TableRow><TableCell>VAT</TableCell><TableCell className="text-right tabular-nums">{eur(quote.vat)}</TableCell></TableRow>
            </TableBody>
            <TableFooter>
              <TableRow><TableCell>Total</TableCell><TableCell className="text-right tabular-nums">{eur(quote.totalInclVat)}</TableCell></TableRow>
            </TableFooter>
          </Table>
        </TabsContent>
      )}
      <TabsContent value="log">
        <Table>
          <TableBody>
            {job.timeline.map((s, i) => (
              <TableRow key={i}>
                <TableCell className="align-top text-muted-foreground">{s.step}</TableCell>
                <TableCell className="whitespace-normal">{s.detail}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TabsContent>
    </Tabs>
  );
}

type Props = { job: Job; selected: boolean; busy: boolean; onSelect(): void; onTruck(): void; onNext(): void };

export function JobCard({ job, selected, busy, onSelect, onTruck, onNext }: Props) {
  const { plan, appointment: visit, quote } = job;
  const { machine } = plan;
  return (
    <Card size="sm" className={cn("shrink-0 transition-shadow", selected && "ring-foreground/40")} onClick={onSelect}>
      <CardHeader>
        <Tip text={`${job.id}, ${job.request.priority}, ${machine.type} ${machine.brand} ${machine.model}`}>
          <CardTitle className="w-fit"><button className="text-left outline-none focus-visible:underline">{plan.customer.name}</button></CardTitle>
        </Tip>
      </CardHeader>
      <CardContent className="grid gap-2">
        <Row icon={MessageSquare} label="Problem">{job.text || job.request.symptom}</Row>
        <Row icon={User} label="Technician" end={visit && `${day(visit.date)}, ${visit.slot}`}>
          <Button variant="link" className="h-5 border-0 p-0 text-foreground" onClick={(e) => { e.stopPropagation(); onTruck(); }}>
            {visit?.technicianName ?? plan.technicians.find((t) => t.id === plan.technicianId)?.name}
          </Button>
        </Row>
        {plan.parts.filter((p) => plan.partRefs.includes(p.ref)).map((p) => (
          <Row key={p.ref} icon={Wrench} label="Likely part" end={FROM[p.source]}>
            <span className="flex items-center gap-2.5"><PartPicture part={p.ref} />{p.name}</span>
          </Row>
        ))}
        {quote && <Row icon={Receipt} label="Quote with VAT"><span className="font-medium tabular-nums">{eur(quote.totalInclVat)}</span></Row>}
        {job.signedBy && <Row icon={PenLine} label="Signed by">{job.signedBy}</Row>}
      </CardContent>
      <CardContent onClick={(e) => e.stopPropagation()}>
        <Collapsible>
          <div className="flex gap-2">
            {job.status !== "signed" && <Button variant="secondary" className="flex-1" disabled={busy} onClick={onNext}>{NEXT[job.status]}</Button>}
            <CollapsibleTrigger render={<Button variant="ghost" className="group/more ml-auto text-muted-foreground" />}>
              Details<ChevronDown data-icon="inline-end" className="transition-transform group-aria-expanded/more:rotate-180" />
            </CollapsibleTrigger>
          </div>
          <CollapsibleContent className="pt-3"><Details job={job} /></CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  );
}
