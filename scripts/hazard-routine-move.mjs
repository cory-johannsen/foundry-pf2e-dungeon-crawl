import { directionForRoll, planHazardMove, planHazardMoveToward, nearestDirection } from "./hazard-move.mjs";
import { validateSaveStep, runSaveStep } from "./hazard-routine-save.mjs";
import { placeToken } from "./scripted-move.mjs"; // #3820
import { fanOutByTokenIds } from "./troop-area-fanout.mjs"; // #4432
import { segmentViews } from "./troop-segments.mjs"; // #4432

// #3447 capability D: a hazard routine's `move` step, `{ action: "move", feet, direction: "randomCardinal" | "towardNearest", saveOnPath? }`.
// The sibling of hazard-routine-save.mjs: validation, the runner and the two Foundry defaults live here, so hazard-turn.mjs only dispatches.
// The path planning is the pure hazard-move.mjs. Never imports dungeon-combat.mjs (#2388): the roll, the token write and the save core arrive
// in `deps` (hazard-turn-runtime.mjs wires rollDirectionRoll and teleportToken, and the save core of #3251).
const MODULE_ID = "pf2e-dungeon-crawl";
export const MOVE_DIRECTIONS = Object.freeze(["randomCardinal", "towardNearest", "towardDesignated"]); // towardDesignated (#3581) only inside a perPart
const FEET_PER_SQUARE = 5;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The problems with a move step (empty when valid). `saveOnPath` is a save step without `targets`: the creatures the path crosses are its targets. */
export function validateMoveStep(step, { inPerPart = false } = {}) {
  if (!isObj(step)) return ["step must be an object"];
  const p = [];
  if (!(Number.isInteger(step.feet) && step.feet > 0 && step.feet % FEET_PER_SQUARE === 0)) p.push(`feet must be a positive multiple of ${FEET_PER_SQUARE}`);
  if (!MOVE_DIRECTIONS.includes(step.direction)) p.push(`direction must be ${MOVE_DIRECTIONS.join(" | ")}`);
  else if (step.direction === "towardDesignated" && !inPerPart) p.push("towardDesignated is only valid inside a perPart step");
  if (step.saveOnPath !== undefined) {
    if (!isObj(step.saveOnPath)) p.push("saveOnPath must be an object");
    else if (step.saveOnPath.targets !== undefined) p.push("saveOnPath takes no targets (the creatures the path crosses are its targets)");
    else p.push(...validateSaveStep({ ...step.saveOnPath, targets: "path" }).map((m) => `saveOnPath: ${m}`));
  }
  return p;
}

/** Whether `row` has a move step the deps cannot run yet (no token writer, no direction roller for a random step, no save core for a path save): the row then stays a GM card. */
export function moveStepsUnwired(row, deps = {}) {
  return row.steps.some((s) => s.action === "move"
    && (typeof deps.moveToken !== "function"
      || (s.direction === "randomCardinal" && typeof deps.rollDirection !== "function")
      || (s.saveOnPath !== undefined && typeof deps.saveCore?.rollSave !== "function")));
}

/** Hazards the move must not enter: the other hazard tokens of the scene and the hazard combatants of the combat. */
function otherHazards(combat, combatant) {
  const mine = combatant.token?.id;
  const out = [];
  for (const t of listOf(combat?.scene?.tokens)) if (t?.actor?.type === "hazard" && t.id !== mine) out.push({ id: t.id, token: t });
  for (const c of listOf(combat?.combatants)) if (c.id !== combatant.id && c.actor?.type === "hazard" && c.token && c.token.id !== mine) out.push({ id: c.id, token: c.token });
  return out;
}

/**
 * Runs one move step: picks the direction (a 1d4 roll mapped onto north/east/south/west, or toward the nearest creature), plans the path, moves
 * the token, posts one card line, then runs `saveOnPath` against the creatures the path crossed. A move of 0 squares (blocked at once) still
 * counts. `deps = { creatures, rollDirection, moveToken, post, saveCore }`: `creatures` the live creature combatants (hazard-turn's
 * `allCreatures`). Resolves to 1 for a step that ran, 0 when it could not (no direction, a failed roll or a failed move); never throws.
 */
export async function runMoveStep(combat, combatant, step, deps = {}) {
  const name = combatant.name ?? combatant.actor?.name ?? "Hazard";
  try {
    const token = combatant.token;
    const grid = combat?.scene?.grid?.size ?? 100;
    let creatures = deps.creatures ?? [];
    let direction;
    let said;
    let toward = null; // #3581: the designated creature, walked to square by square rather than in one cardinal line
    if (step.direction === "randomCardinal") {
      const roll = await deps.rollDirection();
      direction = directionForRoll(roll);
      said = `rolls 1d4 for its direction: ${roll}, ${direction}`;
    } else if (step.direction === "towardDesignated") { // #3581: the part's ONE designated creature (still a blocker for the path)
      const target = deps.designated;
      direction = target ? nearestDirection(token, [target], grid) : null;
      said = direction ? "heads toward its designated creature" : null;
      toward = direction ? target : null;
      if (target && !listOf(creatures).some((c) => (c.id ?? c.token?.id) === (target.id ?? target.token?.id))) creatures = [...listOf(creatures), target];
    } else {
      direction = nearestDirection(token, creatures, grid);
      said = direction ? `heads toward the nearest creature: ${direction}` : null;
    }
    if (!direction) {
      await deps.post?.(`<p>The <strong>${esc(name)}</strong> has no creature to head for and does not move.</p>`);
      return 0;
    }
    const opts = { feet: step.feet, creatures, hazards: otherHazards(combat, combatant), throughCreatures: step.saveOnPath !== undefined };
    const plan = toward ? planHazardMoveToward(combat?.scene, token, toward, opts) : planHazardMove(combat?.scene, token, { direction, ...opts });
    if (plan.squares.length) await deps.moveToken(token, plan.final);
    const feet = plan.squares.length * FEET_PER_SQUARE;
    await deps.post?.(`<p>The <strong>${esc(name)}</strong> ${said} and moves ${feet} ft${feet < step.feet && !toward ? ` (${step.feet} ft planned; a wall or another body stopped it)` : ""}.</p>`);
    if (step.saveOnPath && plan.crossed.length) {
      // #4432: a troop crossed on a segment token saves once per crossed segment (its own view), not once for the combatant
      const targets = fanOutByTokenIds(plan.crossed.map((id) => creatures.find((c) => c.id === id)).filter(Boolean), plan.crossedSegments, segmentViews);
      await runSaveStep(combat, combatant, step.saveOnPath, { ...(deps.saveCore ?? {}), post: deps.post, targets });
    }
    return 1;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3447: ${name}'s move step failed:`, err?.message ?? err);
    return 0;
  }
}

/** The default direction roller: a 1d4 posted to chat (`[[/gmr 1d4 #Direction]]` in the pack text), resolved to its total. */
export async function rollDirectionRoll() {
  const roll = new globalThis.Roll("1d4");
  await roll.evaluate();
  try {
    await roll.toMessage({ flavor: "Direction (1d4)" });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3447: posting the direction roll failed:`, err?.message ?? err);
  }
  return roll.total;
}

/** The default token writer: placeToken (a displace move marked pf2edcScripted, #3820), never a wall-constrained update (#141, #87). */
export async function teleportToken(token, { x, y }) {
  await placeToken(token, { x, y });
}
