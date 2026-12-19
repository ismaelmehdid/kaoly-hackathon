import { cn } from "cn";
import type { Evidence, Job, Quote } from "@/api";

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const number = new Intl.NumberFormat("fr-FR");
const longDay = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("fr-FR", { dateStyle: "long" });
export const siret = (n: string) => n.replace(/^(\d{3})(\d{3})(\d{3})(\d{5})$/, "$1 $2 $3 $4");
const DEPOT = { idf: "Gennevilliers", lyon: "Vénissieux" };

function Signature({ title, name }: { title: string; name: string | null }) {
  return (
    <div className="grid content-start gap-1">
      <div className="text-neutral-500">{title}</div>
      <div className={cn("h-10 border-b border-neutral-300 text-2xl leading-10 text-blue-900", name && "animate-in duration-700 fade-in slide-in-from-left-4 motion-reduce:animate-none")}
        style={{ fontFamily: "'Snell Roundhand', 'Segoe Script', 'Brush Script MT', cursive" }}>{name}</div>
      <div>{name ?? " "}</div>
    </div>
  );
}

// What the customer receives, so it is in French and looks like paper. Printing shows this and nothing else.
export function CustomerDocument({ kind, job, quote, evidence, reported }: { kind: "quote" | "invoice"; job: Job; quote: Quote; evidence: Evidence | null; reported?: boolean }) {
  const { customer, machine } = job.plan, invoice = kind === "invoice";
  return (
    <article id="paper" lang="fr" className="grid gap-6 rounded-sm bg-white p-6 text-[13px] leading-5 text-neutral-900 shadow-2xl sm:p-10">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="text-xl font-semibold tracking-tight">Brévane</div>
          <div className="text-neutral-500">Froid & Cuisine</div>
          <div className="text-neutral-500">Agence de {DEPOT[customer.agency]}</div>
        </div>
        <div className="text-right">
          <div className="text-2xl font-semibold tracking-tight">{invoice ? "Facture" : "Devis"}</div>
          <div className="tabular-nums">N° {job.id}</div>
          <div className="text-neutral-500">Intervention du {longDay(job.appointment!.date)}</div>
        </div>
      </header>
      <div className="grid gap-6 border-y border-neutral-200 py-5 sm:grid-cols-2">
        <div>
          <div className="text-neutral-500">Client</div>
          <div className="font-medium">{customer.name}</div>
          {evidence?.customer?.address && <div>{evidence.customer.address}</div>}
          <div>{customer.postcode} {customer.city}</div>
          <div className="text-neutral-500 tabular-nums">{evidence?.customer?.siret && <>SIRET {siret(evidence.customer.siret)}<br /></>}Client {customer.id}</div>
        </div>
        <div>
          <div className="text-neutral-500">Matériel</div>
          <div className="font-medium">{machine.type} {machine.brand}</div>
          <div>{machine.model}, {machine.location}</div>
          {evidence?.machine?.serial && <div className="tabular-nums">N° de série {evidence.machine.serial}</div>}
          <div className="text-neutral-500">{quote.plan === "none" ? "Sans contrat" : `Contrat ${quote.plan}, ${machine.contractId}`}</div>
        </div>
        <div className="sm:col-span-2">
          <div className="text-neutral-500">Panne signalée</div>
          <div>« {job.text} »</div>
        </div>
      </div>
      <table className="w-full">
        <thead className="text-left text-neutral-500">
          <tr className="border-b border-neutral-900 [&>th]:pb-2 [&>th]:font-normal">
            <th>Désignation</th><th className="text-right">Qté</th><th className="text-right max-sm:hidden">PU HT</th><th className="text-right">Total HT</th>
          </tr>
        </thead>
        <tbody>
          {quote.lines.map((l) => (
            <tr key={l.label} className="border-b border-neutral-200 align-top tabular-nums [&>td]:py-2.5 [&>td]:pl-3 [&>td:first-child]:pl-0">
              <td>{l.label}{reported && l.kind === "part" && <span lang="en" className="block text-[11px] text-neutral-500 print:hidden">reported from Telegram</span>}</td>
              <td className="text-right whitespace-nowrap">{number.format(l.quantity)}{l.kind === "labour" && " h"}</td>
              <td className="text-right whitespace-nowrap max-sm:hidden">{money.format(l.unitPrice)}</td>
              <td className="text-right whitespace-nowrap">{l.included ? "Inclus au contrat" : money.format(l.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ml-auto grid w-full max-w-64 grid-cols-2 gap-y-1.5 tabular-nums [&>dd]:text-right">
        <dt>Total HT</dt><dd>{money.format(quote.totalExclVat)}</dd>
        <dt>TVA 20 %</dt><dd>{money.format(quote.vat)}</dd>
        <dt className="border-t border-neutral-900 pt-2 text-base font-semibold">{invoice ? "À payer TTC" : "Total TTC"}</dt>
        <dd className="border-t border-neutral-900 pt-2 text-base font-semibold">{money.format(quote.totalInclVat)}</dd>
      </dl>
      <div className="grid gap-6 sm:grid-cols-2">
        <Signature title="Validé par Brévane" name={job.approvedBy} />
        <Signature title="Bon pour accord, le client" name={job.signedBy} />
      </div>
      <footer className="text-[11px] leading-4 text-neutral-500">
        Démonstration. Pour Brévane, SIRET, numéro de TVA et échéance de paiement : absents des données, à compléter avant envoi.
      </footer>
    </article>
  );
}
