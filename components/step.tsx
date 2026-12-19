import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { ContractPlan } from "@/lib/core/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export const agencyName = { idf: "Paris / IDF", lyon: "Lyon" } as const;

export const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

export function Step(props: {
  n: number;
  title: string;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Card size="sm" role="region" aria-label={props.title} className={props.className}>
      <CardHeader>
        <CardTitle>
          <h2>
            <span className="mr-2 text-primary tabular-nums">{props.n}</span>
            {props.title}
          </h2>
        </CardTitle>
        {props.action && <CardAction>{props.action}</CardAction>}
      </CardHeader>
      <CardContent>{props.children}</CardContent>
    </Card>
  );
}

/** Body of a step that depends on the plan: waiting, loading, or the content dimmed while it reloads. */
export function PlanBody(props: { ready: boolean; loading: boolean; failed: boolean; children: React.ReactNode }) {
  if (props.ready)
    return (
      <div aria-busy={props.loading} className={cn("transition-opacity", props.loading && "opacity-50")}>
        {props.children}
      </div>
    );
  if (props.loading)
    return (
      <div aria-busy="true" aria-label="Loading" className="grid gap-2">
        <Skeleton className="h-8" />
        <Skeleton className="h-8" />
        <Skeleton className="h-8 w-2/3" />
      </div>
    );
  return (
    <p className="text-muted-foreground">
      {props.failed ? "No plan: see the error above." : "Needs a customer, a machine and a symptom."}
    </p>
  );
}

export function LoadError({ what, message, retry }: { what: string; message: string; retry: () => void }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>{what}</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        {message}
        <Button size="xs" variant="outline" onClick={retry}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

export function PlanBadge({ plan }: { plan: ContractPlan }) {
  return plan === "none" ? <Badge variant="outline">No contract</Badge> : <Badge>{plan}</Badge>;
}
