import { Wrench } from "lucide-react";
import { useContext } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PartPicture, PartPictures } from "@/components/part-picture";
import { Tip } from "@/components/tip";
import type { Truck } from "@/api";

const KINDS = ["REGUL", "ELECV", "COMP", "POMPE", "VEVAP", "JOINT", "CONTA", "SONDE", "VCOND", "FLUID"];

// "Pompe de vidange Frigonord 100" and "Pompe de vidange Kalda 107" are both a "Pompe de vidange"
function kindName(names: string[]) {
  const [first, ...rest] = names.map((n) => n.split(" "));
  let i = 0;
  while (i < first.length && rest.every((w) => w[i] === first[i])) i++;
  return first.slice(0, i).join(" ") || names[0];
}

export function PartsLegend({ trucks }: { trucks: Truck[] }) {
  const picture = useContext(PartPictures);
  const stock = trucks.flatMap((t) => t.stock);
  const kinds = KINDS.map((kind) => stock.filter((s) => s.ref.split("-")[0] === kind)).filter(([s]) => s && picture(s.ref));
  if (!kinds.length) return null;
  return (
    <Popover>
      <Tip text="Parts"><PopoverTrigger render={<Button variant="ghost" size="icon" aria-label="Parts" />}><Wrench /></PopoverTrigger></Tip>
      <PopoverContent align="end" className="w-80 gap-2">
        {kinds.map((items) => (
          <div key={items[0].ref} className="flex items-center gap-3">
            <PartPicture part={items[0].ref} />{kindName([...new Set(items.map((s) => s.name))])}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
