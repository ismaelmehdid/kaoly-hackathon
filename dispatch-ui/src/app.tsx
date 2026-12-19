import { RotateCcw } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { type City, CityView, type Thought } from "@/components/city-view";
import { JobDetail } from "@/components/job-detail";
import { LiveDecision, PACE } from "@/components/live-decision";
import { NameDialog } from "@/components/name-dialog";
import { NewRequest } from "@/components/new-request";
import { PartPictures } from "@/components/part-picture";
import { PartsLegend } from "@/components/parts-legend";
import { RequestsSidebar } from "@/components/requests-sidebar";
import { Tip } from "@/components/tip";
import { VanCard } from "@/components/van-card";
import { type Agency, http, type Job, type LiveStep, mcp, message, pollLive, type State, technicianOf } from "@/api";

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [agency, setAgency] = useState<Agency>("idf");
  const [city, setCity] = useState<City | null>(null);
  const [noCity, setNoCity] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [truckId, setTruckId] = useState<string | null>(null); // highlighted
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [asking, setAsking] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<{ steps: LiveStep[]; known: Set<string> } | null>(null); // the request being decided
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

  const trucks = useMemo(() => state?.trucks.filter((t) => t.agency === agency) ?? [], [state, agency]);
  const jobs = useMemo(() => [...(state?.jobs ?? [])]
    .filter((j) => !live || j.source !== "cron" || live.known.has(j.id)) // the new job appears once its steps have been shown
    .sort((a, b) => b.id.localeCompare(a.id)), [state, live]);
  const thought = useMemo(() => {
    let customer, seen: Omit<Thought, "customerId"> = {};
    for (const s of live?.steps ?? []) {
      if (s.step === "received") customer = s.customer;
      if (s.step === "parts") seen = { ...seen, ref: s.partRefs[0] };
      if (s.step === "technicians") seen = { ...seen, technicians: s.technicians };
    }
    return customer && customer.agency === agency ? { customer, city: { customerId: customer.id, ...seen } } : null;
  }, [live, agency]);
  const cityJobs = useMemo(() => {
    const shown = jobs.filter((j) => j.plan.customer.agency === agency);
    // the store of the request being decided is already marked; no van is on the way yet
    const pending = thought && { id: "JOB-9999", status: "scheduled", plan: { customer: thought.customer, partRefs: [] as string[] }, appointment: null };
    return pending ? [...shown, pending as unknown as Job] : shown;
  }, [jobs, agency, thought]);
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
  const added = async (job?: Job) => {
    await refresh();
    if (job) selectJob(job);
  };
  // no MCP tool ingests the feed: the server exposes it over HTTP, step by step
  const next = () => act(async () => {
    const known = new Set(state!.jobs.map((j) => j.id)), steps: LiveStep[] = [];
    let job: Job | null = null;
    try {
      for await (const step of pollLive()) {
        if (step.step === "done") job = step.job;
        if (step.step === "received") { clear(); setAgency(step.customer.agency); }
        if (step.step !== "done" || steps.length) steps.push(step);
        if (steps.length) setLive({ steps: [...steps], known });
        await new Promise((shown) => setTimeout(shown, PACE[step.step].hold));
      }
      await refresh();
    } finally { setLive(null); }
    if (job) selectJob(job);
  });
  const reset = () => act(async () => { await http("/api/reset", {}); clear(); });
  const advance = (job: Job) => (job.status === "scheduled" ? act(() => mcp("complete_visit", { jobId: job.id })) : setAsking(job));
  const named = (name: string) => {
    const job = asking!;
    setAsking(null);
    act(() => (job.status === "quoted" ? mcp("approve_quote", { jobId: job.id, by: name }) : mcp("sign_quote", { jobId: job.id, signer: name })));
  };

  const shownTruck = trucks.find((t) => t.technicianId === (pinned ? truckId : hovered));
  const job = jobs.find((j) => j.id === jobId);
  return (
    <PartPictures value={pictures}>
      <SidebarProvider className="h-dvh min-h-0" style={{ "--sidebar-width": "18rem" } as CSSProperties}>
        <RequestsSidebar jobs={jobs} selected={jobId} onSelect={selectJob} />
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
            <NewRequest onJob={added} />
            <Button disabled={busy || !state || state.feed.ingested >= state.feed.total} onClick={next}>Next request</Button>
          </header>
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <div className="relative min-h-0 min-w-0 flex-1">
              {noCity
                ? <Empty className="h-full"><EmptyHeader><EmptyTitle>3D view needs WebGL</EmptyTitle></EmptyHeader></Empty>
                : <CityView city={city} trucks={trucks} jobs={cityJobs} thought={thought?.city ?? null} selected={truckId}
                    onReady={setCity} onMissing={() => setNoCity(true)} onSelect={openTruck} onHover={setHovered} />}
              {(live || job) && <div className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-linear-to-l from-background max-md:hidden" />}
              {state && shownTruck && <VanCard key={shownTruck.technicianId} truck={shownTruck} date={state.date} onClose={pinned ? closeTruck : undefined} />}
            </div>
            {(live || job) && (
              <aside className="shrink-0 p-4 max-md:h-[58%] max-md:pt-0 md:w-100 md:pl-0">
                {live ? <LiveDecision steps={live.steps} />
                  : job && <JobDetail key={job.id} job={job} busy={busy} onClose={clear} onTruck={() => { selectJob(job); setPinned(true); }} onNext={() => advance(job)} />}
              </aside>
            )}
          </div>
        </SidebarInset>
      </SidebarProvider>
      {asking && <NameDialog title={asking.status === "quoted" ? "Approve quote" : "Customer signs"} onClose={() => setAsking(null)} onName={named} />}
    </PartPictures>
  );
}
