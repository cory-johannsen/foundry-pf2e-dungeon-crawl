/**
 * #3267: the Step an ability grants ("the raw nerve can Step", Accelerating Inquest; "Allies ... can use a reaction to Step", Bark Orders).
 * Step (pf2e 8.7.2 actions/basic/step): "You carefully move 5 feet. Requirements: Your Speed is at least 10 feet." It is land movement,
 * never enters difficult terrain and triggers no reaction. The module has no separate Step: it is the module's own stride walked one square
 * with reactions suppressed, which plans a wall-aware route over free squares at the mover's terrain costs (a difficult square costs more than
 * the one square allowed, so it is never entered) and stays on the scene.
 *
 * Pure of combat code (#2388): the stride and the held-condition test arrive in a `core` (`strideByPosture(combat, mover, posture, foe,
 * { mode, maxSquares, suppressReactions })` -> status, `immobilized(actor)`). ally-reaction-grants.mjs and the check family both use it.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

export const STEP_FEET = 5;
export const STEP_MIN_SPEED_FEET = 10;

/** Whether `actor` can Step: a land Speed of at least 10 feet and not held (`core.immobilized`). */
export function canStep(actor, core = {}) {
  if (!actor) return false;
  const land = Number(actor.system?.movement?.speeds?.land?.value ?? 0);
  if (!(land >= STEP_MIN_SPEED_FEET)) return false;
  return !(typeof core.immobilized === "function" && core.immobilized(actor));
}

const cellOf = (token, gridSize) => `${Math.round(token.x / gridSize)},${Math.round(token.y / gridSize)}`;

/**
 * One 5-foot stride of `mover` (`posture` "approach" or "retreat" relative to `foe`): `{ moved, status, error? }`. `moved` is true only when
 * the stride reported a move and the token is on another square. Never throws: a stride that throws is `{ moved: false, status: "error" }`.
 */
export async function stepToward(combat, mover, foe, core, { posture = "approach", feet = STEP_FEET } = {}) {
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const before = cellOf(mover.token, gridSize);
  let status = null;
  try {
    status = await core.strideByPosture(combat, mover, posture, foe, { mode: "land", maxSquares: Math.max(1, Math.floor(feet / gridFeet)), suppressReactions: true });
  } catch (err) {
    console.error(`${MODULE_ID} | #3267: a Step failed:`, err?.message ?? err);
    return { moved: false, status: "error", error: err };
  }
  const walked = status === "moved" || status === "disrupted";
  return { moved: walked && cellOf(mover.token, gridSize) !== before, status };
}

/**
 * The Step of an outcome: toward `toward` (the foe the check named), else the first legal square away from it. `{ moved, status }`; moved
 * false (nothing tried) when `combatant` cannot Step. Never throws.
 */
export async function runStep(combat, combatant, { feet = STEP_FEET, toward }, core) {
  if (!canStep(combatant?.actor, core) || !toward) return { moved: false, status: "cannot-step" };
  const near = await stepToward(combat, combatant, toward, core, { posture: "approach", feet });
  if (near.moved || near.status === "error") return near;
  const away = await stepToward(combat, combatant, toward, core, { posture: "retreat", feet });
  return away.moved ? away : near;
}

/** The card wording of a Step outcome: "Steps", or why not ("no room to Step"). */
export async function runStepOutcome(combat, combatant, toward, step, core) {
  const { moved } = await runStep(combat, combatant, { feet: step?.feet ?? STEP_FEET, toward }, core);
  return moved ? "Steps" : "no room to Step";
}
