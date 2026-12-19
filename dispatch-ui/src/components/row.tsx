import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Tip } from "@/components/tip";

// One fact: an icon whose tooltip names it, the value, and something short on the right.
export function Row({ icon: Icon, label, end, children }: { icon: LucideIcon; label: string; end?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <Tip text={label}>
        <span className="flex h-5 items-center"><Icon aria-label={label} className="size-4 text-muted-foreground" /></span>
      </Tip>
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {end && <div className="shrink-0 text-muted-foreground tabular-nums">{end}</div>}
    </div>
  );
}
