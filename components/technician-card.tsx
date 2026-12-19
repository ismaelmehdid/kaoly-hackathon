"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { TechnicianRank } from "@/lib/core/types";

const TOP = 5;

export function Technicians(props: {
  technicians: TechnicianRank[];
  selectedId: string;
  assignedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { technicians, selectedId, assignedId } = props;
  const [all, setAll] = useState(false);
  const rows = technicians
    .map((t, i) => ({ ...t, rank: i + 1 }))
    .filter((t) => all || t.rank <= TOP || t.id === selectedId || t.id === assignedId);

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-10">
              <span className="sr-only">Rank</span>
            </TableHead>
            <TableHead>Technician</TableHead>
            <TableHead className="text-right">Score</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((t) => (
            <TableRow
              key={t.id}
              data-state={t.id === selectedId ? "selected" : undefined}
              className="cursor-pointer data-[state=selected]:bg-primary/10"
              onClick={() => props.onSelect(t.id)}
            >
              <TableCell className="align-top tabular-nums">
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="technician"
                    id={`tech-${t.id}`}
                    className="size-4 accent-primary outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
                    checked={t.id === selectedId}
                    onChange={() => props.onSelect(t.id)}
                  />
                  {t.rank}
                </span>
              </TableCell>
              <TableCell className="whitespace-normal">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <label htmlFor={`tech-${t.id}`} className="cursor-pointer font-medium">
                    {t.name}
                  </label>
                  <span className="text-muted-foreground">{t.level}</span>
                  {t.id === assignedId && <Badge variant="outline">Assigned by Brévane</Badge>}
                </span>
                <span className="block text-xs text-muted-foreground tabular-nums">{t.reasons.join(" · ")}</span>
              </TableCell>
              <TableCell className="text-right align-top font-medium tabular-nums">{Math.round(t.score)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {assignedId && !technicians.some((t) => t.id === assignedId) && (
        <p className="mt-2 text-xs text-muted-foreground">
          Brévane&apos;s dispatcher assigned {assignedId}, who is not on the roster as working that day.
        </p>
      )}
      {technicians.length > TOP && (
        <Button size="xs" variant="ghost" className="mt-2" onClick={() => setAll(!all)}>
          {all ? `Show the top ${TOP}` : `Show all ${technicians.length} technicians working that day`}
        </Button>
      )}
    </>
  );
}
