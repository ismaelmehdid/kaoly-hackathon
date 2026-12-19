"use client";

import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { JobPlan } from "@/lib/core/types";

const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const number = new Intl.NumberFormat("fr-FR");
const day = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "UTC" });
const depot = { idf: "Gennevilliers", lyon: "Vénissieux" } as const;

/** The customer-facing document, in French. The print stylesheet shows this and nothing else. */
export function QuoteDocument({ plan }: { plan: JobPlan }) {
  const { customer, machine, quote } = plan;
  const totals: [string, number][] = [
    ["Total HT", quote.totalExclVat],
    ["TVA 20 %", quote.vat],
    ["Total TTC", quote.totalInclVat],
  ];
  return (
    <article lang="fr" className="grid gap-4">
      <header className="flex flex-wrap justify-between gap-x-8 gap-y-3">
        <div>
          <h3 className="text-base font-medium">Devis de dépannage</h3>
          <p className="text-muted-foreground">Brévane, agence de {depot[customer.agency]}</p>
          <p className="text-muted-foreground">Intervention du {day(plan.request.date)}</p>
        </div>
        <div>
          <p className="font-medium">{customer.name}</p>
          <p className="text-muted-foreground">
            {customer.postcode} {customer.city}
          </p>
          <p className="text-muted-foreground">Client {customer.id}</p>
        </div>
      </header>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 [&_dt]:text-muted-foreground">
        <dt>Matériel</dt>
        <dd>
          {machine.type}, {machine.brand} {machine.model} ({machine.id}), {machine.location}
        </dd>
        <dt>Contrat</dt>
        <dd>{quote.plan === "none" ? "Sans contrat" : `${quote.plan}, ${machine.contractId}`}</dd>
        <dt>Symptôme</dt>
        <dd>{plan.request.symptom}</dd>
      </dl>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-0">Désignation</TableHead>
            <TableHead className="text-right">Qté</TableHead>
            <TableHead className="text-right">PU HT</TableHead>
            <TableHead className="pr-0 text-right">Total HT</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {quote.lines.map((line, i) => (
            <TableRow key={i}>
              <TableCell className="pl-0 whitespace-normal">{line.label}</TableCell>
              <TableCell className="text-right tabular-nums">{number.format(line.quantity)}</TableCell>
              <TableCell className="text-right tabular-nums">{euro.format(line.unitPrice)}</TableCell>
              <TableCell className="pr-0 text-right whitespace-normal tabular-nums">
                {line.included ? "Inclus au contrat" : euro.format(line.total)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter className="bg-transparent">
          {totals.map(([label, value]) => (
            <TableRow key={label} className="border-0 last:text-base">
              <TableCell colSpan={3} className="py-1 pl-0 text-right">
                {label}
              </TableCell>
              <TableCell className="py-1 pr-0 text-right tabular-nums">{euro.format(value)}</TableCell>
            </TableRow>
          ))}
        </TableFooter>
      </Table>
    </article>
  );
}
