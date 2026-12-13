// #2159: `reposition` for a plain Stride-and-Strike that carries a damage bonus ("Strides and makes a claw Strike
// with a +4 circumstance bonus to damage", Massive Rush). Against an opponent already in reach a Stride-then-Strike
// costs two actions to do what one Strike does, so only an entry whose Strike earns a bonus is worth it, and only
// the AI model chooses it (npcMove candidates come from the model's picks; the fallback never selects one).
// Pure decisions only: the walk and the reach test are injected by combat-leaves-4.mjs's planNpcMove (planRepositionWalk
// and npcMoveStrikeFrom), so this module imports nothing from the combat core.

/** True for a plan that is a plain Stride-and-Strike (not a chain or multi-Strike plan) with a damage bonus. */
export function isBonusStridePlan(plan) {
  return !!(plan?.strike && plan.strikeDamageBonus);
}

/** The postures planNpcMove is asked about for a Stride-and-Strike entry: `approach`, `hitAndRun` when the Strike is
 * "at any point", and `reposition` for a bonus entry. */
export function bonusStridePostures(plan) {
  const postures = plan?.strike?.timing === "any" ? ["approach", "hitAndRun"] : ["approach"];
  if (isBonusStridePlan(plan)) postures.push("reposition");
  return postures;
}

/**
 * The `reposition` plan: the target must already be in reach of the start cell (`atStart`, the Strike action there or
 * null), a real first Stride of at least one square (`walk()`: planRepositionWalk's result) must end on a free cell, and
 * `strikeAt(endCell)` must still find a Strike that reaches. Same result shape executeNpcMoveStrike already runs
 * (`kind: "strike"`, `retreatSquares: 0`), flagged `reposition`.
 */
export function planBonusStrideReposition({ budget, start, atStart, walk, strikeAt }) {
  if (!atStart) return { ok: false, reason: "not-in-reach" };
  const route = walk();
  if (route.status !== "ok") return { ok: false, reason: route.status };
  const steps = route.waypoint?.steps ?? [];
  if (!steps.length) return { ok: false, reason: "no-route" };
  const action = strikeAt(steps.at(-1));
  if (!action) return { ok: false, reason: "out-of-reach" };
  return { ok: true, kind: "strike", budget, start, steps, action, retreatSquares: 0, reposition: true };
}
