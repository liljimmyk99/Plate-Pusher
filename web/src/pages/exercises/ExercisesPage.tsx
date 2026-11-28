import { ChevronRight, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { errorMessage, useExercises, useMuscleGroups } from "@/api";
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

/**
 * The exercise library (use case 2): grouped by primary muscle group, with
 * search, a muscle-group filter that also matches secondary groups, and an
 * archived filter.
 */
export function ExercisesPage() {
  const [showArchived, setShowArchived] = useState(false);
  const exercises = useExercises({ includeArchived: showArchived });
  const groups = useMuscleGroups(true);
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (exercises.data ?? []).filter(
      (e) =>
        (!q || e.name.toLowerCase().includes(q)) &&
        (!groupFilter || e.primary_muscle_group_id === groupFilter || e.secondary_muscle_group_ids.includes(groupFilter)),
    );
    return (groups.data ?? [])
      .map((g) => ({ group: g, items: list.filter((e) => e.primary_muscle_group_id === g.id) }))
      .filter((s) => s.items.length > 0);
  }, [exercises.data, groups.data, query, groupFilter]);

  const total = exercises.data?.length ?? 0;
  return (
    <Page
      title="Exercises"
      actions={
        <Button onClick={() => setCreating(true)}>
          <Plus aria-hidden /> New exercise
        </Button>
      }
    >
      <ExerciseDialog open={creating} onOpenChange={setCreating} onSaved={(e) => navigate(`/exercises/${e.id}`)} />
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <Input
            type="search"
            aria-label="Search exercises"
            placeholder="Search exercises"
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
          <p className="m-0 text-sm text-muted-foreground">Add the exercises you do, then build routines from them.</p>
          <Button onClick={() => setCreating(true)}>
            <Plus aria-hidden /> New exercise
          </Button>
        </Card>
      ) : sections.length === 0 ? (
        <p className="m-0 text-muted-foreground">No exercises match.</p>
      ) : (
        <div className="flex flex-col gap-6">
          {sections.map(({ group, items }) => (
            <section key={group.id} aria-labelledby={`group-${group.id}`} className="flex flex-col gap-2">
              <h2 id={`group-${group.id}`} className="m-0 text-xs font-bold tracking-[0.08em] text-muted-foreground uppercase">
                {`${group.name} · ${items.length}`}
              </h2>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {items.map((e) => (
                  <li key={e.id}>
                    <Link
                      to={`/exercises/${e.id}`}
                      className="flex min-h-15 items-center gap-3 rounded-xl border bg-card px-4 py-3 text-foreground no-underline hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none"
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center gap-2 font-semibold">
                          {e.name}
                          {e.archived && <Badge variant="archived">Archived</Badge>}
                        </span>
                        <span className="text-[13px] text-muted-foreground">{exerciseMeta(e)}</span>
                      </span>
                      <ChevronRight aria-hidden className="size-5 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Page>
  );
}
