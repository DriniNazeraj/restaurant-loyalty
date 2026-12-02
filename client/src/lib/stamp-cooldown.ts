import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import type { StampCustomerState } from "@/lib/api-types";

/**
 * Stamp cooldown (DESIGN.md §11.4, docs/api.md "Cooldown"): after a stamp the same customer is
 * blocked for 60 s. No override, no "add another?" prompt, no confirmRepeat. This file is the
 * only place that knows how the server reports the block.
 *
 * Deadline sources, best first:
 *  1. `nextStampAvailableAt` (ISO) on lookup / add / undo / create / give-reward responses
 *  2. `details.retryAfterSeconds` on a 409 RECENT_STAMP (relative, so immune to clock skew)
 *  3. `lastStamp.cooldownSecondsRemaining` (relative)
 */
export const COOLDOWN_SECONDS = 60;
const MAX_MS = COOLDOWN_SECONDS * 1000;

/** Absolute client-clock deadline (ms) for the next allowed stamp, or null when none applies. */
export function cooldownDeadline(state: StampCustomerState, now = Date.now()): number | null {
  const next = state.nextStampAvailableAt ? Date.parse(state.nextStampAvailableAt) : NaN;
  // Clamp to the 60 s rule so a wrong phone clock can never show a huge countdown.
  if (Number.isFinite(next)) return next > now ? Math.min(next, now + MAX_MS) : null;
  const left = state.lastStamp?.cooldownSecondsRemaining ?? 0;
  return left > 0 ? now + Math.min(left * 1000, MAX_MS) : null;
}

/** Deadline from a 409 RECENT_STAMP, or null if the error is not a cooldown block. */
export function cooldownFromError(error: unknown, now = Date.now()): number | null {
  if (!(error instanceof ApiError) || error.code !== "RECENT_STAMP") return null;
  const secs = (error.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
  return now + (typeof secs === "number" ? Math.min(Math.max(1, secs) * 1000, MAX_MS) : MAX_MS);
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Live countdown. `active` flips to false (re-enabling the button) when the deadline passes. */
export function useStampCooldown(deadline: number | null): { active: boolean; seconds: number } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (t >= deadline) window.clearInterval(id);
    };
    const id = window.setInterval(tick, 250);
    const first = window.setTimeout(tick, 0); // refresh a stale `now` right away
    return () => {
      window.clearInterval(id);
      window.clearTimeout(first);
    };
  }, [deadline]);
  if (deadline === null || now >= deadline) return { active: false, seconds: 0 };
  return { active: true, seconds: (deadline - now) / 1000 };
}
