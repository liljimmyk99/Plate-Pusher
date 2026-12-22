import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import {
  errorMessage,
  useExercisePage,
  useExercises,
  useFrequency,
  useRecords,
  useVariantProgression,
  useWeekly,
  type Frequency,
  type WeeklyAnalytics,
} from "@/api";
import { PRList } from "@/components/analytics/PRList";
import { BarChart, LineChart } from "@/components/charts";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Segmented } from "@/components/Segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { average, changeLabel, formatCount, formatVolume, formatVolumeShort, monthDay } from "@/lib/analytics";
import { addDays, localToday, weekStartOf } from "@/lib/dates";
import { readPrefs, writePrefs } from "@/lib/prefs";
import { schemeLabel } from "@/lib/scheme";
import { formatDuration, formatPounds, formatWeight } from "@/lib/weight";
import { Page } from "../Page";
import { SectionLabel } from "@/components/SectionLabel";

/** How many weeks the charts cover, ending with this one. */
const WEEKS = 12;

/**
 * One number with its label and an optional line under it.
 *
 * @param props - The label, the value and the line.
 * @returns The tile.
 */
function Tile({ label, value, detail }: { label: string; value: string; detail?: string | null }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1 rounded-xl border bg-card p-4">
      <SectionLabel>{label}</SectionLabel>
      <span className="font-heading text-2xl font-semibold tabular-nums">{value}</span>
      {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
    </div>
  );
}

/**
 * A number of weeks in words.
 *
 * @param n - The number.
 * @returns "1 week", "3 weeks".
 */
const weeksLabel = (n: number) => `${n} ${n === 1 ? "week" : "weeks"}`;

/**
 * The four tiles: streak, this week, volume and reps against the 4-week average.
 *
 * @param props - Frequency and streaks, and the weekly totals.
 * @returns The tiles.
 */
function Tiles({ freq, weekly }: { freq: Frequency; weekly: WeeklyAnalytics }) {
  const weeks = weekly.weeks;
  const cur = weeks.at(-1);
  const prior = weeks.slice(-5, -1);
  /**
   * How this week compares with the weeks before it.
   *
   * @param v - This week's value.
   * @param avg - The earlier weeks' average.
   * @returns The line under the tile.
   */
  const vsAvg = (v: number, avg: number) => {
    // An empty week so far would read as "−100%".
    if (!cur?.workouts) return "No workouts yet this week";
    const c = changeLabel(v, avg);
    return c ? (c === "Same as" ? "Same as the 4-week average" : `${c} vs the 4-week average`) : "No earlier weeks to compare";
  };
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile label="Weekly goal streak" value={weeksLabel(freq.goal_streak)} detail={`Goal: ${freq.goal} ${freq.goal === 1 ? "workout" : "workouts"} a week`} />
      <Tile
        label="This week"
        value={`${freq.this_week.workouts} / ${freq.goal}`}
        detail={`${freq.this_week.days_trained} ${freq.this_week.days_trained === 1 ? "day" : "days"} trained`}
      />
      <Tile label="Volume this week" value={formatVolume(cur?.volume ?? 0)} detail={vsAvg(cur?.volume ?? 0, average(prior.map((w) => w.volume)))} />
      <Tile label="Reps this week" value={formatCount(cur?.reps ?? 0)} detail={vsAvg(cur?.reps ?? 0, average(prior.map((w) => w.reps)))} />
    </div>
  );
}

/**
 * This week: the total volume (each set once) first, then volume by muscle group, where a set
 * counts in full toward every group of its variation, so the bars overlap; then each group's weekly
 * streak.
 *
 * @param props - Frequency and streaks, and the weekly totals.
 * @returns The section.
 */
