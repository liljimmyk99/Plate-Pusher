import * as React from "react"

/*
 * App-wide rule (#172): below Tailwind's `md` breakpoint (768px, what the
 * `md:` classes use) the dock becomes a tab bar. Read from
 * matchMedia so the first render is already right and tests can stub it.
 */
const MOBILE_BREAKPOINT = 768
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`

/**
 * Builds a media query's `subscribe` function for `useSyncExternalStore`.
 *
 * @param query - The media query.
 * @returns A function that calls back on every change and returns its unsubscribe.
 */
const subscribeTo = (query: string) => (onChange: () => void) => {
  const mql = window.matchMedia(query)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}
const subscribe = subscribeTo(QUERY)

/* Tailwind's `lg`: room for a panel beside a form. */
const WIDE = "(min-width: 1024px)"
const subscribeWide = subscribeTo(WIDE)

/**
 * Whether the window is wide enough (1024px and up) for a panel beside a form; updates as it is
 * resized.
 *
 * @returns True on a wide window.
 */
export function useIsWide() {
  return React.useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE).matches,
    () => false
  )
}

/**
 * Whether the window is phone-sized (below 768px); updates as it is resized.
 *
 * @returns True on a phone-sized window.
 */
export function useIsMobile() {
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false
  )
}
