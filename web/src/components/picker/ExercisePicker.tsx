import { Plus } from "lucide-react";
import { useState } from "react";
import { useExercises, type Exercise } from "@/api";
import { Button } from "@/components/ui/button";
import { ExerciseList } from "./ExerciseList";
import { NewExerciseForm } from "./NewExerciseForm";
import type { PickResult, PickTarget } from "./pick";
import { VariationPicker } from "./VariationPicker";

/**
 * Add exercise: search, muscle-group chips and the library; choosing an exercise opens the
 * VariationPicker. "Can't find it? + New exercise" creates one with its first scheme.
 *
 * @param props - What is being added to, and `onPicked`.
 * @returns The step the person is on.
 */
export function ExercisePicker({ target, onPicked }: { target: PickTarget; onPicked: (r: PickResult) => void }) {
  const exercises = useExercises();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<Exercise | null>(null);
  const [creating, setCreating] = useState(false);

  if (creating) return <NewExerciseForm initialName={query.trim()} target={target} onPicked={onPicked} onCancel={() => setCreating(false)} />;
  // The fresh copy, so a variation added from the picker shows up.
  if (chosen) return <VariationPicker exercise={exercises.data?.find((e) => e.id === chosen.id) ?? chosen} target={target} onPicked={onPicked} onClose={() => setChosen(null)} />;
  return (
    <div className="flex flex-col gap-3">
      <ExerciseList query={query} onQuery={setQuery} onPick={setChosen} className="max-h-[50dvh]" />
      <Button variant="outline" className="border-dashed" onClick={() => setCreating(true)}>
        <Plus aria-hidden /> Can't find it? New exercise
      </Button>
    </div>
  );
}
