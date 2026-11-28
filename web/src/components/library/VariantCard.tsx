import { useState } from "react";
import { errorMessage, unwrap, useLibMutation, type Variant } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { usedByLabel } from "@/lib/library";
import { schemeLabel, styleLabel, targetLabel } from "@/lib/scheme";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { TargetEditor } from "./TargetEditor";

/**
 * One variant: its scheme and style, its shared target load (editable in
 * place), the routines that use it and when it was last done (planned
 * until it has history). `tag` replaces the style badge (In supersets).
 */
export function VariantCard({ variant, tag }: { variant: Variant; tag?: string }) {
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
      aria-label={`${variant.variation_name} ${scheme}`}
      className={cn("flex flex-col gap-2.5 rounded-xl border bg-card p-4", planned && "border-dashed border-planned-border", variant.archived && "opacity-70")}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-heading text-[19px] font-bold tabular-nums">{scheme}</span>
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
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={`Edit target for ${variant.variation_name} ${scheme}`}>
            Edit target
          </Button>
        </div>
      )}
      <p className="m-0 text-[13px] leading-normal text-muted-foreground">
        {[usedByLabel(variant), planned ? "Planned · no history yet" : `last done ${variant.last_done}`].join(" · ")}
      </p>
      <div className="flex flex-wrap gap-1">
        {variant.archived && <Badge variant="archived">Archived</Badge>}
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
