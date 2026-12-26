// #3710: an AI Stride that did not happen costs no action, is remembered for the turn so the same (posture, target) Stride is not offered again,
// and is not a finished action for an action-triggered hazard. A leaf: it imports nothing (never dungeon-combat.mjs, #2388).
//
// Live shape: strideByPosture returns BARE status strings, not objects. "moved" and "disrupted" are charged (a disrupted Stride was begun);
// the nine below mean the Stride did not happen. tests/stride-refusal.test.mjs pins this set to hazard-action-trigger.mjs's STRIDE_RESULT_STRINGS
// minus those two, so a new Stride status cannot go uncounted.
export const STRIDE_REFUSALS = Object.freeze([
  "no-speed", "already-there", "no-route", "blocked", "no-closer", "carry-blocked", "no-clear-square", "blocked-by-forbidden-zone", "blocked-by-terrain",
]);

/** Refusals recorded in one turn before every walking Stride is dropped (a safety cap; the candidate set is finite anyway). */
export const MAX_REFUSED_STRIDES = 8;

// The Fly candidates (take off, hover, land, land the mount) are `type: "stride"` too but refuse through their own `{ performed }` path, never record here.
const FLY_POSTURES = new Set(["takeoff", "hover", "land", "landMount"]);

/** True only for a bare string that is one of the nine refusals. */
export function isStrideRefusal(result) {
  return typeof result === "string" && STRIDE_REFUSALS.includes(result);
}

/** The turn state with the candidate's (posture, targetId) added to `refusedStrides` once. Pure. */
export function recordRefusedStride(turnState, candidate) {
  const pair = { posture: candidate?.posture ?? null, targetId: candidate?.targetId ?? null };
  const prior = Array.isArray(turnState?.refusedStrides) ? turnState.refusedStrides : [];
  if (prior.some((p) => p.posture === pair.posture && p.targetId === pair.targetId)) return { ...turnState, refusedStrides: prior };
  return { ...turnState, refusedStrides: [...prior, pair] };
}

/** The candidates without the walking Strides this turn already refused; at the cap, without any walking Stride. Returns the same array when nothing is recorded. */
export function withoutRefusedStrides(candidates, turnState) {
  const refused = Array.isArray(turnState?.refusedStrides) ? turnState.refusedStrides : [];
  if (!refused.length || !Array.isArray(candidates)) return candidates;
  const walking = (c) => c?.type === "stride" && !FLY_POSTURES.has(c.posture);
  if (refused.length >= MAX_REFUSED_STRIDES) return candidates.filter((c) => !walking(c));
  return candidates.filter((c) => !(walking(c) && refused.some((p) => p.posture === c.posture && p.targetId === (c.targetId ?? null))));
}
