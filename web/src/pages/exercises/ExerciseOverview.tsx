import type { ExercisePageData } from "@/api";
import { PRList } from "@/components/analytics/PRList";
import { BarChart, LineChart } from "@/components/charts";
import { SectionCard } from "@/components/SectionCard";
import { formatCount, formatVolume, formatVolumeShort, monthDay } from "@/lib/analytics";
import { formatPounds } from "@/lib/weight";
import { SectionLabel } from "@/components/SectionLabel";
import { exLoad, exTracking, pageE1rm, pagePrs } from "@/lib/m7shim";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-0.5">
      <SectionLabel>{label}</SectionLabel>
      <span className="font-heading text-xl font-semibold tabular-nums">{value}</span>
    </div>
  );
}

/**
 * The exercise page's overview across every variant (use case 16): the best
 * estimated 1RM over time (comparable across schemes and variations), weekly
 * reps and volume, recent PRs and the last time it was done.
 */
export function ExerciseOverview({ page }: { page: ExercisePageData }) {
  const { overview, exercise } = page;
  const e1rm = pageE1rm(page);
  const prs = pagePrs(page);
  const best = e1rm.length ? Math.max(...e1rm.map((p) => p.e1rm)) : null;
  const weeks = overview.weekly;
  const lastWeek = weeks.at(-1);
  // Volume when there is any; otherwise reps (assisted), otherwise sets (timed).
  const measure = weeks.some((w) => w.volume > 0) ? "volume" : weeks.some((w) => w.reps > 0) ? "reps" : "sets";
  const assisted = exLoad(exercise) === "assisted";
  const timed = exTracking(exercise) === "duration";
  if (!overview.last_done) {
    return (
      <SectionCard title="Overview">
        <p className="m-0 text-sm text-muted-foreground">No workouts of this exercise yet. Its trends and PRs show here once you log it.</p>
      </SectionCard>
    );
  }
  return (
    <SectionCard title="Overview" description="Across every variation and scheme of this exercise">
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Last done" value={monthDay(overview.last_done)} />
          <Stat label="Best est. 1RM" value={best === null ? "—" : formatPounds(best)} />
          <Stat label="Reps · latest week" value={formatCount(lastWeek?.reps ?? 0)} />
          <Stat label="Volume · latest week" value={formatVolume(lastWeek?.volume ?? 0)} />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <LineChart
            title={`${exercise.name}: best estimated 1RM per workout`}
            labels={e1rm.map((p) => p.date)}
            series={[{ key: "e1rm", label: "Est. 1RM", color: 2, values: e1rm.map((p) => p.e1rm) }]}
            formatValue={formatPounds}
            formatLabel={monthDay}
            note={assisted ? "No estimated 1RM for assisted exercises" : timed ? "No estimated 1RM for timed exercises" : undefined}
            height={200}
          />
          <BarChart
            title={`${exercise.name}: ${measure} per week`}
            labelHeader="Week of"
            valueHeader={measure === "volume" ? "Volume" : measure === "reps" ? "Reps" : "Sets"}
            bars={weeks.map((w) => ({ key: w.week_start, label: w.week_start, value: w[measure] }))}
            formatValue={measure === "volume" ? formatVolumeShort : formatCount}
            formatLabel={monthDay}
            height={200}
          />
        </div>
        {prs.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-sm font-semibold">Recent PRs</h3>
            <PRList prs={prs} label={`${exercise.name} PRs`} />
          </div>
        )}
      </div>
    </SectionCard>
  );
}
