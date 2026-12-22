import type { ExercisePageData } from "@/api";
import { PRList } from "@/components/analytics/PRList";
import { BarChart, LineChart } from "@/components/charts";
import { SectionCard } from "@/components/SectionCard";
import { formatCount, formatVolume, formatVolumeShort, monthDay } from "@/lib/analytics";
import { formatPounds } from "@/lib/weight";
import { SectionLabel } from "@/components/SectionLabel";

/**
 * One number with its label and an optional line under it.
 *
 * @param props - The label, the value and the line.
 * @returns The tile.
 */
function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-0.5 rounded-xl border bg-card px-4 py-3">
      <SectionLabel>{label}</SectionLabel>
      <span className="font-heading text-xl font-semibold tabular-nums">{value}</span>
      {sub && <span className="text-meta text-muted-foreground">{sub}</span>}
    </div>
  );
}

/**
 * The exercise page's overview (use case 16). With several variations it is "This week · all
 * variations": reps, volume, last done and weekly bars, with no est. 1RM (that is per variation, in
 * each row). With one variation it also shows that variation's est. 1RM over time and its PRs.
 *
 * @param props - The exercise page's data.
 * @returns The section.
 */
export function ExerciseOverview({ page }: { page: ExercisePageData }) {
  const { overview, exercise } = page;
  const single = page.variations.length === 1 ? page.variations[0] : null;
  const weeks = overview.weekly;
  // Volume when there is any; otherwise reps (assisted), otherwise sets (timed).
  const measure = weeks.some((w) => w.volume > 0) ? "volume" : weeks.some((w) => w.reps > 0) ? "reps" : "sets";
  if (!overview.last_done) {
    return (
      <SectionCard title="Overview">
        <p className="m-0 text-sm text-muted-foreground">No workouts of this exercise yet. Its trends and PRs show here once you log it.</p>
      </SectionCard>
    );
  }
  const latest = page.variations.find((r) => r.last_done === overview.last_done);
  const bars = (
    <BarChart
      title={`${exercise.name}: ${measure} per week`}
      labelHeader="Week of"
      valueHeader={measure === "volume" ? "Volume" : measure === "reps" ? "Reps" : "Sets"}
      bars={weeks.map((w) => ({ key: w.week_start, label: w.week_start, value: w[measure] }))}
      formatValue={measure === "volume" ? formatVolumeShort : formatCount}
      formatLabel={monthDay}
      height={200}
    />
  );
  const stats = "grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] content-start gap-3";
  if (!single)
    return (
      <SectionCard title="This week · all variations" description="Estimated 1RM and PRs are per variation, in each row below.">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className={stats}>
            <Stat label="Reps" value={formatCount(overview.this_week.reps)} />
            <Stat label="Volume" value={formatVolume(overview.this_week.volume)} />
            <Stat label="Last done" value={monthDay(overview.last_done)} sub={latest?.variation.name ?? undefined} />
          </div>
          {bars}
        </div>
      </SectionCard>
    );
  const { variation, e1rm_series: e1rm, best_e1rm: best, prs } = single;
  return (
    <SectionCard title="Overview" description="Across every scheme of this exercise">
      <div className="flex flex-col gap-6">
        <div className={stats}>
          <Stat label="Best est. 1RM" value={best === null ? "—" : formatPounds(best)} />
          <Stat label="Last done" value={monthDay(overview.last_done)} />
          <Stat label="Reps this week" value={formatCount(overview.this_week.reps)} />
          <Stat label="Volume this week" value={formatVolume(overview.this_week.volume)} />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <LineChart
            title={`${exercise.name}: best estimated 1RM per workout`}
            labels={e1rm.map((p) => p.date)}
            series={[{ key: "e1rm", label: "Est. 1RM", color: 2, values: e1rm.map((p) => p.e1rm) }]}
            formatValue={formatPounds}
            formatLabel={monthDay}
            note={
              variation.load === "assisted"
                ? "No estimated 1RM for assisted exercises"
                : variation.tracking === "duration"
                  ? "No estimated 1RM for timed exercises"
                  : undefined
            }
            height={200}
          />
          {bars}
        </div>
        {prs.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-sm font-semibold">Recent PRs</h3>
            <PRList prs={prs} label={`${exercise.name} PRs`} withinExercise />
          </div>
        )}
      </div>
    </SectionCard>
  );
}
