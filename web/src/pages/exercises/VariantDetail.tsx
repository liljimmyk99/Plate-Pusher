import { useQueries } from "@tanstack/react-query";
import { ArrowLeft, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import {
  analyticsKey,
  errorMessage,
  unwrap,
  useApi,
  useVariantHistory,
  useVariantProgression,
  type ExercisePageData,
  type Variant,
  type VariantProgression,
} from "@/api";
import { LineChart, type LineSeries } from "@/components/charts";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { SectionCard } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { monthDay } from "@/lib/analytics";
import { setLabel } from "@/lib/logging";
import { schemeLabel, targetLabel } from "@/lib/scheme";
import { formatDuration, formatPounds, formatWeight } from "@/lib/weight";

const COMPARE_COLORS = [4, 5, 3] as const;

/**
 * What a variant is called within its exercise: variation, scheme and whether it is in a superset.
 *
 * @param v - The variant.
 * @returns The name, e.g. "Seated 3 × 10".
 */
const nameOf = (v: Variant) => `${v.shown_variation_name ? `${v.shown_variation_name} ` : ""}${schemeLabel(v)}${v.superset_id ? " (superset)" : ""}`;

/**
 * The plotted value of a point: working weight, or duration for timed exercises.
 *
 * @param v - The point's variant.
 * @param p - The point.
 * @returns The value, or null when it has none.
 */
const valueOf = (v: Variant, p: VariantProgression["points"][number]) => (v.tracking === "duration" ? p.seconds : p.working_weight) ?? null;

/**
 * Lines for one variant's progression (use case 16).
 *
 * @param p - The progression.
 * @returns The lines: what was lifted (one per step for a drop set), the target, and the
 *   estimated 1RM where there is one.
 */
function seriesFor(p: VariantProgression): LineSeries[] {
  const v = p.variant;
  const pts = p.points;
  if (v.tracking === "duration") {
    return [
      { key: "duration", label: "Duration", color: 1, values: pts.map((x) => x.seconds ?? null) },
      { key: "target", label: "Target", color: 2, step: true, values: pts.map((x) => x.target_seconds ?? null) },
    ];
  }
  const assisted = v.load === "assisted";
  const out: LineSeries[] = [];
  if (v.style === "drop") {
    const steps = Math.max(v.steps.length, ...pts.map((x) => x.step_weights?.length ?? 0));
    const colors = [1, 3, 5, 4] as const;
    for (let i = 0; i < steps; i++) {
      out.push({ key: `step${i}`, label: `Step ${i + 1}`, color: colors[i % colors.length], values: pts.map((x) => x.step_weights?.[i] ?? null) });
    }
    out.push({ key: "target", label: "Target (step 1)", color: 2, step: true, values: pts.map((x) => x.target_steps?.[0] ?? null) });
  } else {
    out.push({ key: "working", label: assisted ? "Assistance" : "Working weight", color: 1, values: pts.map((x) => x.working_weight ?? null) });
    out.push({ key: "target", label: "Target", color: 2, step: true, values: pts.map((x) => x.target_weight ?? null) });
  }
  if (!assisted && pts.some((x) => x.e1rm != null)) {
    out.push({ key: "e1rm", label: "Est. 1RM", color: 2, values: pts.map((x) => x.e1rm ?? null) });
  }
  return out;
}

/**
 * Compare variants on one chart (desktop): their working weights (or durations) by date, joined
 * across the dates each one skipped.
 *
 * @param props - The open variant's progression, the others', and the exercise's name.
 * @returns The chart.
 */
function ComparisonChart({ base, others, exerciseName }: { base: VariantProgression; others: VariantProgression[]; exerciseName: string }) {
  const all = [base, ...others];
  const dates = [...new Set(all.flatMap((p) => p.points.map((x) => x.date)))].sort();
  const timed = base.variant.tracking === "duration";
  const series: LineSeries[] = all.map((p, i) => {
    const byDate = new Map(p.points.map((x) => [x.date, valueOf(p.variant, x)]));
    return {
      key: p.variant.id,
      label: nameOf(p.variant),
      color: i === 0 ? 1 : COMPARE_COLORS[(i - 1) % COMPARE_COLORS.length],
      connect: true,
      values: dates.map((d) => byDate.get(d) ?? null),
    };
  });
  return (
    <LineChart
      title={`${exerciseName}: ${timed ? "duration" : "working weight"} of ${all.length} variants`}
      labels={dates}
      series={series}
      formatValue={(x) => (timed ? formatDuration(x) : formatWeight(x, base.variant.load))}
      formatLabel={monthDay}
      note={base.lower_is_better ? "Lower is better" : undefined}
    />
  );
}

/**
 * Every workout this variant was done in, with every set, a page at a time.
 *
 * @param props - The variant.
 * @returns The list.
 */
function History({ variant }: { variant: Variant }) {
  const history = useVariantHistory(variant.id);
  if (history.isError) return <LoadError message={errorMessage(history.error)} onRetry={() => void history.refetch()} />;
  if (!history.data) return <LoadingSection label="history" />;
  const items = history.data.pages.flatMap((p) => p.items);
  if (items.length === 0) return <p className="m-0 text-sm text-muted-foreground">Planned · no history yet</p>;
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={`${nameOf(variant)} history`} className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((w) => (
          <li key={w.workout_id} className="flex flex-col gap-1 rounded-xl border bg-background px-3.5 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
            <Link to={`/history/${w.workout_id}`} className="shrink-0 text-sm font-semibold text-link">
              {`${monthDay(w.date)} · ${w.routine_name ?? "Empty workout"}`}
            </Link>
            <span className="text-sm text-muted-foreground tabular-nums">{w.sets.map((s) => setLabel(s, variant.load)).join(", ")}</span>
          </li>
        ))}
      </ul>
      {history.hasNextPage && (
        <Button variant="outline" className="self-start" disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
          Show older
        </Button>
      )}
    </div>
  );
}

