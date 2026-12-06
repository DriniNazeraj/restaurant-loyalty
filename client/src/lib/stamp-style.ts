import { useSyncExternalStore } from "react";
import { isDemoActiveInTab } from "@/lib/theme";
import { resolveStampStyle, type StampStyleId } from "@/lib/stamp-style-registry";

export { resolveStampStyle, type StampStyleId } from "@/lib/stamp-style-registry";

const ATTR = "data-stamp-style";
const EVENT = "rl-stamp-style-change";

/** Each style's fonts are their own lazy chunk: only restaurants that use the style download them. */
const FONT_LOADERS: Record<StampStyleId, () => Promise<unknown>> = {
  "B-taco": () => import("@/styles/stamp-styles/B-taco.fonts.css"),
};

/**
 * Sets (or clears) `html[data-stamp-style]`; styles/stamp-styles.css reads it. Like the brand
 * tint, a style is dropped while the theme demo is active in this tab, so themes compare cleanly.
 */
export function applyStampStyle(raw?: unknown): void {
  const root = document.documentElement;
  const style = isDemoActiveInTab() ? null : resolveStampStyle(raw);
  if (style) {
    void FONT_LOADERS[style]();
    root.setAttribute(ATTR, style);
  } else {
    root.removeAttribute(ATTR);
  }
  window.dispatchEvent(new Event(EVENT));
}

export function getActiveStampStyle(): StampStyleId | null {
  return resolveStampStyle(document.documentElement.getAttribute(ATTR));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

export function useActiveStampStyle(): StampStyleId | null {
  return useSyncExternalStore(subscribe, getActiveStampStyle, () => null);
}
