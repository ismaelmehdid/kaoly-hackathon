import { RotateCcw } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type City, CityView } from "@/components/city-view";
import { JobDetail } from "@/components/job-detail";
import { NewRequest } from "@/components/new-request";
import { PartPictures } from "@/components/part-picture";
import { PartsLegend } from "@/components/parts-legend";
import { type ReportTab, RequestReport } from "@/components/request-report";
import { RequestsSidebar } from "@/components/requests-sidebar";
import { Tip } from "@/components/tip";
import { VanCard } from "@/components/van-card";
import { type Agency, day, http, type Job, mcp, message, type OpenRequest, openRequests, pollLive, type State, technicianOf } from "@/api";

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [agency, setAgency] = useState<Agency>("idf");
  const [city, setCity] = useState<City | null>(null);
  const [noCity, setNoCity] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [truckId, setTruckId] = useState<string | null>(null); // highlighted
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requests, setRequests] = useState<OpenRequest[]>([]);
  const [planned, setPlanned] = useState<OpenRequest | null>(null); // the one New request opens with
  const [current, setCurrent] = useState<{ id: string; tab: ReportTab } | null>(null); // the request in the report
  const [driving, setDriving] = useState<{ jobId: string; technicianId: string; arrived: boolean } | null>(null); // a new request: its van is on the way, then there
  const drawn = useRef("");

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

  useEffect(() => { openRequests().then(setRequests, (e) => toast.error(message(e))); }, []);

  const trucks = useMemo(() => state?.trucks.filter((t) => t.agency === agency) ?? [], [state, agency]);
  const open = state?.jobs.find((j) => j.id === current?.id);
  const jobs = useMemo(() => [...(state?.jobs ?? [])]
    .sort((a, b) => b.id.localeCompare(a.id)), [state]);
  const cityJobs = useMemo(() => jobs.filter((j) => j.plan.customer.agency === agency), [jobs, agency]);
  const waiting = useMemo(() => {
    const taken = new Set(state?.jobs.map((j) => j.request.machineId));
    return requests.filter((r) => !taken.has(r.machineId));
  }, [requests, state]);
  const pictures = useCallback((ref: string) => city?.partImage?.(ref) ?? null, [city]);

  const clear = () => { setJobId(null); setTruckId(null); setPinned(false); };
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
      // not the click that opened the card, and not a drag of the city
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
  const openReport = (job: Job, tab: ReportTab) => { selectJob(job); setCurrent({ id: job.id, tab }); };
  const added = async (job?: Job) => {
    await refresh();
    if (!job) return;
    openReport(job, "overview");
    setDriving(city?.follow ? { jobId: job.id, technicianId: technicianOf(job), arrived: false } : null);
  };
  // no MCP tool ingests the feed: the server exposes it over HTTP
  const next = () => act(async () => {
    for await (const step of pollLive()) if (step.step === "done") await added(step.job ?? undefined);
  });
  const reset = () => act(async () => { await http("/api/reset", {}); clear(); setCurrent(null); setDriving(null); });
  const ask = (jobId: string) => http(`/api/jobs/${jobId}/ask`, {});
  const arrive = () => {
    if (!driving || driving.arrived) return;
    setDriving({ ...driving, arrived: true });
    ask(driving.jobId).then(refresh, () => {}); // no phone yet: the report says how to connect one and has the button
  };
  const arrived = useRef(arrive);
  arrived.current = arrive;
  useEffect(() => { // the van may have another stop first, or the page may be in the background: do not wait for ever
    const timer = driving && !driving.arrived && setTimeout(() => arrived.current(), 45_000);
    return () => { if (timer) clearTimeout(timer); };
  }, [driving]);
  const followed = open && current!.tab === "overview" ? technicianOf(open) : null;
  // the van is in the city once CityView has passed the job on: its effects run before this one
  useEffect(() => { city?.follow?.(followed); }, [city, followed]);

  const shownTruck = trucks.find((t) => t.technicianId === (pinned ? truckId : hovered));
  const job = jobs.find((j) => j.id === jobId);
  return (
    <PartPictures value={pictures}>
      <SidebarProvider className="h-dvh min-h-0" style={{ "--sidebar-width": "18rem" } as CSSProperties}>
        <RequestsSidebar jobs={jobs} selected={jobId} onSelect={selectJob} planned={waiting} onPlanned={setPlanned}
          trucks={trucks} truckId={truckId} onTruck={openTruck} />
        <SidebarInset className="min-w-0 overflow-hidden">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 max-md:gap-1 max-md:px-3">
            <SidebarTrigger className="-ml-1.5" />
            <ToggleGroup aria-label="Agency" variant="outline" spacing={0} className="mr-auto" value={[agency]}
              onValueChange={([a]) => { if (a) { setAgency(a as Agency); clear(); } }}>
              <ToggleGroupItem value="idf">Paris</ToggleGroupItem>
              <ToggleGroupItem value="lyon">Lyon</ToggleGroupItem>
            </ToggleGroup>
            <PartsLegend trucks={state?.trucks ?? []} />
            <Tip text="Reset. A server restart also resets.">
              <Button variant="ghost" size="icon" aria-label="Reset" disabled={busy} onClick={reset}><RotateCcw /></Button>
            </Tip>
            <NewRequest planned={planned} onClosed={() => setPlanned(null)} onJob={added} />
            <Button disabled={busy || !state || state.feed.ingested >= state.feed.total} onClick={next}>Next request</Button>
          </header>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div className="relative min-h-0 flex-1">
              {noCity
                ? <Empty className="h-full"><EmptyHeader><EmptyTitle>3D view needs WebGL</EmptyTitle></EmptyHeader></Empty>
                : <CityView city={city} trucks={trucks} jobs={cityJobs} selected={truckId}
                    onReady={setCity} onMissing={() => setNoCity(true)} onSelect={openTruck} onHover={setHovered} onArrive={(id) => { if (id === driving?.technicianId) arrive(); }} />}
              {state && shownTruck && <VanCard key={shownTruck.technicianId} truck={shownTruck} date={state.date} onClose={pinned ? closeTruck : undefined} />}
            </div>
            {job && ( // over the city; on a phone under it, or it would hide the van
              <aside className="z-10 max-md:h-[58%] max-md:p-4 max-md:pt-0 md:pointer-events-none md:absolute md:inset-y-4 md:right-4 md:w-96 md:*:pointer-events-auto md:*:shadow-lg">
                <JobDetail key={job.id} job={job} onClose={clear} onTruck={() => { selectJob(job); setPinned(true); }} onOpen={(tab) => openReport(job, tab)} />
              </aside>
            )}
          </div>
        </SidebarInset>
      </SidebarProvider>
      {open && current && (
        <RequestReport key={open.id} job={open} tab={current.tab} busy={busy} live={Boolean(city)} van={driving?.jobId !== open.id ? null : driving.arrived ? "arrived" : "driving"}
          onTab={(tab) => setCurrent({ id: open.id, tab })} onClose={() => setCurrent(null)} onAsk={() => act(() => ask(open.id))}
          onApprove={(by) => act(() => mcp("approve_quote", { jobId: open.id, by }))}
          onSign={(signer) => act(() => mcp("sign_quote", { jobId: open.id, signer }))} />
      )}
    </PartPictures>
  );
}
