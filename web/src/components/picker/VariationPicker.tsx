import { RadioGroup } from "@/components/ui/radio-group";
import { X } from "lucide-react";
import { useId, useState } from "react";
import { ApiError, errorMessage, unwrap, useLibMutation, useVariants, type Exercise, type Variant, type VariantScheme, type Variation } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { AddVariationSheet } from "@/components/library/AddVariationSheet";
import { Chip } from "@/components/library/Chip";
import { SchemeForm } from "@/components/library/SchemeForm";
import { draftFromVariant, draftToScheme, newDraft, type SchemeDraft } from "@/components/library/schemeDraft";
import { Button } from "@/components/ui/button";
import { usedByLabel } from "@/lib/library";
import { schemeLabel, styleLabel, variantLabel } from "@/lib/scheme";
import { cn } from "@/lib/utils";
import type { PickResult, PickTarget } from "./pick";
import { SectionLabel } from "@/components/SectionLabel";

const OTHER = "other";
const NEW = "new";

/**
 * The shared variation-then-scheme picker (web/AGENTS.md "Add exercise"): 1 · Which variation?
 * (chips, plus Other… to name a new one), then 2 · Sets & reps for it: an existing variant (with
 * the routines using it) or New scheme. Picking an existing scheme reuses its variant. A
 * single-variation exercise skips step 1 and offers "+ Add a variation". `variationId` is a
 * variation already chosen, which skips step 1 too.
 *
 * @param props - The exercise, what is being added to, `onPicked` and `onClose`.
 * @returns The picker.
 */
