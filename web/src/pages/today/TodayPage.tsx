import { Play, Plus } from "lucide-react";
import { Link } from "react-router";
import { errorMessage, useRoutineGroups, useRoutines, useSettings, type Routine } from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Page } from "../Page";
import { routineMeta } from "../routines/routineText";

const longDate = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric" });
const LOGGING_SOON = "Logging workouts arrives in the next update (M2).";

/**
 * Today (use case 18), without stats until M2/M3: Start from a routine (the
 * user's order, one marked Suggested by the API: the one gone longest
 * without being done, never-done first) and Start Empty Workout.
 */
export function TodayPage() {
  const routines = useRoutines();
  const groups = useRoutineGroups();
  const settings = useSettings();
  const list = routines.data ?? [];
  const groupName = (r: Routine) => groups.data?.find((g) => g.id === r.group_id)?.name;
  return (
    <Page
      title="Today"
      eyebrow={longDate.format(new Date())}
      actions={
        <Button variant="outline" disabled title={LOGGING_SOON}>
          <Plus aria-hidden /> Start Empty Workout
        </Button>
      }
    >
      <SectionCard
        title="This week"
        description={
          settings.data?.weekly_goal
            ? `Your goal is ${settings.data.weekly_goal} ${settings.data.weekly_goal === 1 ? "workout" : "workouts"} a week. Progress, streaks, volume and reps show here once you log workouts.`
            : "Progress, streaks, volume and reps show here once you log workouts."
        }
      />
      <SectionCard title="Start from a routine" description={LOGGING_SOON}>
        {routines.isError ? (
          <LoadError message={errorMessage(routines.error)} onRetry={() => void routines.refetch()} />
        ) : routines.isPending ? (
          <LoadingSection label="routines" />
        ) : list.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="m-0 text-muted-foreground">No routines yet. Build one from your exercises.</p>
            <Button asChild>
              <Link to="/routines/new">
                <Plus aria-hidden /> New routine
              </Link>
            </Button>
          </div>
        ) : (
          <ul aria-label="Routines" className="m-0 flex list-none flex-col gap-2 p-0">
            {list.map((r) => (
              <li
                key={r.id}
                aria-label={r.suggested ? `${r.name} (suggested)` : r.name}
                className={cn("flex min-h-15 items-center gap-3 rounded-xl border bg-background px-3.5 py-2.5", r.suggested && "border-primary")}
              >
                <Link to={`/routines?selected=${r.id}`} className="flex min-w-0 flex-1 flex-col gap-0.5 text-foreground no-underline">
                  <span className="flex flex-wrap items-center gap-2 font-semibold">
                    {r.name}
                    {r.suggested && <Badge>Suggested</Badge>}
                  </span>
                  <span className="text-[13px] text-muted-foreground">{[groupName(r), routineMeta(r)].filter(Boolean).join(" · ")}</span>
                </Link>
                <Button variant={r.suggested ? "default" : "outline"} disabled title={LOGGING_SOON} aria-label={`Start ${r.name}`}>
                  <Play aria-hidden /> Start
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </Page>
  );
}
