/**
 * #2809: the OPTIONAL Strike at the end of a movement ability ("At the end of their movement, the kongamato can make a beak
 * Strike", Wailing Dive, pf2e 8.7.2). A reviewed move carries `plan.strike = { limbs, timing: "end", optional: true }`.
 *
 * - A REQUIRED end Strike (the Sudden Charge wording) is a Strike plan: `planNpcMove` fails it with `out-of-reach` when nothing
 *   is in reach. `requiredEndStrike(plan)` is that Strike, or null for none or an optional one.
 * - An OPTIONAL one plans as the plain move (its move-through saves, #2380, and walk scoring are untouched) and adds
 *   `optionalStrike: { action }` when a ready Strike reaches the target from the last step, else `strikeSkipped: <reason>`.
 * - `takeOptionalEndStrike` makes that Strike after the move and its effects, through the executor the other move Strikes use
 *   (real MAP, damage, riders and card), or records the skip.
 *
 * Pure but for the injected executor; no Foundry or combat-module imports.
 */

/** The plan's REQUIRED end/any Strike, or null (no Strike, or an optional one that never gates the move). */
export const requiredEndStrike = (plan) => (plan?.strike && plan.strike.optional !== true ? plan.strike : null);

/** True for a plan whose only Strike is an optional one at the end of the movement. */
export const isOptionalEndStrike = (plan) => plan?.strike?.optional === true && plan.strike.timing === "end";

/**
 * The optional Strike's planning half: `{ optionalStrike: { action } }` when `strikeAt(from)` finds a ready Strike that
 * reaches the target, `{ strikeSkipped: "no ready Strike" }` with none ready, `{ strikeSkipped: "no target in reach" }`
 * when none reaches. `actions`: the ready Strikes named by the plan; `from`: the cell the walk ends on.
 */
export function optionalEndStrikePlan({ actions, strikeAt, from }) {
  if (!actions?.length) return { strikeSkipped: "no ready Strike" };
  const action = strikeAt(from);
  return action ? { optionalStrike: { action } } : { strikeSkipped: "no target in reach" };
}

/**
 * The execution half, after the plain move and every effect of it. `deps`: `{ strike, tokenCell }` where `strike` is
 * executeNpcMoveStrike. A planned skip copies its reason onto `result.strikeSkipped`; a disrupted or defeated mover takes no
 * Strike. Otherwise the Strike runs once as a `kind: "strike"` plan with no steps (the walk is done) from where the mover
 * stands, keeping the move's `moveStatus` and the riders already on the card. Mutates `result`.
 */
export async function takeOptionalEndStrike({ strike, tokenCell }, { combat, combatant, candidate, planned, plan, result, target, walk, gridSize, gridDistanceFt, suppressReactions }) {
  if (!planned.optionalStrike) {
    if (planned.strikeSkipped) result.strikeSkipped = planned.strikeSkipped;
    return result;
  }
  if (combatant.isDefeated) {
    result.strikeSkipped = "mover defeated";
    return result;
  }
  if (walk?.disrupted) {
    result.strikeSkipped = "move disrupted";
    return result;
  }
  const here = tokenCell(combatant.token, gridSize);
  const moveStatus = result.moveStatus;
  const earlier = result.riders;
  const out = await strike(combat, combatant, candidate, { ...planned, kind: "strike", steps: [], start: here, action: planned.optionalStrike.action, retreatSquares: 0 }, plan, result, target, { gridSize, gridDistanceFt, suppressReactions });
  if (out && out !== result) Object.assign(result, out); // a failure path returns a copy of the result
  result.moveStatus = moveStatus;
  if (earlier && result.riders !== earlier) result.riders = [...earlier, ...(result.riders ?? [])];
  return result;
}
