import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useState } from "react";
import { ApiError, errorMessage, unwrap, useLibMutation, useSupersets, type Superset, type Variant, type VariantScheme } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { ExercisePicker } from "@/components/picker/ExercisePicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supersetName } from "@/lib/library";
import { memberLetter, variantLabel } from "@/lib/scheme";
import { SectionLabel } from "@/components/SectionLabel";
import { StackedLabel } from "@/components/FormField";
import { variationLabel } from "@/lib/m7shim";

/** A member being built: one the superset already has, or a new scheme. */
type Member =
  | { kind: "existing"; variant: Variant }
  | { kind: "new"; scheme: VariantScheme; exerciseName: string; variationName: string; label: string };

const memberTitle = (m: Member) =>
  m.kind === "existing" ? `${m.variant.exercise_name} · ${variationLabel(m.variant)}` : `${m.exerciseName} · ${m.variationName}`;
const memberScheme = (m: Member) => (m.kind === "existing" ? variantLabel(m.variant) : m.label);

/**
 * Add superset (use case 3): reuse an existing superset in one tap, or build
 * one from two or more members (any exercises, the same one twice with
 * different variations too), each chosen with the variation picker, in
 * order. With `superset`, edits that superset's name and members instead.
 */
export function SupersetBuilder({ superset, onDone }: { superset?: Superset; onDone: (s: Superset) => void }) {
  const existing = useSupersets().data ?? [];
  const [name, setName] = useState(superset?.name ?? "");
  const [members, setMembers] = useState<Member[]>(() => superset?.members.map((m) => ({ kind: "existing", variant: m.variant })) ?? []);
  const [adding, setAdding] = useState(false);

  const save = useLibMutation(async (api) => {
    const body = members.map((m) => (m.kind === "existing" ? { variant_id: m.variant.id } : { scheme: m.scheme }));
    if (!superset) return unwrap(api.POST("/v1/supersets", { body: { name: name.trim() || undefined, members: body } }));
    if ((superset.name ?? "") !== name.trim())
      await unwrap(api.PATCH("/v1/supersets/{id}", { params: { path: { id: superset.id } }, body: { name: name.trim() || null } }));
    return unwrap(api.PUT("/v1/supersets/{id}/members", { params: { path: { id: superset.id } }, body: { members: body } }));
  });

  const move = (i: number, d: -1 | 1) => {
    const next = [...members];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setMembers(next);
  };
  const reusable = superset ? [] : existing;
  return (
    <div className="flex flex-col gap-5">
      {reusable.length > 0 && !adding && (
        <section aria-labelledby="reuse" className="flex flex-col gap-2">
          <SectionLabel as="h3" id="reuse" className="m-0">
            Reuse a superset
          </SectionLabel>
          {reusable.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => onDone(s)}
              className="flex min-h-12 flex-col items-start gap-0.5 rounded-lg border border-superset-border bg-muted px-3 py-2 text-left hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none"
            >
              <span className="text-sm font-semibold">{supersetName(s)}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{s.members.map((m) => variantLabel(m.variant)).join(" · ")}</span>
            </button>
          ))}
        </section>
      )}

      {adding ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">{`Member ${memberLetter(members.length + 1)}`}</span>
          <ExercisePicker
            target="superset"
            onPicked={(r) => {
              setMembers([
                ...members,
                r.kind === "scheme"
                  ? { kind: "new", scheme: r.scheme, exerciseName: r.exerciseName, variationName: r.variationName, label: r.label }
                  : { kind: "existing", variant: r.variant },
              ]);
              setAdding(false);
            }}
          />
          <Button variant="ghost" className="self-start" onClick={() => setAdding(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <form
          aria-label={superset ? "Edit superset" : "New superset"}
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined, { onSuccess: onDone });
          }}
        >
          <SectionLabel as="h3" className="m-0">{superset ? "Members" : "Build a superset"}</SectionLabel>
          <StackedLabel>
            Name (optional)
            <Input value={name} maxLength={80} placeholder="e.g. Arm finisher" onChange={(e) => setName(e.target.value)} />
          </StackedLabel>
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {members.map((m, i) => (
              <li key={i} aria-label={`${memberLetter(i + 1)} · ${memberTitle(m)}`} className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2">
                <span className="w-5 font-semibold text-muted-foreground">{memberLetter(i + 1)}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">{memberTitle(m)}</span>
                  <span className="text-xs text-info tabular-nums">{memberScheme(m)}</span>
                </span>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${memberLetter(i + 1)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp aria-hidden />
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${memberLetter(i + 1)} down`} disabled={i === members.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown aria-hidden />
                </Button>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${memberLetter(i + 1)}`} onClick={() => setMembers(members.filter((_, j) => j !== i))}>
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
          <Button type="button" variant="outline" className="self-start border-dashed" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add member
          </Button>
          {members.length < 2 && <p className="m-0 text-meta text-muted-foreground">A superset needs at least two members</p>}
          {save.isError && (
            <ErrorAlert>
              {save.error instanceof ApiError && save.error.code === "superset_duplicate_member"
                ? "The same exercise, variation and scheme is in the superset twice. Change one of them."
                : errorMessage(save.error)}
            </ErrorAlert>
          )}
          <Button type="submit" className="h-12" disabled={members.length < 2 || save.isPending}>
            {superset ? "Save superset" : "Add superset to routine"}
          </Button>
        </form>
      )}
    </div>
  );
}
