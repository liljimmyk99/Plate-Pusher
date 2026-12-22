import { ChartLine } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { errorMessage, unwrap, useLibMutation, type Variant, type VariantStats } from "@/api";
import { Sparkline } from "@/components/charts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { dayLabel } from "@/lib/dates";
import { usedByLabel } from "@/lib/library";
import { schemeLabel, styleLabel, targetLabel } from "@/lib/scheme";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { bestLabel } from "@/lib/analytics";
import { formatDuration, formatWeight } from "@/lib/weight";
import { TargetEditor } from "./TargetEditor";
/**
 * "Seated 3 × 10", or just the scheme when the variation name is hidden.
 *
 * @param v - The variant.
 * @param scheme - Its scheme label.
 * @returns The name.
 */
const cardName = (v: Variant, scheme: string) => (v.shown_variation_name ? `${v.shown_variation_name} ${scheme}` : scheme);

/**
 * One variant: its scheme and style, its shared target load (editable in place), the routines that
 * use it and when it was last done (planned until it has history). `tag` replaces the style badge
 * (In supersets).
 *
 * @param props - The variant, its stats, and where its detail opens.
 * @returns The card.
 */
export function VariantCard({
  variant,
  tag,
  stats,
  detailHref,
  open = false,
}: {
  variant: Variant;
  tag?: string;
  /** Its best and trend, once it has history (M3). */
  stats?: VariantStats;
  /** Where its progression and history open. */
  detailHref?: string;
  /** Its detail is open. */
  open?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const archive = useLibMutation((api, archived: boolean) =>
    unwrap(api.POST(archived ? "/v1/variants/{id}/archive" : "/v1/variants/{id}/unarchive", { params: { path: { id: variant.id } } })),
  );
  const remove = useLibMutation((api) => unwrap(api.DELETE("/v1/variants/{id}", { params: { path: { id: variant.id } } })));
  const scheme = schemeLabel(variant);
  const target = targetLabel(variant);
  const planned = !variant.last_done;
  return (
    <article
      aria-label={cardName(variant, scheme)}
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border bg-card p-4",
        planned && "border-dashed border-planned-border",
        variant.archived && "opacity-70",
        open && "border-info",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-heading text-xl font-semibold tabular-nums">{scheme}</span>
        {tag ? (
          <Badge variant="superset">{tag}</Badge>
        ) : (
          <Badge variant={variant.style === "drop" ? "drop" : "outline"}>{styleLabel(variant)}</Badge>
        )}
      </div>
      {editing ? (
        <TargetEditor variant={variant} onDone={() => setEditing(false)} />
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm text-info tabular-nums">{target ? `Target ${target}` : "Timed sets"}</span>
          {/* A timed set to failure has no target to edit. */}
          {!(variant.to_failure && variant.tracking === "duration") && (
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={`Edit target for ${cardName(variant, scheme)}`}>
            Edit target
          </Button>
          )}
        </div>
      )}
      <p className="m-0 text-meta leading-normal text-muted-foreground">
        {[usedByLabel(variant), planned ? "Planned · no history yet" : `last done ${dayLabel(variant.last_done!)}`].join(" · ")}
      </p>
      {stats && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-semibold tabular-nums">{bestLabel(variant, stats)}</span>
          <Sparkline
            values={stats.trend.map((p) => p.value)}
            label={variant.tracking === "duration" ? "Duration" : variant.load === "assisted" ? "Assistance (lower is better)" : "Working weight"}
            formatValue={(x) => (variant.tracking === "duration" ? formatDuration(x) : formatWeight(x, variant.load))}
          />
        </div>
      )}
      <div className="flex flex-wrap gap-1">
        {variant.archived && <Badge variant="archived">Archived</Badge>}
        {stats && detailHref && (
          <Button asChild size="sm" variant={open ? "secondary" : "ghost"}>
            <Link to={detailHref} aria-label={`Progression of ${cardName(variant, scheme)}`} aria-current={open ? "true" : undefined}>
              <ChartLine aria-hidden /> Progression
            </Link>
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => archive.mutate(!variant.archived)}>
          {variant.archived ? "Unarchive" : "Archive"}
        </Button>
        {variant.used_by.length === 0 && !variant.superset_id && (
          <Button size="sm" variant="ghost" onClick={() => remove.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })}>
            Delete
          </Button>
        )}
      </div>
    </article>
  );
}