/**
 * A variant's progression and history (use case 16): working weight per workout (each step for a
 * drop variant, duration for timed ones) with the target as a step line and the estimated 1RM where
 * it applies. On desktop it opens under the variants and can compare with other variants; on a
 * phone it is the whole view, with a way back.
 *
 * @param props - The exercise page's data, the variant, and where closing leads.
 * @returns The section.
 */
export function VariantDetail({ page, variant, closeHref }: { page: ExercisePageData; variant: Variant; closeHref: string }) {
  const api = useApi();
  const prog = useVariantProgression(variant.id);
  const [compare, setCompare] = useState<string[]>([]);
  // Same load too: added weight, assistance and weight lifted don't share a scale.
  const candidates = page.variations.flatMap((r) => r.variants).filter((v) => v.id !== variant.id && v.tracking === variant.tracking && v.load === variant.load && page.variant_stats.some((s) => s.variant_id === v.id));
  const others = useQueries({
    queries: compare.map((id) => ({
      queryKey: [...analyticsKey, "progression", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => unwrap(api.GET("/v1/variants/{id}/progression", { params: { path: { id } }, signal })),
    })),
  });
  const loadedOthers = others.map((q) => q.data).filter((d): d is VariantProgression => Boolean(d));
  const target = targetLabel(variant);
  return (
    <SectionCard
      id="variant-detail"
      title={`${page.exercise.name} · ${nameOf(variant)}`}
      eyebrow="Variant"
      description={target ? `Target ${target}` : undefined}
      action={
        <Button asChild variant="ghost" size="sm">
          <Link to={closeHref} aria-label="Back, close variant">
            <ArrowLeft aria-hidden className="lg:hidden" />
            <X aria-hidden className="max-lg:hidden" />
            <span className="lg:hidden">Back</span>
          </Link>
        </Button>
      }
    >
      <div className="flex flex-col gap-6">
        {prog.isError ? (
          <LoadError message={errorMessage(prog.error)} onRetry={() => void prog.refetch()} />
        ) : !prog.data ? (
          <LoadingSection label="progression" />
        ) : compare.length > 0 ? (
          <ComparisonChart base={prog.data} others={loadedOthers} exerciseName={page.exercise.name} />
        ) : (
          <LineChart
            title={`${page.exercise.name} · ${nameOf(variant)}: progression`}
            labels={prog.data.points.map((p) => p.date)}
            series={seriesFor(prog.data)}
            formatValue={(x) => (variant.tracking === "duration" ? formatDuration(x) : variant.load === "assisted" ? formatWeight(x, "assisted") : formatPounds(x))}
            formatLabel={monthDay}
            note={prog.data.lower_is_better ? "Lower is better" : undefined}
          />
        )}
        {candidates.length > 0 && (
          <fieldset className="m-0 hidden flex-wrap items-center gap-x-4 gap-y-2 border-0 p-0 lg:flex">
            <legend className="mb-2 text-sm font-semibold">Compare with</legend>
            {candidates.map((v) => (
              <label key={v.id} className="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox
                  checked={compare.includes(v.id)}
                  onCheckedChange={(c) => setCompare((cur) => (c === true ? [...cur, v.id] : cur.filter((x) => x !== v.id)))}
                />
                {nameOf(v)}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-semibold">History</h3>
          <History variant={variant} />
        </div>
      </div>
    </SectionCard>
  );
}
