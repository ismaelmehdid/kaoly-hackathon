import { Snowflake } from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar,
} from "@/components/ui/sidebar";
import { Connect } from "@/components/connect";
import { Tip } from "@/components/tip";
import { day, type Job } from "@/api";

const GROUPS: [Job["status"], string][] = [["scheduled", "To visit"], ["quoted", "To approve"], ["approved", "To sign"], ["signed", "Done"]];

export function RequestsSidebar({ jobs, selected, onSelect }: { jobs: Job[]; selected: string | null; onSelect(job: Job): void }) {
  const { setOpenMobile } = useSidebar();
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
      <SidebarContent>
        {!jobs.length && <SidebarGroup><SidebarGroupLabel>No requests yet</SidebarGroupLabel></SidebarGroup>}
        {GROUPS.map(([status, label]) => {
          const group = jobs.filter((j) => j.status === status);
          return group.length > 0 && (
            <SidebarGroup key={status}>
              <SidebarGroupLabel className="justify-between">{label}<span className="tabular-nums">{group.length}</span></SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.map((job) => (
                    <SidebarMenuItem key={job.id}>
                      <SidebarMenuButton isActive={job.id === selected} onClick={() => { onSelect(job); setOpenMobile(false); }}>
                        <span className="flex-1 truncate">{job.plan.customer.name}</span>
                        {job.appointment && <span className="shrink-0 text-muted-foreground">{day(job.appointment.date).split(" ").slice(1).join(" ")}</span>}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          );
        })}
      </SidebarContent>
      <SidebarFooter className="border-t"><Connect /></SidebarFooter>
    </Sidebar>
  );
}