function MuscleGroups({ freq, weekly }: { freq: Frequency; weekly: WeeklyAnalytics }) {
  const week = weekly.weeks.at(-1);
  const groups = week?.muscle_groups ?? [];
  return (
    <SectionCard title="This week">
      <p className="m-0 flex flex-wrap items-baseline gap-x-2.5">
        <span className="font-heading text-2xl font-semibold tabular-nums">{formatVolume(week?.volume ?? 0)}</span>
        <span className="text-sm text-muted-foreground">total volume, each set counted once</span>
      </p>
      <div className="mt-4 mb-3 flex flex-col gap-0.5 border-t pt-3">
        <h3 className="m-0 text-sm font-semibold">Volume by muscle group</h3>
        <p className="m-0 text-meta text-muted-foreground">A set can count toward several groups, so these overlap.</p>
      </div>
      <BarChart
        horizontal
        title="Volume by muscle group this week"
        labelHeader="Muscle group"
        valueHeader="Volume"
        bars={groups.map((g) => ({ key: g.muscle_group_id, label: g.name, value: g.volume }))}
        formatValue={formatVolume}
      />
      <ul aria-label="Muscle-group streaks" className="m-0 mt-4 flex list-none flex-wrap gap-2 p-0">
        {freq.muscle_group_streaks.map((m) => (
          <li
            key={m.muscle_group_id}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm"
            aria-label={`${m.name}: ${weeksLabel(m.streak)} streak${m.trained_this_week ? ", trained this week" : ""}`}
          >
            <span className="font-semibold">{m.name}</span>
            <span className={m.streak > 0 ? "font-semibold text-primary tabular-nums" : "text-muted-foreground tabular-nums"}>{`${m.streak} wk`}</span>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

type Mode = "e1rm" | "working";
const PREF = "analyticsChart";

/**
 * The exercise and measure last charted on this device.
 *
 * @returns The saved choice; estimated 1RM, with no exercise, when there is none.
 */
function loadChartPref(): { exerciseId?: string; mode: Mode } {
  const p = readPrefs()[PREF] as { exerciseId?: unknown; mode?: unknown } | undefined;
  return {
    exerciseId: typeof p?.exerciseId === "string" ? p.exerciseId : undefined,
    mode: p?.mode === "working" ? "working" : "e1rm",
  };
}

/**
 * Progression of one variation: its best estimated 1RM per workout across its variants (never
 * across variations), or one variant's working weight with its target as a step line. The last
 * exercise and measure are remembered on this device.
 *
 * @returns The section.
 */
function Progression() {
  const exercises = useExercises();
  const [pref, setPref] = useState(loadChartPref);
  const [variationId, setVariationId] = useState<string | undefined>();
  const [variantId, setVariantId] = useState<string | undefined>();
  const list = exercises.data ?? [];
  const exerciseId = pref.exerciseId && list.some((e) => e.id === pref.exerciseId) ? pref.exerciseId : list[0]?.id;
  const page = useExercisePage(exerciseId);
  const rows = (page.data?.variations ?? []).filter((r) => !r.variation.archived || r.last_done);
  const row = rows.find((r) => r.variation.id === variationId) ?? rows[0];
  const done = (row?.variants ?? []).filter((v) => page.data?.variant_stats.some((s) => s.variant_id === v.id));
  const chosen = done.find((v) => v.id === variantId) ?? done[0];
  const prog = useVariantProgression(pref.mode === "working" ? chosen?.id : undefined);
  /**
   * Changes the exercise or measure, and remembers it on this device.
   *
   * @param next - What to change.
   */
  const update = (next: Partial<{ exerciseId: string; mode: Mode }>) => {
    const p = { ...pref, ...next };
    setPref(p);
    writePrefs({ [PREF]: p });
  };
  const variation = row?.variation;
  const assisted = variation?.load === "assisted";
  const duration = variation?.tracking === "duration";
  return (
    <SectionCard
      className="lg:col-span-2"
      title="Progression"
      description="Estimated 1RM compares every variant of a variation; working weight follows one variant against its target."
      action={
        exerciseId && (
          <Link to={`/exercises/${exerciseId}`} className="inline-flex items-center gap-1 text-sm text-info">
            Open exercise <ArrowRight aria-hidden className="size-4" />
          </Link>
        )
      }
    >
      {exercises.isError ? (
        <LoadError message={errorMessage(exercises.error)} onRetry={() => void exercises.refetch()} />
      ) : list.length === 0 ? (
        <p className="m-0 text-muted-foreground">{exercises.isPending ? "Loading…" : "No exercises yet"}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="progression-exercise" className="text-sm font-semibold">
                Exercise
              </label>
              <Select value={exerciseId} onValueChange={(id) => { setVariationId(undefined); setVariantId(undefined); update({ exerciseId: id }); }}>
                <SelectTrigger id="progression-exercise" className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {list.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {rows.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="progression-variation" className="text-sm font-semibold">
                  Variation
                </label>
                <Select value={row?.variation.id} onValueChange={(id) => { setVariationId(id); setVariantId(undefined); }}>
                  <SelectTrigger id="progression-variation" className="w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {rows.map((r) => (
                      <SelectItem key={r.variation.id} value={r.variation.id}>
                        {r.variation.shown_variation_name ?? r.variation.display_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <Segmented
              label="Measure"
              value={pref.mode}
              options={[
                { value: "e1rm", label: "Est. 1RM" },
                { value: "working", label: duration ? "Duration" : "Working weight" },
              ]}
              onChange={(mode) => update({ mode })}
            />
            {pref.mode === "working" && done.length > 1 && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="progression-variant" className="text-sm font-semibold">
                  Variant
                </label>
                <Select value={chosen?.id} onValueChange={setVariantId}>
                  <SelectTrigger id="progression-variant" className="w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {done.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {`${schemeLabel(v)}${v.superset_id ? " (superset)" : ""}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          {page.isError ? (
            <LoadError message={errorMessage(page.error)} onRetry={() => void page.refetch()} />
          ) : !page.data || !variation ? (
            <LoadingSection label="progression" />
          ) : pref.mode === "e1rm" ? (
            <LineChart
              title={`${variation.display_name}: best estimated 1RM per workout`}
              labels={row.e1rm_series.map((p) => p.date)}
              series={[{ key: "e1rm", label: "Est. 1RM", color: 2, values: row.e1rm_series.map((p) => p.e1rm) }]}
              formatValue={formatPounds}
              formatLabel={monthDay}
              note={assisted ? "No estimated 1RM for assisted exercises" : duration ? "No estimated 1RM for timed exercises" : undefined}
            />
          ) : !chosen ? (
            <p className="m-0 text-muted-foreground">No workouts of this variation yet</p>
          ) : !prog.data ? (
            prog.isError ? <LoadError message={errorMessage(prog.error)} onRetry={() => void prog.refetch()} /> : <LoadingSection label="progression" />
          ) : (
            <LineChart
              title={`${variation.display_name} ${schemeLabel(chosen)}: ${duration ? "duration" : "working weight"} per workout`}
              labels={prog.data.points.map((p) => p.date)}
              series={[
                {
                  key: "working",
                  label: duration ? "Duration" : assisted ? "Assistance" : "Working weight",
                  color: 1,
                  values: prog.data.points.map((p) => (duration ? p.seconds : p.working_weight) ?? null),
                },
                {
                  key: "target",
                  label: "Target",
                  color: 2,
                  step: true,
                  values: prog.data.points.map((p) => (duration ? p.target_seconds : (p.target_weight ?? p.target_steps?.[0])) ?? null),
                },
              ]}
              formatValue={(v) => (duration ? formatDuration(v) : formatWeight(v, variation.load))}
              formatLabel={monthDay}
              note={prog.data.lower_is_better ? "Lower is better" : undefined}
            />
          )}
        </div>
      )}
    </SectionCard>
  );
}

/**
 * Analytics (use case 11), desktop-first and stacking on a phone: tiles, then weekly volume and
 * reps beside workouts per week and this week's muscle groups, then the progression chart beside
 * recent PRs.
 *
 * @returns The page.
 */
export function AnalyticsPage() {
  const today = localToday();
  const monday = weekStartOf(today);
  const weekly = useWeekly(addDays(monday, -7 * (WEEKS - 1)), addDays(monday, 6));
  const freq = useFrequency(today, WEEKS);
  const records = useRecords(6);
  const failed = weekly.isError ? weekly : freq.isError ? freq : null;
  // With nothing logged in the range, the weekly lines say "No data yet" instead of sitting on zero.
  const trained = (weekly.data?.weeks ?? []).some((w) => w.sets > 0);
  /**
   * One value per week for a chart. A current week with nothing logged yet isn't a drop to zero, so
   * its point is left out.
   *
   * @param measure - Picks the value from a week's totals.
   * @returns The values, with null for a current week that has nothing logged yet.
   */
  const soFar = (measure: (w: WeeklyAnalytics["weeks"][number]) => number) =>
    (weekly.data?.weeks ?? []).map((w, i, all) => (i === all.length - 1 && w.sets === 0 ? null : measure(w)));
  return (
    <Page title="Analytics">
      {failed ? (
        <LoadError message={errorMessage(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !weekly.data || !freq.data ? (
        <LoadingSection label="analytics" />
      ) : (
        <>
          <Tiles freq={freq.data} weekly={weekly.data} />
          {/* One lead chart per row, with the smaller cards beside it. */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <SectionCard className="lg:col-span-2" title="Weekly volume and reps" description="Bodyweight counts added weight only; assisted and timed sets add no volume">
              <div className="flex flex-col gap-6">
                <LineChart
                  title="Volume per week"
                  labels={trained ? weekly.data.weeks.map((w) => w.week_start) : []}
                  series={[{ key: "volume", label: "Volume (lb)", color: 1, values: soFar((w) => w.volume) }]}
                  formatValue={formatVolumeShort}
                  formatLabel={monthDay}
                  zero
                  partialLast="Dashed: this week so far"
                  height={330}
                />
                <LineChart
                  title="Reps per week"
                  labels={trained ? weekly.data.weeks.map((w) => w.week_start) : []}
                  series={[{ key: "reps", label: "Reps", color: 2, values: soFar((w) => w.reps) }]}
                  formatValue={formatCount}
                  formatLabel={monthDay}
                  zero
                  partialLast="Dashed: this week so far"
                  height={160}
                />
              </div>
            </SectionCard>
            <div className="flex min-w-0 flex-col gap-6">
              <SectionCard title="Workouts per week" description={`The last ${WEEKS} weeks against your goal`}>
                <BarChart
                  title="Workouts per week"
                  valueHeader="Workouts"
                  bars={freq.data.weeks.map((w) => ({ key: w.week_start, label: w.week_start, value: w.workouts }))}
                  formatValue={String}
                  formatLabel={monthDay}
                  reference={{ value: freq.data.goal, label: `Goal: ${freq.data.goal} a week` }}
                />
              </SectionCard>
              <MuscleGroups freq={freq.data} weekly={weekly.data} />
            </div>
            <Progression />
            <SectionCard title="Recent PRs">
              {records.isError ? (
                <LoadError message={errorMessage(records.error)} onRetry={() => void records.refetch()} />
              ) : !records.data ? (
                <LoadingSection label="PRs" />
              ) : records.data.length === 0 ? (
                <p className="m-0 text-muted-foreground">No PRs yet. Beat a previous best and it shows here.</p>
              ) : (
                <PRList prs={records.data} label="Recent PRs" />
              )}
            </SectionCard>
          </div>
        </>
      )}
    </Page>
  );
}
