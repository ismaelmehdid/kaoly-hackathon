import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Minus, Plus } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { type Agency, type Job, type Truck, technicianOf } from "@/api";

const VIEWS: Record<Agency, [[number, number], number]> = { idf: [[48.86, 2.35], 10], lyon: [[45.76, 4.85], 11] };
const LINE = "oklch(0.922 0 0)"; // --primary

type Props = { hidden: boolean; agency: Agency; trucks: Truck[]; job?: Job; selected: string | null; onSelect(id: string): void };

export function MapView({ hidden, agency, trucks, job, selected, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map>(null);
  const layer = useRef<L.LayerGroup>(null);

  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: false });
    m.attributionControl.setPrefix(false);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(m);
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    const watcher = new ResizeObserver(() => m.invalidateSize());
    watcher.observe(box.current!);
    return () => { watcher.disconnect(); m.remove(); };
  }, []);

  useEffect(() => { map.current?.setView(...VIEWS[agency]); }, [agency]);

  useEffect(() => {
    const group = layer.current!.clearLayers();
    const seen: Record<string, number> = {};
    for (const t of trucks) {
      const { lat, lon } = t.position, on = t.technicianId === selected;
      const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
      // trucks sharing a spot are laid out on rings, in screen pixels
      let i = (seen[key] = (seen[key] ?? -1) + 1), ring = 0, size = 1;
      while (i >= size) { i -= size; ring++; size = ring * 8; }
      const angle = (2 * Math.PI * i) / size;
      if (on) ring = 0; // the selected truck sits on its true position, where the route line starts
      const icon = L.divIcon({
        className: cn("rounded-full border-2 border-background", on ? "bg-primary ring-3 ring-ring" : t.working ? "bg-muted-foreground" : "bg-muted"),
        iconSize: on ? [16, 16] : [12, 12],
        iconAnchor: [(on ? 8 : 6) - ring * 15 * Math.cos(angle), (on ? 8 : 6) - ring * 15 * Math.sin(angle)],
      });
      L.marker([lat, lon], { icon, title: t.name, zIndexOffset: on ? 1000 : t.working ? 100 : 0 })
        .on("click", () => onSelect(t.technicianId)).addTo(group);
    }
    const from = job && trucks.find((t) => t.technicianId === technicianOf(job))?.position, to = job?.position;
    if (from && to) {
      L.polyline([[from.lat, from.lon], [to.lat, to.lon]], { color: LINE, weight: 2 }).addTo(group);
      L.circleMarker([to.lat, to.lon], { radius: 6, color: LINE }).addTo(group);
    }
  }, [trucks, job, selected, onSelect]);

  return (
    <div className={cn("absolute inset-0 isolate", hidden && "invisible")}>
      <div ref={box} className="size-full" />
      <div className="absolute right-4 bottom-8 z-[1000] grid gap-1">
        <Button variant="secondary" size="icon" aria-label="Zoom in" onClick={() => map.current?.zoomIn()}><Plus /></Button>
        <Button variant="secondary" size="icon" aria-label="Zoom out" onClick={() => map.current?.zoomOut()}><Minus /></Button>
      </div>
    </div>
  );
}
