"use client";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import type { PartSuggestion } from "@/lib/core/types";

const euro = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });

function Source({ part }: { part: PartSuggestion }) {
  if (part.source === "van") return <Badge>In the van: {part.inVan}</Badge>;
  if (part.source === "warehouse") return <Badge variant="secondary">From the warehouse: {part.inWarehouse}</Badge>;
  return <Badge variant="destructive">Order from the supplier</Badge>;
}

export function Parts(props: { parts: PartSuggestion[]; kept: string[]; onKeep: (refs: string[]) => void }) {
  const { parts, kept } = props;
  if (!parts.length) return <p className="text-muted-foreground">No part suggested for this machine and symptom.</p>;
  return (
    <>
      <ul className="divide-y">
        {parts.map((p) => (
          <li key={p.ref} className="flex items-start gap-3 py-2 first:pt-0">
            <Checkbox
              id={`part-${p.ref}`}
              className="mt-0.5"
              checked={kept.includes(p.ref)}
              onCheckedChange={(on) => props.onKeep(on ? [...kept, p.ref] : kept.filter((ref) => ref !== p.ref))}
            />
            <div className="grid min-w-0 flex-1 gap-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-4">
              <label htmlFor={`part-${p.ref}`} className="cursor-pointer">
                <span className="font-medium">{p.name}</span>
                <span className="block text-xs text-muted-foreground">{p.ref}</span>
              </label>
              <div className="tabular-nums sm:text-right">
                {Math.round(p.probability * 100)}% likely · {euro.format(p.price)}
              </div>
              <div className="flex flex-wrap gap-1.5 sm:col-span-2">
                <Source part={p} />
                {p.reorder && <Badge variant="outline">Reorder: stock falls below {p.reorderLevel}</Badge>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">Ticked parts stay on the job and on the quote.</p>
    </>
  );
}
