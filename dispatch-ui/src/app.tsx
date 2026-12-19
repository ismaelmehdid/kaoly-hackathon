import { RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type City, CityView } from "@/components/city-view";
import { Connect } from "@/components/connect";
import { JobCard } from "@/components/job-card";
import { MapView } from "@/components/map-view";
import { NameDialog } from "@/components/name-dialog";
import { NewRequest } from "@/components/new-request";
import { PartPictures } from "@/components/part-picture";
import { PartsLegend } from "@/components/parts-legend";
import { Tip } from "@/components/tip";
import { VanCard } from "@/components/van-card";
import { type Agency, http, type Job, mcp, message, type State, technicianOf } from "@/api";

const phone = matchMedia("(max-width: 767px)");
const usePhone = () => useSyncExternalStore(
  (changed) => { phone.addEventListener("change", changed); return () => phone.removeEventListener("change", changed); },
  () => phone.matches);

function Switch<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange(value: T): void }) {
  return (
    <ToggleGroup aria-label={label} variant="outline" spacing={0} className="bg-background" value={[value]}
      onValueChange={([next]) => next && onChange(next as T)}>
      {options.map(([id, text]) => <ToggleGroupItem key={id} value={id}>{text}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [agency, setAgency] = useState<Agency>("idf");
  const [view, setView] = useState<"city" | "map">("city");
  const [city, setCity] = useState<City | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [truckId, setTruckId] = useState<string | null>(null); // highlighted
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [asking, setAsking] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const drawn = useRef("");
  const isPhone = usePhone();

  const refresh = useCallback(async () => {
    const next = await http<State>("/api/state"), text = JSON.stringify(next);
    if (text !== drawn.current) { drawn.current = text; setState(next); }
  }, []);
  useEffect(() => {
    let timer = 0, gone = false;
    const tick = async () => {
      try { await refresh(); toast.dismiss("poll"); }
      catch (e) { toast.error(`Server error: ${message(e)}`, { id: "poll", duration: Infinity }); }
      if (!gone) timer = window.setTimeout(tick, 2000);
    };
    tick();
    return () => { gone = true; clearTimeout(timer); };
  }, [refresh]);

  const trucks = useMemo(() => state?.trucks.filter((t) => t.agency === agency) ?? [], [state, agency]);
  const jobs = useMemo(() => [...(state?.jobs ?? [])].sort((a, b) => b.id.localeCompare(a.id)), [state]);
  const shownJobs = useMemo(() => jobs.filter((j) => j.plan.customer.agency === agency), [jobs, agency]);
  const pictures = useCallback((ref: string) => city?.partImage?.(ref) ?? null, [city]);

  const selectJob = (job: Job) => {
    setJobId(job.id);
    setTruckId(technicianOf(job));
    setAgency(job.plan.customer.agency);
    setPinned(false);
  };
  const openTruck = useCallback((id: string) => {
    setTruckId(id);
    setPinned(true);
    setJobId((current) => {
      const job = state?.jobs.find((j) => j.id === current);
      return job && technicianOf(job) === id ? current : null;
    });
  }, [state]);
  const closeTruck = useCallback(() => {
    setPinned(false);
    if (!jobId) setTruckId(null);
  }, [jobId]);
  useEffect(() => {
    if (!pinned) return;
    const opened = performance.now();
    let down = [0, 0];
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) closeTruck(); };
    const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY]; };
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest("#van, [role=dialog]")) return;
      // not the click that opened the card, and not a drag of the city or the map
      if (e.timeStamp - opened > 300 && Math.hypot(e.clientX - down[0], e.clientY - down[1]) <= 5) closeTruck();
    };
    addEventListener("keydown", onKey);
    addEventListener("pointerdown", onDown, true);
    addEventListener("click", onClick);
    return () => { removeEventListener("keydown", onKey); removeEventListener("pointerdown", onDown, true); removeEventListener("click", onClick); };
  }, [pinned, truckId, closeTruck]);

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try { await action(); await refresh(); }
    catch (e) { toast.error(message(e)); }
    finally { setBusy(false); }
  };
  const added = async (job?: Job) => {
    await refresh();
    if (job) selectJob(job);
    list.current?.scrollTo({ top: 0 });
  };
  // no MCP tool ingests the feed: the contract exposes it as POST /api/poll
  const next = () => act(async () => added((await http<{ ingested: Job[] }>("/api/poll", { limit: 1 })).ingested[0]));
  const reset = () => act(async () => { await http("/api/reset", {}); setJobId(null); setTruckId(null); setPinned(false); });
  const advance = (job: Job) => (job.status === "scheduled" ? act(() => mcp("complete_visit", { jobId: job.id })) : setAsking(job));
  const named = (name: string) => {
    const job = asking!;
    setAsking(null);
    act(() => (job.status === "quoted" ? mcp("approve_quote", { jobId: job.id, by: name }) : mcp("sign_quote", { jobId: job.id, signer: name })));
  };

  const shownTruck = trucks.find((t) => t.technicianId === (pinned ? truckId : hovered));
  return (
    <PartPictures value={pictures}>
      <ResizablePanelGroup className="h-dvh!" orientation={isPhone ? "vertical" : "horizontal"}>
        <ResizablePanel className="relative" minSize={isPhone ? "25%" : "400px"}>
          <CityView city={city} hidden={view !== "city"} trucks={trucks} jobs={shownJobs} selected={truckId}
            onReady={setCity} onMissing={() => setView("map")} onSelect={openTruck} onHover={setHovered} />
          <MapView hidden={view !== "map"} agency={agency} trucks={trucks} job={jobs.find((j) => j.id === jobId)} selected={truckId} onSelect={openTruck} />
          <header className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-2 bg-linear-to-b from-background p-4 *:pointer-events-auto">
            <Tip text="MCP server: the right technician with the right parts">
              <h1 className="mr-auto font-semibold max-md:basis-full">Brévane Dispatch</h1>
            </Tip>
            {city && <PartsLegend trucks={state?.trucks ?? []} />}
            {city && <Switch<"city" | "map"> label="View" value={view} options={[["city", "City"], ["map", "Map"]]} onChange={setView} />}
            <Switch<Agency> label="Agency" value={agency} options={[["idf", "Paris"], ["lyon", "Lyon"]]}
              onChange={(a) => { setAgency(a); setJobId(null); setTruckId(null); setPinned(false); }} />
          </header>
          {state && shownTruck && (view === "city" || pinned) && <VanCard key={shownTruck.technicianId} truck={shownTruck} date={state.date} onClose={pinned ? closeTruck : undefined} />}
        </ResizablePanel>
        <ResizableHandle withHandle={isPhone} />
        <ResizablePanel className="flex! flex-col" groupResizeBehavior={isPhone ? "preserve-relative-size" : "preserve-pixel-size"} defaultSize={isPhone ? "50%" : "380px"} minSize={isPhone ? "20%" : "340px"} maxSize={isPhone ? "75%" : "560px"}>
          <div className="grid gap-4 border-b p-4">
            <Connect />
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" disabled={busy || !state || state.feed.ingested >= state.feed.total} onClick={next}>Next request</Button>
              <NewRequest onJob={added} />
              <Tip text="Reset. A server restart also resets.">
                <Button variant="outline" size="icon" aria-label="Reset" disabled={busy} onClick={reset}><RotateCcw /></Button>
              </Tip>
            </div>
          </div>
          <div ref={list} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            {jobs.map((job) => (
              <JobCard key={job.id} job={job} selected={job.id === jobId} busy={busy}
                onSelect={() => selectJob(job)} onTruck={() => { selectJob(job); setPinned(true); }} onNext={() => advance(job)} />
            ))}
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {asking && <NameDialog title={asking.status === "quoted" ? "Approve quote" : "Customer signs"} onClose={() => setAsking(null)} onName={named} />}
    </PartPictures>
  );
}
