import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * The weekly workout goal (1–7): − value / week +.
 *
 * @param props - The goal, `onChange`, and the id of the heading that names the control.
 * @returns The stepper.
 */
export function GoalStepper({ value, onChange, labelledBy }: { value: number; onChange: (v: number) => void; labelledBy?: string }) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex items-center gap-3">
      <Button type="button" variant="outline" size="icon" aria-label="Fewer workouts per week" disabled={value <= 1} onClick={() => onChange(value - 1)}>
        <Minus aria-hidden />
      </Button>
      <output aria-live="polite" className="min-w-24 text-center font-heading text-2xl font-semibold tabular-nums">
        {value} <span className="text-base font-medium text-muted-foreground">/ week</span>
      </output>
      <Button type="button" variant="outline" size="icon" aria-label="More workouts per week" disabled={value >= 7} onClick={() => onChange(value + 1)}>
        <Plus aria-hidden />
      </Button>
    </div>
  );
}
