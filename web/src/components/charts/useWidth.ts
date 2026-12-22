import { useLayoutEffect, useRef, useState } from "react";

/**
 * The rendered width of an element, kept current with ResizeObserver, so charts draw in real pixels
 * (crisp text and round dots at any width). Falls back to `initial` before layout and where nothing
 * is measured (tests).
 *
 * @param initial - The width to assume until one is measured.
 * @returns The ref to put on the element, and its width in pixels.
 */
export function useWidth<T extends HTMLElement>(initial = 600) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    /** Measures the element, ignoring a zero width (hidden, or no layout as in tests). */
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(Math.round(w));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}
