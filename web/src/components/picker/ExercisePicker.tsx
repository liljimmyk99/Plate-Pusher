import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useExercises, useMuscleGroups, type Exercise } from "@/api";
import { Chip, ChipRow } from "@/components/library/Chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NewExerciseForm } from "./NewExerciseForm";
import type { PickResult, PickTarget } from "./pick";
import { VariationPicker } from "./VariationPicker";
import { SectionLabel } from "@/components/SectionLabel";
import { primaryGroup } from "@/lib/m7shim";

function variationCount(e: Exercise): string {
  const n = e.variations.filter((v) => !v.archived).length;
  return `${n} ${n === 1 ? "variation" : "variations"}`;
}

/**
 * Add exercise: search, muscle-group chips and the library; choosing an
 * exercise opens the VariationPicker. "Can't find it? + New exercise"
 * creates one with its first scheme.
 */
export function ExercisePicker({ target, onPicked }: { target: PickTarget; onPicked: (r: PickResult) => void }) {
  const exercises = useExercises();
  const groups = useMuscleGroups();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Exercise | null>(null);
  const [creating, setCreating] = useState(false);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (exercises.data ?? []).filter(
      (e) => (!q || e.name.toLowerCase().includes(q)) && (!group || e.muscle_group_ids.includes(group)),
    );
    return (groups.data ?? []).map((g) => ({ g, items: list.filter((e) => primaryGroup(e) === g.id) })).filter((s) => s.items.length);
  }, [exercises.data, groups.data, query, group]);

  if (creating) return <NewExerciseForm initialName={query.trim()} target={target} onPicked={onPicked} onCancel={() => setCreating(false)} />;
  // The fresh copy, so a variation added from the picker shows up.
  if (chosen) return <VariationPicker exercise={exercises.data?.find((e) => e.id === chosen.id) ?? chosen} target={target} onPicked={onPicked} onClose={() => setChosen(null)} />;
  return (
    <div className="flex flex-col gap-3">
      <Input type="search" aria-label="Search exercises" placeholder="Search exercises" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      <ChipRow role="group" aria-label="Filter by muscle group">
        <Chip selected={group === null} aria-pressed={group === null} onClick={() => setGroup(null)}>
          All
        </Chip>
        {(groups.data ?? []).map((g) => (
          <Chip key={g.id} selected={group === g.id} aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>
            {g.name}
          </Chip>
        ))}
      </ChipRow>
      <div className="flex max-h-[50dvh] flex-col gap-3 overflow-y-auto">
        {sections.map(({ g, items }) => (
          <div key={g.id} className="flex flex-col gap-1">
            <SectionLabel className="px-1 pt-1">{g.name}</SectionLabel>
            {items.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => setChosen(e)}
                className="flex min-h-12 items-center justify-between gap-2 rounded-lg bg-muted px-3 text-left text-sm font-medium hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none"
              >
                <span>{e.name}</span>
                <span className="text-xs text-muted-foreground">{variationCount(e)}</span>
              </button>
            ))}
          </div>
        ))}
        {exercises.isSuccess && sections.length === 0 && <p className="m-0 text-sm text-muted-foreground">No exercises match</p>}
      </div>
      <Button variant="outline" className="border-dashed" onClick={() => setCreating(true)}>
        <Plus aria-hidden /> Can't find it? New exercise
      </Button>
    </div>
  );
}
