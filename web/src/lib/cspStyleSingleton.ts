/**
 * Stands in for `react-style-singleton` (aliased in vite.config.ts), which Radix
 * dialogs and menus use, through `react-remove-scroll`, to lock page scrolling
 * while they are open.
 *
 * The package injects its CSS as a <style> element. The Content-Security-Policy
 * (deploy/Caddyfile) blocks inline styles: `style-src` has no 'unsafe-inline',
 * and a hash can't work because the CSS contains the scrollbar's width. This
 * version adds the same CSS as a constructed stylesheet (`adoptedStyleSheets`),
 * which the CSP doesn't restrict. Same exports and behaviour as the package
 * (v2.2): the CSS is added when the first instance mounts and removed when the
 * last one unmounts. Where constructed stylesheets aren't supported, nothing is
 * added, so the page simply doesn't lock while a dialog is open.
 */
import { useEffect } from "react";

/**
 * Whether the browser supports constructed stylesheets.
 *
 * @returns True when it does.
 */
function canAdopt(): boolean {
  return (
    typeof document !== "undefined" &&
    "adoptedStyleSheets" in document &&
    typeof CSSStyleSheet === "function" &&
    "replaceSync" in CSSStyleSheet.prototype
  );
}

/**
 * A stylesheet shared by every instance that adds it, counted so the last one out removes it.
 *
 * @returns The sheet's `add` and `remove`.
 */
export function stylesheetSingleton() {
  let counter = 0;
  let sheet: CSSStyleSheet | null = null;
  return {
    /**
     * Counts one more user, and adopts the CSS for the first.
     *
     * @param style - The CSS text; only the first user's is used.
     */
    add(style: string) {
      if (counter === 0 && canAdopt()) {
        sheet = new CSSStyleSheet();
        sheet.replaceSync(style);
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      counter++;
    },
    /** Counts one user fewer, and drops the CSS after the last. */
    remove() {
      counter--;
      if (counter === 0 && sheet) {
        const added = sheet;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== added);
        sheet = null;
      }
    },
  };
}

/**
 * Builds a hook around one shared stylesheet.
 *
 * @returns The hook.
 */
export function styleHookSingleton() {
  const sheet = stylesheetSingleton();
  /**
   * Adds the CSS while the component is mounted.
   *
   * @param styles - The CSS text.
   * @param isDynamic - Whether to follow later changes to `styles`.
   */
  return function useStyle(styles: string, isDynamic?: boolean) {
    useEffect(
      () => {
        sheet.add(styles);
        return () => sheet.remove();
      },
      // As in the package: added once on mount; changed only when marked dynamic.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [styles && isDynamic],
    );
  };
}

/**
 * Builds a component around one shared stylesheet, the package's main export.
 *
 * @returns The component.
 */
export function styleSingleton() {
  const useStyle = styleHookSingleton();
  /**
   * Adds its CSS while mounted.
   *
   * @param props - The CSS as `styles`, and `dynamic` to follow its later changes.
   * @returns Nothing to render.
   */
  return function Sheet({ styles, dynamic }: { styles: string; dynamic?: boolean }) {
    useStyle(styles, dynamic);
    return null;
  };
}
