import { RotateCcw, Truck as Van } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { CaseDialog, DIAGNOSIS, ON_SITE, QUOTE, reached, REQUEST, TECHNICIAN } from "@/components/case-dialog";
import { type City, CityView, type Thought } from "@/components/city-view";
import { JobDetail } from "@/components/job-detail";
import { NewRequest } from "@/components/new-request";
import { PartPictures } from "@/components/part-picture";
import { PartsLegend } from "@/components/parts-legend";
import { RequestsSidebar } from "@/components/requests-sidebar";
import { Tip } from "@/components/tip";
import { VanCard } from "@/components/van-card";
import { type Agency, day, http, type Job, type LiveStep, mcp, message, type OpenRequest, openRequests, pollLive, type State, technicianOf } from "@/api";

type Times = Partial<Record<LiveStep["step"], number>>;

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
  const [current, setCurrent] = useState<{ id: string; step: number; times: Times } | null>(null); // the case in the dialog
  const [driving, setDriving] = useState<{ jobId: string; technicianId: string; times: Times } | null>(null); // the van the camera follows
  const [held, setHeld] = useState<{ id: string } | { known: Set<string> } | null>(null); // a new job stays out of the list and the city until its van leaves
  const [asked, setAsked] = useState<Record<string, string>>({}); // job to the Telegram bot that asked its technician; by creation time, ids start again after a reset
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
    .filter((j) => !held || ("id" in held ? j.id !== held.id : j.source !== "cron" || held.known.has(j.id)))
    .sort((a, b) => b.id.localeCompare(a.id)), [state, held]);
  const thought = useMemo(() => {
    if (!open || !held || open.plan.customer.agency !== agency) return null;
    const { customer, partRefs, technicians } = open.plan, at = current!.step;
    return { customer, city: { customerId: customer.id, ref: at >= DIAGNOSIS ? partRefs[0] : undefined, technicians: at >= TECHNICIAN ? technicians : undefined } as Thought };
  }, [open, held, current, agency]);
  const cityJobs = useMemo(() => {
    const shown = jobs.filter((j) => j.plan.customer.agency === agency);
    // the store of the request being decided is already marked; no van is on the way yet
    const pending = thought && { id: "JOB-9999", status: "scheduled", plan: { customer: thought.customer, partRefs: [] as string[] }, appointment: null };
    return pending ? [...shown, pending as unknown as Job] : shown;
  }, [jobs, agency, thought]);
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
  const openCase = (job: Job, step: number, times = {}) => { selectJob(job); setDriving(null); setCurrent({ id: job.id, step, times }); };
  const added = async (job?: Job) => {
    if (job) setHeld({ id: job.id });
    await refresh();
    if (job) openCase(job, REQUEST);
  };
  // no MCP tool ingests the feed: the server exposes it over HTTP, with the time each step took
  const next = () => act(async () => {
    const known = new Set(state!.jobs.map((j) => j.id)), times: Partial<Record<LiveStep["step"], number>> = {};
    let job: Job | null = null;
    setHeld({ known });
    try {
      for await (const step of pollLive()) {
        times[step.step] = step.ms;
        if (step.step === "done") job = step.job;
      }
      await refresh();
    } finally { setHeld(job && { id: job.id }); }
    if (job) openCase(job, REQUEST, times);
  });
  const reset = () => act(async () => { await http("/api/reset", {}); clear(); setHeld(null); setCurrent(null); setDriving(null); });
  const step = (step: number) => setCurrent((c) => c && { ...c, step });
  const closeCase = () => { setCurrent(null); setHeld(null); };
  const drive = () => {
    const job = open!;
    setHeld(null); // from here the city shows the job
    if (!city?.follow) return step(ON_SITE);
    setDriving({ jobId: job.id, technicianId: technicianOf(job), times: current!.times });
    setCurrent(null);
  };
  const arrive = () => { if (driving) { setDriving(null); setCurrent({ id: driving.jobId, step: ON_SITE, times: driving.times }); } };
  const onArrive = (technicianId: string) => { if (technicianId === driving?.technicianId) setTimeout(() => arrived.current(technicianId), 1500); }; // time to see it park
  const arrived = useRef<(id: string) => void>(() => {});
  arrived.current = (id) => { if (id === driving?.technicianId) arrive(); };
  // the van is in the city once CityView has passed the job on: its effects run before this one
  useEffect(() => { city?.follow?.(driving?.technicianId ?? null); }, [city, driving]);

  const drivingJob = driving && state?.jobs.find((j) => j.id === driving.jobId);
  const shownTruck = trucks.find((t) => t.technicianId === (pinned ? truckId : hovered));
  const job = driving ? undefined : jobs.find((j) => j.id === jobId); // the city gets the whole width while the van drives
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
                : <CityView city={city} trucks={trucks} jobs={cityJobs} thought={thought?.city ?? null} selected={truckId}
                    onReady={setCity} onMissing={() => setNoCity(true)} onSelect={openTruck} onHover={setHovered} onArrive={onArrive} />}
              {drivingJob && (
                <Card className="absolute inset-x-4 bottom-4 z-10 mx-auto max-w-xl shadow-lg">
                  <CardContent className="flex items-center gap-4">
                    <Van className="size-6 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{drivingJob.appointment!.technicianName} is on the way to {drivingJob.plan.customer.name}</div>
                      <div className="text-muted-foreground tabular-nums">{day(drivingJob.appointment!.date)}, {drivingJob.appointment!.slot}</div>
                    </div>
                    <Button variant="outline" onClick={arrive}>Skip</Button>
                  </CardContent>
                </Card>
              )}
              {state && shownTruck && !driving && <VanCard key={shownTruck.technicianId} truck={shownTruck} date={state.date} onClose={pinned ? closeTruck : undefined} />}
            </div>
            {job && ( // over the city; on a phone under it, or it would hide the van
              <aside className="z-10 max-md:h-[58%] max-md:p-4 max-md:pt-0 md:pointer-events-none md:absolute md:inset-y-4 md:right-4 md:w-96 md:*:pointer-events-auto md:*:shadow-lg">
                <JobDetail key={job.id} job={job} busy={busy} onClose={clear} onTruck={() => { selectJob(job); setPinned(true); }} onOpen={() => openCase(job, reached(job))} />
              </aside>
            )}
          </div>
        </SidebarInset>
      </SidebarProvider>
      {open && current && (
        <CaseDialog key={open.id} asked={asked[open.createdAt] ?? null} job={open} step={current.step} times={current.times} busy={busy} onStep={step} onClose={closeCase} onDrive={drive}
          onVisited={(usedPartRefs) => act(async () => { await mcp("complete_visit", { jobId: open.id, usedPartRefs }); setAsked(({ [open.createdAt]: _, ...others }) => others); await refresh(); step(QUOTE); })}
          onAsk={() => act(async () => {
            const { username } = await http<{ username: string }>(`/api/jobs/${open.id}/ask`, {});
            setAsked((all) => ({ ...all, [open.createdAt]: username }));
          })}
          onApprove={(by) => act(() => mcp("approve_quote", { jobId: open.id, by }))}
          onSign={(signer) => act(() => mcp("sign_quote", { jobId: open.id, signer }))} />
      )}
    </PartPictures>
  );
}