export function VariationPicker({
  exercise,
  variationId: preset,
  target,
  onPicked,
  onClose,
}: {
  exercise: Exercise;
  variationId?: string;
  target: PickTarget;
  onPicked: (r: PickResult) => void;
  onClose: () => void;
}) {
  const id = useId();
  const variations = exercise.variations.filter((v) => !v.archived);
  const all = useVariants(exercise.id).data ?? [];
  /**
   * A variation's variants outside supersets.
   *
   * @param variationId - The variation's id.
   * @returns Its isolated variants.
   */
  const isolated = (variationId: string) => all.filter((v) => v.variation_id === variationId && v.superset_id === null);

  const single = variations.length === 1;
  const firstVariation = preset ?? variations[0]?.id ?? OTHER;
  const [variation, setVariation] = useState<string>(firstVariation);
  // Other… and "+ Add a variation" open the add-variation sheet, which names an unnamed first variation too.
  const [adding, setAdding] = useState(false);
  // "" means "the variation's first variant, or New scheme when it has none".
  const [scheme, setScheme] = useState<string>("");
  const [draft, setDraft] = useState<SchemeDraft>(newDraft);
  const [problem, setProblem] = useState<string | null>(null);

  const options = variation === OTHER ? [] : isolated(variation);
  // Until the variants load, or when the variation changes, start on its first variant.
  const chosen: Variant | undefined = options.find((v) => v.id === scheme);
  const effectiveScheme = chosen ? scheme : options.length && scheme !== NEW ? options[0].id : scheme;
  const picked = options.find((v) => v.id === effectiveScheme);
  const current = variations.find((v) => v.id === variation);
  const variationName = current?.name ?? "";
  // A new variation starts with the first one's tracking and load (the server's default).
  const fields = current ?? variations[0] ?? { tracking: "weight_reps" as const, load: "weighted" as const };
  const showStep1 = !single && !preset;

  const pick = useLibMutation(async (api): Promise<PickResult> => {
    const variationId = variation;
    const displayName = current?.display_name ?? exercise.name;
    if (variation === OTHER) throw new Error("Add a variation first.");
    let body: VariantScheme;
    if (picked) {
      if (target !== "superset") return { kind: "variant", variant: picked };
      const copy = draftToScheme(draftFromVariant(picked), variationId, fields);
      body = copy.scheme!;
    } else {
      const r = draftToScheme(draft, variationId, fields);
      if (!r.scheme) throw new Error(r.problem);
      body = r.scheme;
    }
    if (target === "superset") {
      return { kind: "scheme", scheme: body, displayName, label: variantLabelOf(body, fields) };
    }
    try {
      return { kind: "variant", variant: await unwrap(api.POST("/v1/variants", { body })) };
    } catch (err) {
      // The scheme exists already (one variant per scheme): use that variant.
      if (err instanceof ApiError && err.code === "variant_exists") {
        const fresh = await unwrap(api.GET("/v1/variants", { params: { query: { exercise_id: exercise.id } } }));
        const match = fresh.items.find((v) => v.variation_id === variationId && v.superset_id === null && sameScheme(v, body));
        if (match) return { kind: "variant", variant: match };
      }
      throw err;
    }
  });

  const addName = current?.display_name ?? exercise.name;
  const addLabel = `Add ${addName} · ${picked ? schemeLabel(picked) : "new scheme"}`;
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-primary bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="flex-1 font-semibold">{preset ? current?.display_name : exercise.name}</span>
        <Button variant="ghost" size="icon-sm" aria-label={`Close ${exercise.name}`} onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>

      {showStep1 && (
        <div className="flex flex-col gap-1.5">
          <SectionLabel id={`${id}-v`}>1 · Which variation?</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            <RadioGroup.Root value={variation} onValueChange={(v) => (setVariation(v), setScheme(""))} aria-labelledby={`${id}-v`} className="contents">
              {variations.map((v) => (
                <RadioGroup.Item key={v.id} value={v.id} asChild>
                  <Chip selected={variation === v.id}>
                    {v.name}
                  </Chip>
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
            <Chip onClick={() => setAdding(true)}>Other…</Chip>
          </div>
        </div>
      )}
      <AddVariationSheet exercise={exercise} open={adding} onOpenChange={setAdding} onAdded={(v) => (setVariation(v.id), setScheme(NEW))} />

      <div className="flex flex-col gap-1.5">
        <SectionLabel id={`${id}-s`}>
          {showStep1 ? `2 · Sets & reps for ${variationName || "the new variation"}` : "Sets & reps"}
        </SectionLabel>
        <RadioGroup.Root value={picked ? effectiveScheme : NEW} onValueChange={setScheme} aria-labelledby={`${id}-s`} className="flex flex-col gap-1.5">
          {options.map((v) => (
            <SchemeOption key={v.id} value={v.id} checked={effectiveScheme === v.id} title={variantLabel(v)} meta={`${styleLabel(v)} · ${v.used_by.length ? `in ${usedByLabel(v)}` : "planned"}`} drop={v.style === "drop"} />
          ))}
          <SchemeOption value={NEW} checked={!picked} title="New scheme" dashed />
        </RadioGroup.Root>
        {!picked && (
          <div className="rounded-lg border bg-background p-3">
            <SchemeForm exercise={{ ...fields, name: exercise.name }} value={draft} onChange={setDraft} />
          </div>
        )}
        {single && (
          <Button type="button" variant="link" className="h-11 self-start px-0" onClick={() => setAdding(true)}>
            + Add a variation
          </Button>
        )}
        {target === "superset" && picked && (
          <p className="m-0 text-meta text-muted-foreground">The superset gets its own copy of this scheme, with its own target</p>
        )}
      </div>

      {(problem || pick.isError) && <ErrorAlert>{problem ?? (pick.error instanceof ApiError ? errorMessage(pick.error) : (pick.error as Error).message)}</ErrorAlert>}
      <Button
        className="h-12"
        disabled={pick.isPending}
        onClick={() => {
          setProblem(null);
          pick.mutate(undefined, { onSuccess: onPicked });
        }}
      >
        {addLabel}
      </Button>
    </div>
  );
}

/**
 * One scheme to choose, as a radio button.
 *
 * @param props - Whether it is chosen, its text and its look.
 * @returns The option.
 */
function SchemeOption({ value, checked, title, meta, drop, dashed }: { value: string; checked: boolean; title: string; meta?: string; drop?: boolean; dashed?: boolean }) {
  return (
    <RadioGroup.Item
      value={value}
      className={cn(
        "flex min-h-12 items-center gap-2.5 rounded-lg border px-3 py-1.5 text-left focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none",
        dashed && "border-dashed",
        checked ? "border-primary bg-primary/10" : "border-border bg-muted",
      )}
    >
      <span aria-hidden className={cn("size-4 shrink-0 rounded-full border-2", checked ? "border-primary bg-primary" : "border-planned-border")} />
      <span className="flex flex-col">
        <span className={cn("text-sm font-semibold tabular-nums", drop && "text-drop-foreground")}>{title}</span>
        {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
      </span>
    </RadioGroup.Item>
  );
}

/**
 * Whether a variant has the scheme of a request, whatever their targets.
 *
 * @param v - The variant.
 * @param s - The scheme asked for.
 * @returns True when style, sets and counts are the same.
 */
function sameScheme(v: Variant, s: VariantScheme): boolean {
  if (v.style !== s.style || v.sets !== s.sets) return false;
  if (s.style === "drop") return v.steps.map((x) => x.reps ?? "F").join(">") === (s.steps ?? []).map((x) => x.reps ?? "F").join(">");
  return v.to_failure === !!s.to_failure && (v.reps ?? null) === (s.reps ?? null);
}

/**
 * A scheme and its target in words, before it is a saved variant.
 *
 * @param s - The scheme.
 * @param f - Its variation's tracking and load.
 * @returns The label, e.g. "3 × 10 @ 135".
 */
function variantLabelOf(s: VariantScheme, f: Pick<Variation, "tracking" | "load">): string {
  return variantLabel({
    style: s.style,
    sets: s.sets,
    reps: s.reps ?? null,
    to_failure: !!s.to_failure,
    steps: s.steps ?? [],
    target_weight: s.target_weight ?? null,
    target_seconds: s.target_seconds ?? null,
    tracking: f.tracking,
    load: f.load,
  });
}
