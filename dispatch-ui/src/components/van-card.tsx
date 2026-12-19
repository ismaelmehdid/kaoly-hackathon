import { X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { PartPicture } from "@/components/part-picture";
import { Tip } from "@/components/tip";
import { day, type Stock, type Truck } from "@/api";

// Several sizes share one name: the size at the end of the reference tells them apart.
function partName({ ref, name }: Stock) {
  const size = ref.split("-").pop()!;
  return name.endsWith(size) ? name : `${name} ${size}`;
}

// With onClose it is pinned; without, it follows the pointer over the city and lets it through.
export function VanCard({ truck, date, onClose }: { truck: Truck; date: string; onClose?: () => void }) {
  const jobs = truck.working ? `${truck.jobsThatDay} job${truck.jobsThatDay === 1 ? "" : "s"}` : "off";
  return (
    <Card id="van" size="sm" className={cn("absolute top-16 left-4 z-10 w-80 max-w-[calc(100%-2rem)] gap-2 shadow-lg max-md:top-auto max-md:bottom-4", !onClose && "pointer-events-none")}>
      <CardHeader>
        <Tip text={`${truck.level}, ${jobs} on ${day(date)}`}>
          <CardTitle className="w-fit">{truck.name}</CardTitle>
        </Tip>
        {onClose && (
          <CardAction>
            <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={onClose}><X /></Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="px-0">
        <ScrollArea className="h-72 max-md:h-16">
          <Table className="table-fixed">
            <TableBody>
              {truck.stock.map((s) => (
                <TableRow key={s.ref}>
                  <TableCell className="pl-3">
                    <div className="flex items-center gap-2.5">
                      <span className="size-7 shrink-0"><PartPicture part={s.ref} className="size-7" /></span>
                      <Tip text={s.ref}><span className="whitespace-normal">{partName(s)}</span></Tip>
                    </div>
                  </TableCell>
                  <TableCell className={cn("w-14 pr-4 text-right tabular-nums", s.quantity < s.kitTarget && "text-destructive")}>
                    <Tip text="In van / full kit"><span>{s.quantity}/{s.kitTarget}</span></Tip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ScrollArea>
      </CardContent>
    </Card>
  );
}
