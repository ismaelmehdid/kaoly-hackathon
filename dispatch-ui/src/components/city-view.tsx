import { useEffect, useLayoutEffect, useRef } from "react";
import { cn } from "cn";
import type { Job, Truck } from "@/api";

export type City = {
  setTrucks(trucks: Truck[]): void;
  setJobs(jobs: Job[]): void;
  select(technicianId: string | null): void;
  follow?(technicianId: string | null): void;
  partImage?(ref: string): string | null;
  dispose(): void;
};
type Handlers = { onSelect(id: string): void; onHover(id: string | null): void; onArrive(id: string): void };

// React does not own this element, so it can move between the page and the report.
const stage = Object.assign(document.createElement("div"), { className: "absolute inset-0" });

const MODULE = "/web/city.js"; // its own module, with three.js from the import map: not bundled

type Props = Handlers & {
  city: City | null; trucks: Truck[]; jobs: Job[]; selected: string | null;
  onReady(city: City): void; onMissing(): void;
};

export function CityView({ city, trucks, jobs, selected, ...handlers }: Props) {
  const home = useRef<HTMLDivElement>(null);
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    let created: City | undefined, gone = false;
    import(/* @vite-ignore */ MODULE)
      .then(({ createCity }) => {
        if (gone) return;
        home.current!.append(stage);
        created = createCity(stage, {
          onSelect: (id: string) => latest.current.onSelect(id),
          onHover: (id: string | null) => latest.current.onHover(id),
          onArrive: (id: string) => latest.current.onArrive(id),
        });
        latest.current.onReady(created!);
      })
      .catch((e) => { // no module or no WebGL: the rest of the page still works
        console.warn("City view unavailable:", e);
        latest.current.onMissing();
      });
    return () => { gone = true; created?.dispose(); stage.remove(); };
  }, []);
  useEffect(() => { city?.setTrucks(trucks); city?.setJobs(jobs); }, [city, trucks, jobs]);
  useEffect(() => { city?.select(selected); }, [city, selected]);

  return <div ref={home} className="absolute inset-0 isolate" />;
}

/** Holds the city while it is mounted, then puts it back. Nothing is drawn twice: there is one city and it moves here. */
export function CityWindow({ className }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const home = stage.parentElement;
    box.current!.append(stage);
    return () => { if (home) home.append(stage); else stage.remove(); };
  }, []);
  return <div ref={box} aria-hidden className={cn("pointer-events-none absolute inset-0 isolate", className)} />;
}
