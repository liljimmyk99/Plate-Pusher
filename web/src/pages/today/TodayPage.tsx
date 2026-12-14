import { ChevronRight, Play, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  errorMessage,
  useCurrentWorkout,
  useFrequency,
  useRoutineGroups,
  useRoutines,
  useSettings,
  useStartWorkout,
  useWeekly,
  useWorkoutsInRange,
  type Routine,
  type Workout,
} from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatCount, formatVolume } from "@/lib/analytics";
import { addDays, dowLabel, localToday, weekStartOf } from "@/lib/dates";
import { goalProgress } from "@/lib/goal";
import { entryName, entryProgress, firstOpenEntry } from "@/lib/logging";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Page } from "../Page";
import { routineMeta } from "../routines/routineText";
import { SectionLabel } from "@/components/SectionLabel";

const longDate = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric" });
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The workout in progress: the largest thing on the screen, with Resume. */
function ResumeCard({ workout }: { workout: Workout }) {
  const [now] = useState(() => Date.now());
  const done = workout.entries.filter((e) => entryProgress(e).complete).length;
  const total = workout.entries.length;
  const next = workout.entries[firstOpenEntry(workout)];
  const minutes = workout.started_at ? Math.max(0, Math.round((now - new Date(workout.started_at).getTime()) / 60_000)) : 0;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <section
      aria-label="Workout in progress"
      className="flex flex-col gap-2.5 rounded-2xl border border-drop-border bg-drop p-4 text-foreground"
    >
      <div className="flex items-center gap-2">
        <span aria-hidden className="size-2 rounded-full bg-primary" />
        <SectionLabel className="text-drop-foreground">{`In progress · ${minutes} min`}</SectionLabel>
      </div>
      <h2 className="m-0 font-heading text-2xl font-semibold">{workout.routine_name ?? "Empty workout"}</h2>
      <p className="m-0 text-sm text-muted-foreground">
        {total ? `${done} of ${total} done${next && done < total ? ` · next: ${entryName(next)}` : ""}` : "No exercises yet"}
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-background/50" aria-hidden>
        <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <Button asChild className="h-13 text-base font-semibold">
        <Link to="/workout">Resume workout</Link>
      </Button>
    </section>
  );
}

/**
 * This week: goal progress, a Monday–Sunday strip of days trained, and the
 * weekly goal streak, volume and reps (the same numbers as Analytics).
 */
