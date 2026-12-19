import { useEffect, useRef } from "react";
import { cn } from "cn";
import type { Job, Truck } from "@/api";

export type City = {
  setTrucks(trucks: Truck[]): void;
  setJobs(jobs: Job[]): void;
  select(technicianId: string | null): void;
  think?(thought: Thought | null): void;
  partImage?(ref: string): string | null;
  dispose(): void;
};
// A request being decided: the city shows its part above the store, then links every technician compared.
export type Thought = { customerId: string; ref?: string; technicians?: { id: string; name: string; score: number }[] };
type Handlers = { onSelect(id: string): void; onHover(id: string | null): void };

const MODULE = "/web/city.js"; // its own module, with three.js from the import map: not bundled

type Props = Handlers & {
  city: City | null; hidden: boolean; trucks: Truck[]; jobs: Job[]; thought: Thought | null; selected: string | null;
  onReady(city: City): void; onMissing(): void;
};

export function CityView({ city, hidden, trucks, jobs, thought, selected, ...handlers }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    let created: City | undefined, gone = false;
    import(/* @vite-ignore */ MODULE)
      .then(({ createCity }) => {
        if (gone) return;
        created = createCity(box.current, {
          onSelect: (id: string) => latest.current.onSelect(id),
          onHover: (id: string | null) => latest.current.onHover(id),
        });
        latest.current.onReady(created!);
      })
      .catch((e) => { // no module or no WebGL: the page stays on the map
        console.warn("City view unavailable:", e);
        latest.current.onMissing();
      });
    return () => { gone = true; created?.dispose(); };
  }, []);
  useEffect(() => { city?.setTrucks(trucks); city?.setJobs(jobs); }, [city, trucks, jobs]);
  useEffect(() => { city?.think?.(thought); }, [city, thought]);
  useEffect(() => { city?.select(selected); }, [city, selected]);

  return <div ref={box} className={cn("absolute inset-0 isolate", hidden && "invisible")} />;
}
