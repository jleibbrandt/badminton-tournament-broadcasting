// Counting down the breaks in a match: a minute at the mid-game interval and
// two minutes between games.
import { useEffect, useState } from "react";
import { breakSeconds, deriveView, type Match } from "../shared/scoring";

export interface BreakClock {
  /** "Interval" within a game, "Break" between games. */
  label: string;
  /** Seconds left, never below zero. */
  seconds: number;
  /** e.g. "0:47". */
  text: string;
}

/** The break now due in a match and how long is left of it, or null when
 *  there is none. `startedAt` is when the score last changed, in server time;
 *  `offset` is how far this device's clock is behind the server's. */
export function useBreakClock(match: Match | null, startedAt: number | null, offset: number): BreakClock | null {
  const view = match ? deriveView(match) : null;
  const total = view ? breakSeconds(view) : null;
  const running = total !== null && startedAt !== null;
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, [running, startedAt]);

  if (!running || !view) return null;
  const elapsed = (Date.now() + offset - startedAt) / 1000;
  const seconds = Math.max(0, Math.ceil(total - elapsed));
  return {
    label: view.phase === "gameOver" ? "Break" : "Interval",
    seconds,
    text: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
  };
}
