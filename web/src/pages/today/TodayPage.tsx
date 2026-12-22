import { ChevronRight, Plus } from "lucide-react";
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
  type Workout,
} from "@/api";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { formatCount, formatVolume } from "@/lib/analytics";
import { addDays, dowLabel, localToday, weekStartOf } from "@/lib/dates";
import { goalProgress } from "@/lib/goal";
import { entryName, entryProgress, firstOpenEntry } from "@/lib/logging";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Page } from "../Page";
import { routineMeta } from "../routines/routineText";
import { RoutineGroupList } from "./RoutineGroupList";
import { SectionLabel } from "@/components/SectionLabel";

const longDate = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric" });
const DAYS = ["M", "T", "W", "T", "F", "S", "S"];
const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * The workout in progress: the largest thing on the screen, with Resume.
 *
 * @param props - The workout.
 * @returns The card.
 */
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
 * This week: goal progress and the weekly goal streak in one line, a Monday–Sunday strip of squares
 * (filled on days a workout was finished, today outlined until then), and volume and reps (the same
 * numbers as Analytics).
 *
 * @param props - The weekly goal, once loaded.
 * @returns The card.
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
  const days = DAYS.map((l, i) => ({ l, name: DAY_NAMES[i], date: addDays(monday, i) }));
  const trained = days.filter((d) => dates.has(d.date)).map((d) => d.name);
  const line = [goal ? goalProgress({ workouts: count, goal }) : `${count} this week`, streak ? `${streak}-week streak` : undefined]
    .filter(Boolean)
    .join(" · ");
  return (
    <SectionCard
      title="This week"
      description={line}
      action={
        <Link to="/analytics" className="text-sm text-link">
          Analytics
        </Link>
      }
    >
      {week.isError ? (
        <LoadError message={errorMessage(week.error)} onRetry={() => void week.refetch()} />
      ) : (
        <div
          role="img"
          aria-label={trained.length ? `Trained ${trained.join(", ")}` : "No days trained yet this week"}
          className="grid grid-cols-7 gap-1.5"
        >
          {days.map((d) => {
            const state = dates.has(d.date) ? "trained" : d.date === today ? "today" : "rest";
            return (
              <span
                key={d.date}
                data-state={state}
                title={d.name}
                className={cn(
                  "flex h-11 items-center justify-center rounded-lg text-xs",
                  state === "trained" && "bg-primary font-bold text-primary-foreground",
                  state === "today" && "border-2 border-primary text-foreground",
                  state === "rest" && "bg-accent text-muted-foreground",
                )}
              >
                {d.l}
              </span>
            );
          })}
        </div>
      )}
      <dl aria-label="This week's numbers" className="m-0 mt-4 grid grid-cols-2 gap-2.5">
        {[
          ["Volume", totals ? formatVolume(totals.volume) : "—"],
          ["Reps", totals ? formatCount(totals.reps) : "—"],
        ].map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col gap-0.5 rounded-xl border bg-background px-3 py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="m-0 font-heading text-lg font-semibold whitespace-nowrap tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}

/**
 * The last finished workout, linking to it in History.
 *
 * @returns The link, or nothing before the first workout.
 */
function LastWorkout() {
  const last = useWorkoutsInRange(undefined, undefined, 1).data?.items?.[0];
  if (!last) return null;
  const day = dowLabel(last.date);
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
 * Today (use case 18): the workout in progress (Resume), this week (goal progress, streak and days
 * trained), Start from a routine (one per group, most overdue first; see RoutineGroupList), Start
 * Empty Workout, and the last workout.
 *
 * @returns The page.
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
  /**
   * Starts a workout and opens it.
   *
   * @param routineId - The routine, or nothing for an empty workout.
   */
  const begin = (routineId?: string) =>
    start.mutate(
      { routine_id: routineId, date: localToday() },
      {
        onSuccess: () => void navigate("/workout"),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  const inProgress = busy ? "Finish or discard the workout in progress first" : undefined;
  return (
    <Page
      title="Today"
      eyebrow={longDate.format(new Date())}
    >
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:grid-rows-[auto_auto_1fr]">
        {current.data && <ResumeCard workout={current.data} />}
        <ThisWeek goal={settings.data?.weekly_goal} />
        <SectionCard
          title="Start from a routine"
          description={inProgress}
          // Right column on desktop; the left column stacks from the top beside it.
          className="lg:col-start-2 lg:row-span-3 lg:row-start-1"
        >
          {routines.isError ? (
            <LoadError message={errorMessage(routines.error)} onRetry={() => void routines.refetch()} />
          ) : routines.isPending || groups.isPending ? (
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
            <RoutineGroupList
              routines={list}
              groups={groups.data ?? []}
              onStart={begin}
              disabled={busy || start.isPending}
              title={inProgress}
              meta={routineMeta}
            />
          )}
          <Button
            variant="outline"
            className="mt-3 h-12 w-full border-dashed border-planned-border bg-transparent"
            disabled={busy || start.isPending}
            title={inProgress}
            onClick={() => begin()}
          >
            <Plus aria-hidden /> Start Empty Workout
          </Button>
        </SectionCard>
        <LastWorkout />
      </div>
    </Page>
  );
}
