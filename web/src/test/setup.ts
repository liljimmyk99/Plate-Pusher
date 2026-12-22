import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(async () => {
  cleanup();
  // Sonner keeps toasts in a module-wide store and replays them to the next Toaster.
  // Imported lazily: cspSafeStyles.test.tsx must stub the CSSOM before Sonner loads.
  (await import("sonner")).toast.dismiss();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.classList.remove("dark");
  window.history.replaceState(null, "", "/");
});

// jsdom has no matchMedia; default to a light system theme. Tests override as needed.
if (!window.matchMedia) {
  /**
   * Stands in for `matchMedia`: no query ever matches.
   * @param query - The media query.
   * @returns A media query list that never changes.
   */
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      /** Does nothing: the result never changes. */
      addEventListener: () => {},
      /** Does nothing: no listener was added. */
      removeEventListener: () => {},
      /** Does nothing: the result never changes. */
      addListener: () => {},
      /** Does nothing: no listener was added. */
      removeListener: () => {},
      /**
       * Dispatches nothing.
       * @returns Always false.
       */
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
}

// Browser APIs that Radix (and so shadcn/ui) components call but jsdom lacks.
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    /** Does nothing: jsdom has no layout to observe. */
    observe() {}
    /** Does nothing. */
    unobserve() {}
    /** Does nothing. */
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
if (!Element.prototype.scrollIntoView) {
  /** Does nothing: jsdom doesn't scroll. */
  Element.prototype.scrollIntoView = () => {};
}
if (!Element.prototype.hasPointerCapture) {
  /**
   * Reports no captured pointer.
   * @returns Always false.
   */
  Element.prototype.hasPointerCapture = () => false;
}
if (!Element.prototype.setPointerCapture) {
  /** Does nothing: jsdom has no pointer capture. */
  Element.prototype.setPointerCapture = () => {};
}
if (!Element.prototype.releasePointerCapture) {
  /** Does nothing: jsdom has no pointer capture. */
  Element.prototype.releasePointerCapture = () => {};
}
