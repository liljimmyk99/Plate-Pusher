import { useId } from "react";
import { SectionCard } from "@/components/SectionCard";
import { Switch } from "@/components/ui/switch";
import { setShortcutsEnabled, useShortcutsEnabled } from "../../shortcuts/enabled";
import { ShortcutList } from "../../shortcuts/ShortcutList";

/**
 * Settings → Keyboard shortcuts: the on/off switch for this browser, and the list.
 *
 * @returns The two cards.
 */
export function ShortcutsSection() {
  const id = useId();
  const on = useShortcutsEnabled();
  return (
    <>
      <SectionCard title="Single-key shortcuts" description="Saved in this browser only.">
        <div className="flex items-center gap-3">
          <Switch id={id} checked={on} onCheckedChange={setShortcutsEnabled} aria-describedby={`${id}-hint`} />
          <div className="flex flex-col">
            <label htmlFor={id} className="text-sm font-medium">
              Keyboard shortcuts
            </label>
            <span id={`${id}-hint`} className="text-meta text-muted-foreground">
              Off stops single keys and two-key sequences. Ctrl or ⌘ combinations and Esc keep working.
            </span>
          </div>
        </div>
      </SectionCard>
      <SectionCard title="All shortcuts">
        <ShortcutList />
      </SectionCard>
    </>
  );
}
