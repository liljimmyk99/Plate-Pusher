import { useId, useState } from "react";
import { SectionCard } from "@/components/SectionCard";
import { Segmented } from "@/components/Segmented";
import { Switch } from "@/components/ui/switch";
import { savedKeepAwake, savedWeightStep, saveKeepAwake, saveWeightStep, WEIGHT_STEPS, type WeightStep } from "@/lib/loggingPrefs";
import { formatPounds } from "@/lib/weight";

/** Logging: the weight step for − / + and keep the screen awake (both per device). */
export function LoggingSection() {
  const id = useId();
  const [step, setStep] = useState<WeightStep>(() => savedWeightStep());
  const [awake, setAwake] = useState(() => savedKeepAwake());
  return (
    <SectionCard title="Logging" description="Saved on this device.">
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">Weight step</span>
          <span className="text-[13px] text-muted-foreground">How much − and + change the weight on a set.</span>
          <Segmented
            label="Weight step"
            value={String(step)}
            options={WEIGHT_STEPS.map((s) => ({ value: String(s), label: `${formatPounds(s)} lb` }))}
            onChange={(v) => {
              const s = Number(v) as WeightStep;
              setStep(s);
              saveWeightStep(s);
            }}
            className="self-start"
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <label htmlFor={id} className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold">Keep screen awake during a workout</span>
            <span className="text-[13px] text-muted-foreground">Uses the browser's wake lock where supported.</span>
          </label>
          <Switch
            id={id}
            checked={awake}
            onCheckedChange={(on) => {
              setAwake(on);
              saveKeepAwake(on);
            }}
          />
        </div>
      </div>
    </SectionCard>
  );
}
