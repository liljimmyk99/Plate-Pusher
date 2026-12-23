import { Plus } from "lucide-react";
import { useState } from "react";
import { ApiError, errorMessage, unwrap, useLibMutation, type Exercise, type ExercisePageData, type Variation } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { SchemeForm } from "@/components/library/SchemeForm";
import { draftToScheme, newDraft } from "@/components/library/schemeDraft";
import { VariantCard } from "@/components/library/VariantCard";
import { Button } from "@/components/ui/button";
import { withOthers } from "@/lib/library";
import { SectionLabel } from "@/components/SectionLabel";

const grid = "grid grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))]";

/**
 * A card's stats and detail link from the page.
 *
 * @param page - The exercise page's data.
 * @param variantId - The variant on the card.
 * @param openId - The variant whose detail is open.
 * @returns The card's `stats`, `detailHref` and `open` props.
 */
function trend(page: ExercisePageData, variantId: string, openId: string | undefined) {
  return {
    stats: page.variant_stats.find((s) => s.variant_id === variantId),
    detailHref: `/exercises/${page.exercise.id}/variants/${variantId}`,
    open: openId === variantId,
  };
}

/**
 * A variation's isolated variants as cards, then the Add variant tile.
 *
 * @param props - The page's data, the variation, and which variants to show.
 * @returns The grid of cards.
 */
export function VariationVariants({
  page,
  variation,
  showArchived,
  openId,
}: {
  page: ExercisePageData;
  variation: Variation;
  showArchived: boolean;
  /** The variant whose detail is open. */
  openId?: string;
}) {
  const variants = (page.variations.find((r) => r.variation.id === variation.id)?.variants ?? []).filter(
    (v) => v.superset_id === null && (showArchived || !v.archived),
  );
  return (
    <div className={grid}>
      {variants.map((v) => (
        <VariantCard key={v.id} variant={v} {...trend(page, v.id, openId)} />
      ))}
      <AddVariant exercise={page.exercise} variation={variation} />
    </div>
  );
}

/**
 * The Add variant tile, which opens a New scheme form for the variation.
 *
 * @param props - The variation and its exercise.
 * @returns The tile, or the form once it is opened.
 */
function AddVariant({ exercise, variation }: { exercise: Exercise; variation: Variation }) {
  const name = variation.name ?? exercise.name;
  const [draft, setDraft] = useState<ReturnType<typeof newDraft> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const add = useLibMutation((api, body: NonNullable<ReturnType<typeof draftToScheme>["scheme"]>) =>
    unwrap(api.POST("/v1/variants", { body })),
  );
  if (!draft)
    return (
      <button
        type="button"
        onClick={() => setDraft(newDraft())}
        className="flex min-h-30 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-planned-border text-sm font-semibold text-foreground hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none"
      >
        <Plus aria-hidden className="size-5 text-muted-foreground" />
        Add variant{" "}
        <span className="text-xs font-medium text-muted-foreground">sets × reps or drop set</span>
        <span className="sr-only">, {name}</span>
      </button>
    );
  const exists = add.error instanceof ApiError && add.error.code === "variant_exists";
  return (
    <form
      aria-label={`New ${name} variant`}
      className="flex flex-col gap-3 rounded-xl border border-primary bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const r = draftToScheme(draft, variation.id, variation);
        setProblem(r.problem ?? null);
        if (r.scheme) add.mutate(r.scheme, { onSuccess: () => setDraft(null) });
      }}
    >
      <span className="text-sm font-semibold">{`New ${name} variant`}</span>
      <SchemeForm exercise={{ name: exercise.name, tracking: variation.tracking, load: variation.load }} value={draft} onChange={setDraft} />
      {(problem || add.isError) && (
        <ErrorAlert>{problem ?? (exists ? `${name} already has this scheme.` : errorMessage(add.error))}</ErrorAlert>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={add.isPending}>
          Add variant
        </Button>
        <Button type="button" variant="ghost" onClick={() => (setDraft(null), setProblem(null), add.reset())}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * In supersets: each superset member of this exercise, titled with the other members.
 *
 * @param props - The page's data and which variants to show.
 * @returns The cards, or nothing when there are none.
 */
VariationVariants.Supersets = function Supersets({ page, showArchived, openId }: { page: ExercisePageData; showArchived: boolean; openId?: string }) {
  const cards = page.supersets
    .filter((s) => showArchived || !s.archived)
    .flatMap((s) =>
      s.members
        .filter((m) => m.variant.exercise_id === page.exercise.id && (showArchived || !m.variant.archived))
        .map((m) => ({ s, v: m.variant })),
    );
  if (cards.length === 0) return null;
  return (
    <>
      <SectionLabel as="h3" className="m-0 mt-2">In supersets</SectionLabel>
      <div className={grid}>
        {cards.map(({ s, v }) => (
          <VariantCard key={v.id} variant={v} tag={withOthers(s, v)} {...trend(page, v.id, openId)} />
        ))}
      </div>
    </>
  );
};
