import { RadioGroup } from "@/components/ui/radio-group";
import { Check } from "lucide-react";
import { useState } from "react";
import { SectionCard } from "@/components/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ACCENTS, accentHex, applyAccent, saveAccent, savedAccent, visibleOnBackground, type Accent, type AccentName } from "@/theme/accent";
import { HEX_RE } from "@/theme/color";
import { cn } from "@/lib/utils";
import { StackedLabel } from "@/components/FormField";
import { SectionLabel } from "@/components/SectionLabel";

/**
 * The tag on cards saved in this browser rather than on the account.
 *
 * @returns The tag.
 */
export const ThisDevice = () => <Badge variant="info">This device</Badge>;

const NAMES: Record<AccentName, string> = { orange: "Orange", blue: "Blue", green: "Green", red: "Red" };
const SWATCH: Record<AccentName, string> = { orange: "bg-swatch-orange", blue: "bg-swatch-blue", green: "bg-swatch-green", red: "bg-swatch-red" };

/**
 * Accent colour (root §10): a preset or a custom hex, saved on this device and applied at once. A
 * custom colour too dark for the background is lightened for text and charts (the note says so).
 *
 * @returns The section.
 */
export function AccentSection() {
  const [accent, setAccent] = useState<Accent>(() => savedAccent());
  const custom = !(accent in ACCENTS);
  const [hex, setHex] = useState(custom ? accent : "");
  /**
   * Applies a colour at once and saves it on this device.
   *
   * @param a - The colour.
   */
  const choose = (a: Accent) => {
    setAccent(a);
    saveAccent(a);
    applyAccent(a);
  };
  const hexOk = HEX_RE.test(hex);
  const lightened = custom && visibleOnBackground(accentHex(accent)).toLowerCase() !== accentHex(accent).toLowerCase();
  return (
    <SectionCard
      title="Accent colour"
      description="Main buttons, Done, progress, streaks and PRs. Blue stays the colour for targets and charts."
      action={<ThisDevice />}
    >
      <div className="flex flex-col gap-4">
        <RadioGroup.Root
          value={custom ? "custom" : accent}
          onValueChange={(v) => {
            if (v !== "custom") choose(v as Accent);
            else if (hexOk) choose(hex.toLowerCase() as Accent);
          }}
          aria-label="Accent colour"
          className="flex flex-wrap gap-2"
        >
          {(Object.keys(ACCENTS) as AccentName[]).map((a) => (
            <RadioGroup.Item
              key={a}
              value={a}
              className={cn(
                "flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm font-semibold focus-visible:ring-[3px] focus-visible:ring-ring/35 focus-visible:outline-none",
                accent === a ? "border-foreground" : "border-input hover:bg-accent",
              )}
            >
              <span aria-hidden className={cn("flex size-5 items-center justify-center rounded-full", SWATCH[a])}>
                {accent === a && <Check className="size-3.5 text-black" />}
              </span>
              {NAMES[a]}
            </RadioGroup.Item>
          ))}
          <RadioGroup.Item
            value="custom"
            disabled={!hexOk}
            className={cn("flex min-h-11 items-center rounded-full border px-3 text-sm font-semibold disabled:opacity-50", custom ? "border-foreground" : "border-input")}
          >
            Custom
          </RadioGroup.Item>
        </RadioGroup.Root>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (hexOk) choose(hex.toLowerCase() as Accent);
          }}
        >
          <StackedLabel>
            Hex
            <Input
              value={hex}
              maxLength={7}
              placeholder="#ff7a1a"
              aria-invalid={hex !== "" && !hexOk ? true : undefined}
              onChange={(e) => setHex(e.target.value.startsWith("#") || e.target.value === "" ? e.target.value : `#${e.target.value}`)}
              className="w-32 font-mono"
            />
          </StackedLabel>
          <StackedLabel>
            Pick
            <input
              type="color"
              value={hexOk ? hex : accentHex(accent)}
              onChange={(e) => {
                setHex(e.target.value);
                choose(e.target.value as Accent);
              }}
              className="h-11 w-14 cursor-pointer rounded-md border bg-card p-1"
            />
          </StackedLabel>
          <Button type="submit" variant="outline" disabled={!hexOk}>
            Use colour
          </Button>
        </form>
        <p role="status" className="m-0 text-meta text-muted-foreground">
          {hex !== "" && !hexOk
            ? "Enter a 6-digit hex colour, like #ff7a1a."
            : lightened
              ? "Lightened for text and charts so it stays readable on the dark background"
              : ""}
        </p>
        <div aria-label="Preview" role="group" className="flex flex-wrap items-center gap-3 rounded-xl border bg-background p-4">
          <SectionLabel as="span">Preview</SectionLabel>
          <Button type="button" tabIndex={-1}>
            Start workout
          </Button>
          <Badge>New PR</Badge>
          <span aria-hidden="true" className="h-2 w-30 overflow-hidden rounded-full bg-muted">
            <span className="block h-full w-3/5 bg-primary" />
          </span>
          <span className="font-heading text-lg font-semibold text-primary">5-week streak</span>
        </div>
      </div>
    </SectionCard>
  );
}
