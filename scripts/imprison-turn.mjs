// #1855: the pure rules of an Imprison Foe prisoner's end-of-turn Will save.
// "At the end of each of its turns, it can attempt a new Will save to reduce
// the remaining duration it is imprisoned by 1 round or end it entirely on a
// critical success." Failure and critical failure change nothing.

export const ROUND_SECONDS = 6;

/**
 * What a turn's save outcome does to the imprisonment.
 * Returns `{ action: "none" | "shorten" | "end", remainingSeconds }`.
 */
export function imprisonTurnOutcome(outcome, remainingSeconds) {
  if (outcome === "criticalSuccess") return { action: "end", remainingSeconds: 0 };
  if (outcome === "success") {
    if (!Number.isFinite(remainingSeconds)) return { action: "none", remainingSeconds };
    const left = remainingSeconds - ROUND_SECONDS;
    return left <= 0 ? { action: "end", remainingSeconds: 0 } : { action: "shorten", remainingSeconds: left };
  }
  return { action: "none", remainingSeconds };
}

const UNIT_SECONDS = { rounds: ROUND_SECONDS, minutes: 60, hours: 3600, days: 86400 };

/** An effect duration (`{ value, unit }`) in seconds, or null when it has no readable length. */
export function durationSecondsOf(duration) {
  const unit = UNIT_SECONDS[duration?.unit];
  const value = duration?.value;
  return unit && Number.isFinite(value) && value > 0 ? value * unit : null;
}

/** The same duration `seconds` shorter, expressed in rounds (never below one),
 * keeping its other fields; null when the duration is unreadable. */
export function shortenedDuration(duration, seconds) {
  const total = durationSecondsOf(duration);
  if (total === null) return null;
  return { ...duration, value: Math.max(1, Math.round((total - seconds) / ROUND_SECONDS)), unit: "rounds" };
}
