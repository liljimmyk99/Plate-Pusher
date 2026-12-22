import { ChevronRight, Combine, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { errorMessage, useExercises, useMuscleGroups, type Exercise } from "@/api";
import { exerciseMeta } from "@/lib/library";
import { LoadError } from "@/components/LoadError";
import { LoadingSection } from "@/components/LoadingSection";
import { Chip, ChipRow } from "@/components/library/Chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Page } from "../Page";
import { ExerciseDialog } from "./ExerciseDialog";
import { MergeExercisesDialog } from "./MergeExercisesDialog";
import { SectionLabel } from "@/components/SectionLabel";

const MAX_MERGE = 3;

/**
 * The exercise's groups plus every unarchived variation's extras.
 *
 * @param e - The exercise.
 * @returns The muscle groups' ids.
 */
const effectiveGroups = (e: Exercise) =>
  new Set([...e.muscle_group_ids, ...e.variations.filter((v) => !v.archived).flatMap((v) => v.effective_muscle_group_ids)]);

/**
 * The exercise library (use case 2): an exercise is listed under each of its effective muscle
 * groups (its own plus its variations' extras, "also …" naming the others), with a search over
 * exercise and variation names, a muscle-group filter on effective groups, and an archived filter.
 * Select mode picks 2–3 exercises to merge (use case 19).
 *
 * @returns The page.
 */
export function ExercisesPage() {
  const [showArchived, setShowArchived] = useState(false);
  const exercises = useExercises({ includeArchived: showArchived });
  const groups = useMuscleGroups(true);
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  // A snapshot: once merged, the refetched list no longer has the sources,
  // and the dialog must stay mounted until it has opened the new exercise.
  const [mergeSources, setMergeSources] = useState<Exercise[] | null>(null);
  const navigate = useNavigate();

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (exercises.data ?? [])
      .filter((e) => !q || e.name.toLowerCase().includes(q) || e.variations.some((v) => v.name?.toLowerCase().includes(q)))
      .map((e) => ({ e, in: effectiveGroups(e) }))
      .filter((x) => !groupFilter || x.in.has(groupFilter));
    const all = groups.data ?? [];
    return all
      .map((g) => ({
        group: g,
        items: list
          .filter((x) => x.in.has(g.id))
          .map(({ e, in: ids }) => {
            const also = all.filter((o) => o.id !== g.id && ids.has(o.id)).map((o) => o.name);
            return { e, meta: also.length ? `also ${also.join(", ")} · ${exerciseMeta(e)}` : exerciseMeta(e) };
          }),
      }))
      .filter((s) => s.items.length > 0);
  }, [exercises.data, groups.data, query, groupFilter]);

  const total = exercises.data?.length ?? 0;
  const chosen = selected.map((id) => exercises.data?.find((e) => e.id === id)).filter((e) => e !== undefined);
  /**
   * Selects an exercise to merge, or deselects it. A fourth is ignored.
   *
   * @param id - The exercise's id.
   */
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < MAX_MERGE ? [...s, id] : s));
  /** Leaves select mode and forgets the selection. */
  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
  };
  return (
    <Page
      title="Exercises"
      actions={
        <>
          {total >= 2 && (
            <Button variant="outline" aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
              <Combine aria-hidden /> Select to merge
            </Button>
          )}
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden /> New exercise
          </Button>
        </>
      }
    >
      <MergeExercisesDialog
        sources={mergeSources ?? []}
        open={mergeSources !== null}
        onOpenChange={(o) => !o && setMergeSources(null)}
        onMerged={(e) => {
          stopSelecting();
          navigate(`/exercises/${e.id}`);
        }}
      />
      <ExerciseDialog open={creating} onOpenChange={setCreating} onSaved={(e) => navigate(`/exercises/${e.id}`)} />
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <Input
            type="search"
            aria-label="Search exercises"
            placeholder="Search exercises and variations"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="max-w-sm"
          />
          <label className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground">
            <Checkbox checked={showArchived} onCheckedChange={(c) => setShowArchived(c === true)} />
            Show archived
          </label>
        </div>
        <ChipRow role="group" aria-label="Filter by muscle group">
          <Chip selected={groupFilter === null} aria-pressed={groupFilter === null} onClick={() => setGroupFilter(null)}>
            All
          </Chip>
          {(groups.data ?? [])
            .filter((g) => !g.deprecated)
            .map((g) => (
              <Chip key={g.id} selected={groupFilter === g.id} aria-pressed={groupFilter === g.id} onClick={() => setGroupFilter(g.id)}>
                {g.name}
              </Chip>
            ))}
        </ChipRow>
      </div>

      {exercises.isError ? (
        <LoadError message={errorMessage(exercises.error)} onRetry={() => void exercises.refetch()} />
      ) : exercises.isPending || groups.isPending ? (
        <LoadingSection label="Loading exercises" />
      ) : total === 0 ? (
        <Card className="items-center gap-3 border-dashed p-8 text-center">
          <p className="m-0 font-semibold">No exercises yet</p>
          <p className="m-0 text-sm text-muted-foreground">Add the exercises you do, then build routines from them</p>
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden /> New exercise
          </Button>
        </Card>
      ) : sections.length === 0 ? (
        <p className="m-0 text-muted-foreground">No exercises match</p>
      ) : (
        <div className="flex flex-col gap-6">
          {sections.map(({ group, items }) => (
            <section key={group.id} aria-labelledby={`group-${group.id}`} className="flex flex-col gap-2">
              <SectionLabel as="h2" id={`group-${group.id}`} className="m-0">
                {`${group.name} · ${items.length}`}
              </SectionLabel>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {items.map(({ e, meta }) => (
                  <li key={e.id}>
                    {selecting ? (
                      <label className="flex min-h-15 cursor-pointer items-center gap-3 rounded-xl border bg-card px-4 py-3 has-[[data-state=checked]]:border-primary">
                        <Checkbox
                          checked={selected.includes(e.id)}
                          disabled={!selected.includes(e.id) && selected.length >= MAX_MERGE}
                          onCheckedChange={() => toggle(e.id)}
                          className="size-5"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex items-center gap-2 font-semibold">
                            {e.name}
                            {e.archived && <Badge variant="archived">Archived</Badge>}
                          </span>
                          <span className="text-meta text-muted-foreground first-letter:uppercase">{meta}</span>
                        </span>
                      </label>
                    ) : (
                      <Link
                        to={`/exercises/${e.id}`}
                        className="flex min-h-15 items-center gap-3 rounded-xl border bg-card px-4 py-3 text-foreground no-underline hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none"
                      >
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="flex items-center gap-2 font-semibold">
                            {e.name}
                            {e.archived && <Badge variant="archived">Archived</Badge>}
                          </span>
                          <span className="text-meta text-muted-foreground first-letter:uppercase">{meta}</span>
                        </span>
                        <ChevronRight aria-hidden className="size-5 text-muted-foreground" />
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {selecting && (
        <div
          role="region"
          aria-label="Merge selection"
          className="sticky bottom-[calc(var(--nav-clearance)+0.5rem)] z-10 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3 shadow-lg"
        >
          <p className="m-0 mr-auto text-sm text-muted-foreground">
            {selected.length === 0 ? `Pick 2 or ${MAX_MERGE} exercises that are the same movement` : `${selected.length} of ${MAX_MERGE} selected`}
          </p>
          <Button variant="outline" onClick={stopSelecting}>
            Cancel
          </Button>
          <Button disabled={selected.length < 2} onClick={() => setMergeSources(chosen)}>
            {selected.length >= 2 ? `Merge ${selected.length} exercises` : "Merge exercises"}
          </Button>
        </div>
      )}
    </Page>
  );
}
