import { CalendarCheck, MessageSquare, Package, PenLine, Refrigerator, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PartChoices, TechnicianChoices } from "@/components/choices";
import { Row } from "@/components/row";
import { Tip } from "@/components/tip";
import type { ReportTab } from "@/components/request-report";
import { day, eur, type Job, technicianOf } from "@/api";

const OPEN = { scheduled: "See it live", quoted: "Check the quote", approved: "Sign the quote", signed: "See the invoice" };

export function QuoteLines({ quote }: { quote: NonNullable<Job["quote"]> }) {
  return (
    <Table>
      <TableBody>
        {quote.lines.map((l) => (
          <TableRow key={l.label}>
            <TableCell className="pl-0 whitespace-normal">{l.quantity} × {l.label}</TableCell>
            <TableCell className="pr-0 text-right tabular-nums">{l.included ? "included" : eur(l.total)}</TableCell>
          </TableRow>
        ))}
        <TableRow><TableCell className="pl-0">VAT</TableCell><TableCell className="pr-0 text-right tabular-nums">{eur(quote.vat)}</TableCell></TableRow>
      </TableBody>
      <TableFooter className="bg-transparent">
        <TableRow><TableCell className="pl-0">Total</TableCell><TableCell className="pr-0 text-right tabular-nums">{eur(quote.totalInclVat)}</TableCell></TableRow>
      </TableFooter>
    </Table>
  );
}

type Props = { job: Job; onClose(): void; onTruck(): void; onOpen(tab: ReportTab): void };

export function JobDetail({ job, onClose, onTruck, onOpen }: Props) {
  const { plan, appointment: visit, quote } = job;
  return (
    <Card className="max-h-full">
      <CardHeader>
        <Tip text={`${job.id}, ${job.request.priority}`}><CardTitle className="w-fit">{plan.customer.name}</CardTitle></Tip>
        <CardAction><Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button></CardAction>
      </CardHeader>
      <CardContent className="grid min-h-0 gap-5 overflow-y-auto">
        <div className="grid gap-2.5">
          <Row icon={MessageSquare} label="Problem">{job.text || job.request.symptom}</Row>
          <Row icon={Refrigerator} label="Machine">{plan.machine.type} {plan.machine.brand} {plan.machine.model}</Row>
          <Row icon={User} label="Technician">
            <Button variant="link" className="h-5 border-0 p-0 text-foreground" onClick={onTruck}>
              {visit?.technicianName ?? plan.technicians.find((t) => t.id === plan.technicianId)?.name}
            </Button>
          </Row>
          {visit && <Row icon={CalendarCheck} label="Appointment">{day(visit.date)}, {visit.slot}</Row>}
          {plan.parts.filter((p) => plan.partRefs.includes(p.ref) && p.source !== "order").map((p) => (
            <Row key={p.ref} icon={Package} label={p.name}>Reserved in {p.source}</Row>
          ))}
          {job.orders.map((o) => <Row key={o.id} icon={Package} label={o.name}>Simulated order, {day(o.expectedDate)}</Row>)}
          {job.signedBy && <Row icon={PenLine} label="Signed by">{job.signedBy}</Row>}
        </div>
        <Tabs key={String(Boolean(quote))} defaultValue={quote ? "quote" : "part"} className="gap-4">
          <TabsList className="w-full">
            <TabsTrigger value="part">Part</TabsTrigger>
            <TabsTrigger value="technician">Technician</TabsTrigger>
            {quote && <TabsTrigger value="quote">Quote</TabsTrigger>}
            <TabsTrigger value="log">Log</TabsTrigger>
          </TabsList>
          <TabsContent value="part"><PartChoices parts={plan.parts} kept={plan.partRefs} /></TabsContent>
          <TabsContent value="technician"><TechnicianChoices technicians={plan.technicians} kept={technicianOf(job)} /></TabsContent>
          {quote && <TabsContent value="quote"><QuoteLines quote={quote} /></TabsContent>}
          <TabsContent value="log">
            <Table>
              <TableBody>
                {job.timeline.map((s, i) => (
                  <TableRow key={i}>
                    <TableCell className="pl-0 align-top text-muted-foreground">{s.step}</TableCell>
                    <TableCell className="pr-0 whitespace-normal">{s.detail}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TabsContent>
        </Tabs>
      </CardContent>
      <CardFooter><Button className="w-full" onClick={() => onOpen(quote ? "quote" : "overview")}>{OPEN[job.status]}</Button></CardFooter>
    </Card>
  );
}
