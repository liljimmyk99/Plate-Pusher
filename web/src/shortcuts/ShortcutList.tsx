import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { isApplePlatform } from "../shell/platform";
import { displayKey, GROUPS, SHORTCUTS, type Shortcut } from "./registry";

/**
 * A shortcut's keys as key caps.
 * @param props - The shortcut.
 * @returns The alternatives, "or" between them.
 */
export function Keys({ of }: { of: Shortcut }) {
  const apple = isApplePlatform();
  return (
    <span className="flex flex-wrap items-center justify-end gap-1.5">
      {of.keys.map((key, i) => (
        <span key={key} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-xs text-muted-foreground">or</span>}
          <Kbd>{displayKey(key, apple)}</Kbd>
        </span>
      ))}
    </span>
  );
}

/**
 * Every shortcut, grouped and searchable: Settings › Keyboard shortcuts and the "?" sheet.
 * @returns The search box and the groups.
 */
export function ShortcutList() {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const apple = isApplePlatform();
  const shown = SHORTCUTS.filter(
    (s) => !q || [s.group, s.label, ...s.keys.map((k) => displayKey(k, apple))].some((t) => t.toLowerCase().includes(q)),
  );
  return (
    <div className="flex flex-col gap-4">
      <Input type="search" aria-label="Search shortcuts" placeholder="Search shortcuts" value={query} onChange={(e) => setQuery(e.target.value)} />
      {shown.length === 0 && <p className="m-0 text-sm text-muted-foreground">No shortcuts match.</p>}
      {GROUPS.filter((g) => shown.some((s) => s.group === g)).map((group) => (
        <div key={group}>
          <h3 className="m-0 mb-1 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">{group}</h3>
          <ul aria-label={group} className="m-0 list-none p-0">
            {shown
              .filter((s) => s.group === group)
              .map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-4 border-b border-border py-2 text-sm last:border-b-0">
                  <span>{s.label}</span>
                  <Keys of={s} />
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
