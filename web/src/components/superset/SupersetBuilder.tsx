import { Plus, X } from "lucide-react";
import { useState } from "react";
import { ApiError, errorMessage, unwrap, useLibMutation, useSupersets, type Superset, type Variant, type VariantScheme } from "@/api";
import { ErrorAlert } from "@/components/LoadError";
import { ExercisePicker } from "@/components/picker/ExercisePicker";
import { MoveMenu, SortableList, SortableRow } from "@/components/sortable/Sortable";
import { inOrder, moveId } from "@/components/sortable/order";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supersetName } from "@/lib/library";
import { memberLetter, variantLabel } from "@/lib/scheme";
import { SectionLabel } from "@/components/SectionLabel";
import { StackedLabel } from "@/components/FormField";

/** A member being built: one the superset already has, or a new scheme. */
type Member = { key: string } & (
  | { kind: "existing"; variant: Variant }
  | { kind: "new"; scheme: VariantScheme; displayName: string; label: string }
);

let nextKey = 0;
/**
 * A key for a new member row, unique on this page.
 *
 * @returns The key.
 */
const newKey = () => `m${nextKey++}`;

/**
 * A member's display name.
 *
 * @param m - The member.
 * @returns The name.
 */
const memberTitle = (m: Member) =>
  m.kind === "existing" ? m.variant.display_name : m.displayName;
/**
 * A member's scheme and target.
 *
 * @param m - The member.
 * @returns The label.
 */
const memberScheme = (m: Member) => (m.kind === "existing" ? variantLabel(m.variant) : m.label);

/**
 * Add superset (use case 3): reuse an existing superset in one tap, or build one from two or more
 * members (any exercises, the same one twice with different variations too), each chosen with the
 * variation picker, in order. With `superset`, edits that superset's name and members instead.
 *
 * @param props - The superset to edit, if any, what a new one is added to, and `onDone` with the one
 *   chosen or saved.
 * @returns The builder.
 */
export function SupersetBuilder({ superset, target = "routine", onDone }: { superset?: Superset; target?: "routine" | "workout"; onDone: (s: Superset) => void }) {
  const existing = useSupersets().data ?? [];
  const [name, setName] = useState(superset?.name ?? "");
  const [members, setMembers] = useState<Member[]>(() => superset?.members.map((m) => ({ key: newKey(), kind: "existing", variant: m.variant })) ?? []);
  const [adding, setAdding] = useState(false);

  const save = useLibMutation(async (api) => {
    const body = members.map((m) => (m.kind === "existing" ? { variant_id: m.variant.id } : { scheme: m.scheme }));
    if (!superset) return unwrap(api.POST("/v1/supersets", { body: { name: name.trim() || undefined, members: body } }));
    if ((superset.name ?? "") !== name.trim())
      await unwrap(api.PATCH("/v1/supersets/{id}", { params: { path: { id: superset.id } }, body: { name: name.trim() || null } }));
    return unwrap(api.PUT("/v1/supersets/{id}/members", { params: { path: { id: superset.id } }, body: { members: body } }));
  });

  const keys = members.map((m) => m.key);
  /**
   * Moves a member to another's place.
   *
   * @param id - The member's key.
   * @param overId - The key of the member whose place it takes.
   */
  const move = (id: string, overId: string) => setMembers(inOrder(members, moveId(keys, id, overId), (m) => m.key));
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
                  ? { key: newKey(), kind: "new", scheme: r.scheme, displayName: r.displayName, label: r.label }
                  : { key: newKey(), kind: "existing", variant: r.variant },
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
          <SortableList ids={keys} onMove={move}>
            <ol className="m-0 flex list-none flex-col gap-2 p-0">
              {members.map((m, i) => {
                const letter = memberLetter(i + 1);
                return (
                  <SortableRow
                    key={m.key}
                    id={m.key}
                    name={`${letter} · ${memberTitle(m)}`}
                    aria-label={`${letter} · ${memberTitle(m)}`}
                    className="flex items-center gap-2 rounded-lg bg-muted py-1 pr-2"
                  >
                    {(handle) => (
                      <>
                        {handle}
                        <span className="w-5 font-semibold text-muted-foreground">{letter}</span>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="text-sm font-medium">{memberTitle(m)}</span>
                          <span className="text-xs text-info tabular-nums">{memberScheme(m)}</span>
                        </span>
                        <MoveMenu name={letter} ids={keys} id={m.key} onMove={move} />
                        <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${letter}`} onClick={() => setMembers(members.filter((x) => x !== m))}>
                          <X aria-hidden />
                        </Button>
                      </>
                    )}
                  </SortableRow>
                );
              })}
            </ol>
          </SortableList>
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
            {superset ? "Save superset" : `Add superset to ${target}`}
          </Button>
        </form>
      )}
    </div>
  );
}
