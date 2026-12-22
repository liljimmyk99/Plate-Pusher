import { useEffect, type ReactNode } from "react";
import { SectionLabel } from "@/components/SectionLabel";

/**
 * A screen's frame inside the shell: optional eyebrow, the page title (which also names the browser
 * tab) and the content. The title takes focus after navigation (see AppShell), hence tabIndex -1.
 *
 * @param props - The title and what goes around it, with the content as `children`.
 * @returns The page.
 */
export function Page({
  title,
  eyebrow,
  description,
  actions,
  children,
}: {
  title: string;
  eyebrow?: string;
  /** A line under the title. */
  description?: string;
  /** Controls beside the title, e.g. a month switcher. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · Plate Pusher`;
  }, [title]);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          {eyebrow && <SectionLabel as="p" className="m-0">{eyebrow}</SectionLabel>}
          {/* Focused by code after navigation, not something to operate: no focus outline. */}
          <h1 className="m-0 text-3xl leading-[1.2] font-semibold tracking-[-0.02em] focus:outline-none" tabIndex={-1}>
            {title}
          </h1>
          {description && <p className="m-0 text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}