function ThisWeek({ goal }: { goal: number | undefined }) {
  const today = localToday();
  const monday = weekStartOf(today);
  const sunday = addDays(monday, 6);
  const week = useWorkoutsInRange(monday, sunday, 50);
  const freq = useFrequency(today, 1);
  // Tolerates a partial body (some tests fake only part of the API).
  const totals = useWeekly(monday, sunday).data?.weeks?.at(-1);
  const streak = freq.data?.goal_streak;
  const items = week.data?.items ?? [];
  const dates = new Set(items.map((w) => w.date));
  const count = items.length;
  const days = DAYS.map((l, i) => ({ l, date: addDays(monday, i) }));
  const trained = days.filter((d) => dates.has(d.date)).map((d) => DAY_NAMES[days.indexOf(d)]);
  return (
    <SectionCard
      title="This week"
      description={goal ? `Goal: ${goal} ${goal === 1 ? "workout" : "workouts"} a week.` : undefined}
      action={
        <Link to="/analytics" className="text-sm text-link">
          Analytics
        </Link>
      }
    >
      {week.isError ? (
        <LoadError message={errorMessage(week.error)} onRetry={() => void week.refetch()} />
      ) : (
        <div className="flex flex-wrap items-center gap-6">
          <p className="m-0 font-heading text-2xl font-semibold text-primary tabular-nums" aria-label={`${count} of ${goal ?? "?"} workouts this week`}>
            {goal ? goalProgress({ workouts: count, goal }) : count}
          </p>
          <div
            role="img"
            aria-label={trained.length ? `Trained ${trained.join(", ")}` : "No days trained yet this week"}
            className="flex min-w-48 flex-1 gap-1"
          >
            {days.map((d, i) => (
              <span key={d.date} className="flex flex-1 flex-col items-center gap-1">
                <span
                  className={cn(
                    "h-1.5 w-full rounded-full",
                    dates.has(d.date) ? "bg-primary" : d.date === today ? "bg-planned-border" : "bg-accent",
                  )}
                />
                <span className="text-xs text-muted-foreground" title={DAY_NAMES[i]}>
                  {d.l}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}
      <dl aria-label="This week's numbers" className="m-0 mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {[
          ["Streak", streak === undefined ? "—" : `${streak} ${streak === 1 ? "week" : "weeks"}`],
          ["Volume", totals ? formatVolume(totals.volume) : "—"],
          ["Reps", totals ? formatCount(totals.reps) : "—"],
        ].map(([label, value]) => (
          <div
            key={label}
            className={cn("flex min-w-0 flex-col gap-0.5 rounded-xl border bg-background px-3 py-2", label === "Streak" && "col-span-2 sm:col-span-1")}
          >
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className={cn("m-0 font-heading text-lg font-semibold whitespace-nowrap tabular-nums", label === "Streak" && streak ? "text-primary" : undefined)}>{value}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}

/** The last finished workout, linking to it in History. */
function LastWorkout() {
  const last = useWorkoutsInRange(undefined, undefined, 1).data?.items?.[0];
  if (!last) return null;
  const day = `${dowLabel(last.date).slice(0, 1)}${dowLabel(last.date).slice(1).toLowerCase()}`;
  const prs = last.pr_count > 0 ? ` · ${last.pr_count} ${last.pr_count === 1 ? "PR" : "PRs"}` : "";
  const text = `${last.routine_name ?? "Empty workout"} · ${day} · ${last.set_count} sets${prs}`;
  return (
    <Link
      to={`/history/${last.id}`}
      aria-label={`Last workout: ${text}`}
      className="flex min-h-13 items-center gap-2.5 rounded-xl border bg-card px-3.5 py-2 text-foreground no-underline"
    >
      <span className="flex flex-1 flex-col">
        <span className="text-xs text-muted-foreground">Last workout</span>{" "}
        <span className="text-sm font-semibold">{text}</span>
      </span>
      <ChevronRight aria-hidden className="text-muted-foreground" />
    </Link>
  );
}

/**
 * Today (use case 18): the workout in progress (Resume), this week (goal
 * progress and days trained), Start from a routine (the user's order, one
 * marked Suggested by the API: the one gone longest without being done,
 * never-done first), Start Empty Workout, and the last workout.
 */
export function TodayPage() {
  const navigate = useNavigate();
  const routines = useRoutines();
  const groups = useRoutineGroups();
  const settings = useSettings();
  const current = useCurrentWorkout();
  const start = useStartWorkout();
  const list = routines.data ?? [];
  const busy = Boolean(current.data);
  const groupName = (r: Routine) => groups.data?.find((g) => g.id === r.group_id)?.name;
  const begin = (routineId?: string) =>
    start.mutate(
      { routine_id: routineId, date: localToday() },
      {
        onSuccess: () => void navigate("/workout"),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const inProgress = busy ? "Finish or discard the workout in progress first." : undefined;
  return (
    <Page
      title="Today"
      eyebrow={longDate.format(new Date())}
    >
      {current.data && <ResumeCard workout={current.data} />}
      <ThisWeek goal={settings.data?.weekly_goal} />
      <SectionCard title="Start from a routine" description={inProgress}>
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
                  <span className="text-meta text-muted-foreground">{[groupName(r), routineMeta(r)].filter(Boolean).join(" · ")}</span>
                </Link>
                <Button
                  variant={r.suggested ? "default" : "outline"}
                  disabled={busy || start.isPending}
                  title={inProgress}
                  aria-label={`Start ${r.name}`}
                  onClick={() => begin(r.id)}
                >
                  <Play aria-hidden /> Start
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <Button
        variant="outline"
        className="h-12 border-dashed border-planned-border bg-transparent"
        disabled={busy || start.isPending}
        title={inProgress}
        onClick={() => begin()}
      >
        <Plus aria-hidden /> Start Empty Workout
      </Button>
      <LastWorkout />
    </Page>
  );
}
