import { Snowflake } from "lucide-react";
import type { ReactNode } from "react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Connect } from "@/components/connect";
import { Tip } from "@/components/tip";
import { day, type Job, type OpenRequest, type Truck } from "@/api";

const GROUPS: [Job["status"], string][] = [["scheduled", "To visit"], ["quoted", "To approve"], ["approved", "To sign"], ["signed", "Done"]];
const shortDay = (iso: string) => day(iso).split(" ").slice(1).join(" ");

function Group({ label, count, children }: { label: string; count: ReactNode; children: ReactNode }) {
  return count !== 0 && (
    <SidebarGroup>
      <SidebarGroupLabel className="justify-between">{label}<span className="tabular-nums">{count}</span></SidebarGroupLabel>
      <SidebarGroupContent><SidebarMenu>{children}</SidebarMenu></SidebarGroupContent>
    </SidebarGroup>
  );
}

const Line = ({ name, end }: { name: string; end?: string | false | null }) => (
  <><span className="flex-1 truncate">{name}</span>{end && <span className="shrink-0 text-muted-foreground tabular-nums">{end}</span>}</>
);

type Props = {
  jobs: Job[]; selected: string | null; onSelect(job: Job): void;
  planned: OpenRequest[]; onPlanned(request: OpenRequest): void;
  trucks: Truck[]; truckId: string | null; onTruck(id: string): void;
};

export function RequestsSidebar({ jobs, selected, onSelect, planned, onPlanned, trucks, truckId, onTruck }: Props) {
  const { setOpenMobile } = useSidebar();
  const technicians = [...trucks].sort((a, b) => Number(b.working) - Number(a.working) || a.name.localeCompare(b.name));
  return (
    <Sidebar>
      <SidebarHeader className="h-14 justify-center border-b px-4">
        <Tip text="Sends the right technician with the right parts">
          <h1 className="flex w-fit items-center gap-2.5 font-semibold">
            <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground"><Snowflake className="size-4" /></span>
            Brévane Dispatch
          </h1>
        </Tip>
      </SidebarHeader>
      <Tabs defaultValue="requests" className="min-h-0 flex-1 gap-0">
        <div className="p-2 pb-0">
          <TabsList className="w-full">
            <TabsTrigger value="requests">Requests</TabsTrigger>
            <TabsTrigger value="technicians">Technicians</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="requests" render={<SidebarContent />}>
          {GROUPS.map(([status, label]) => {
            const group = jobs.filter((j) => j.status === status);
            return (
              <Group key={status} label={label} count={group.length}>
                {group.map((job) => (
                  <SidebarMenuItem key={job.id}>
                    <SidebarMenuButton isActive={job.id === selected} onClick={() => { onSelect(job); setOpenMobile(false); }}>
                      <Line name={job.plan.customer.name} end={job.appointment && shortDay(job.appointment.date)} />
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </Group>
            );
          })}
          <Group label="Planned" count={planned.length}>
            {planned.map((r) => (
              <SidebarMenuItem key={r.id}>
                <SidebarMenuButton onClick={() => { onPlanned(r); setOpenMobile(false); }}>
                  <Line name={r.customerName} end={shortDay(r.date)} />
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </Group>
        </TabsContent>
        <TabsContent value="technicians" render={<SidebarContent />}>
          <Group label="Name" count="Jobs">
            {technicians.map((t) => (
              <SidebarMenuItem key={t.technicianId}>
                <SidebarMenuButton isActive={t.technicianId === truckId} onClick={() => { onTruck(t.technicianId); setOpenMobile(false); }}>
                  <Line name={t.name} end={t.working ? String(t.jobsThatDay) : "Off"} />
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </Group>
        </TabsContent>
      </Tabs>
      <SidebarFooter className="border-t"><Connect /></SidebarFooter>
    </Sidebar>
  );
}
