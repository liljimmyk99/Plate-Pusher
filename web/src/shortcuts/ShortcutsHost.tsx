import { Command as CommandPrimitive } from "cmdk";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Command, CommandEmpty, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { inputVariants } from "@/components/ui/input";
import { SETTINGS_PATH, TODAY_PATH } from "../shell/navigation";
import { GROUPS, SHORTCUTS } from "./registry";
import { Keys, ShortcutList } from "./ShortcutList";
import { useShortcuts } from "./useShortcuts";

const PAGES: Record<string, string> = {
  "go-today": TODAY_PATH,
  "go-routines": "/routines",
  "go-exercises": "/exercises",
  "go-history": "/history",
  "go-analytics": "/analytics",
  "go-import": "/import",
  "go-settings": SETTINGS_PATH,
  "new-routine": "/routines/new",
};

/** Actions that need an open dialog, or are the palette itself. */
const PALETTE_SKIPS = ["save", "close", "palette"];

/**
 * Listens for the app's shortcuts and holds the "?" sheet and the Mod+K palette.
 *
 * @returns The two dialogs while open.
 */
export function ShortcutsHost() {
  const navigate = useNavigate();
  const [open, setOpen] = useState<"help" | "palette" | null>(null);

  /**
   * Does what a shortcut names.
   *
   * @param id - The shortcut's id.
   */
  function run(id: string) {
    if (PAGES[id]) return void navigate(PAGES[id]);
    if (id === "search") {
      const box = document.getElementById("search-q");
      if (box) box.focus();
      else void navigate("/search", { state: { focus: true } });
    } else if (id === "help" || id === "palette") {
      setOpen(id);
    }
  }

  useShortcuts(run);

  /**
   * Runs a palette choice once the palette has closed, so it sees the screen and not the palette.
   *
   * @param id - The shortcut's id.
   */
  function choose(id: string) {
    setOpen(null);
    window.setTimeout(() => run(id));
  }

  return (
    <>
      {open === "help" && (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent className="w-[min(560px,calc(100vw-32px))]">
            <DialogHeader>
              <DialogTitle>Keyboard shortcuts</DialogTitle>
              <DialogDescription>Single keys work when you aren’t typing in a field.</DialogDescription>
            </DialogHeader>
            <ShortcutList />
          </DialogContent>
        </Dialog>
      )}
      {open === "palette" && (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent className="w-[min(560px,calc(100vw-32px))]">
            <DialogHeader>
              <DialogTitle>Command palette</DialogTitle>
              <DialogDescription>Type to find an action, then press Enter.</DialogDescription>
            </DialogHeader>
            <Command label="Actions">
              <CommandPrimitive.Input autoFocus className={inputVariants()} placeholder="Find an action" />
              <CommandList className="mt-2">
                <CommandEmpty>No actions match.</CommandEmpty>
                {GROUPS.map((group) => {
                  const items = SHORTCUTS.filter((s) => s.group === group && !PALETTE_SKIPS.includes(s.id));
                  if (!items.length) return null;
                  return (
                    <CommandGroup key={group} heading={group}>
                      {items.map((s) => (
                        <CommandItem key={s.id} value={`${s.group} ${s.label}`} onSelect={() => choose(s.id)} className="min-h-11 justify-between">
                          {s.label}
                          <Keys of={s} />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  );
                })}
              </CommandList>
            </Command>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
