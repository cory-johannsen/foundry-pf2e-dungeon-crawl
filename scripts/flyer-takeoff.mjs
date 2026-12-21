/**
 * #2917: a take-off Fly for AI flyers, so Powerful Dive (#2397) is reachable.
 *
 * PF2e Fly (1 action, move trait): "You move through the air up to your fly Speed. Moving upward ... uses the rules for
 * moving through difficult terrain." Nothing requires horizontal movement, so rising to the module's one fly height
 * (FLY_ELEVATION_FT) in the creature's own square is a legal Fly; the climb costs twice its height in Speed, so the fly
 * Speed must be at least 2 x FLY_ELEVATION_FT. The AI takes off only to dive: every condition below must hold or nothing is
 * offered (fail closed).
 *
 * Reactive Strike's trigger is "uses a ... move action ... or leaves a square during a move action", and Fly has the move
 * trait, so a take-off inside an enemy's reach WOULD draw a Reactive Strike. The module models no such in-place trigger
 * and the AI never walks into one: a take-off is not offered while any enemy could react to a move there (read through the
 * module's own move-reaction collector). Named limit: no generic Fly candidate (the landing, hovering and falling rule is flyer-fall.mjs, #3256).
 */
import { FLY_ELEVATION_FT, actorActionItems, actorHasAnyConditionOf, IMMOBILIZING_CONDITION_SLUGS, actionItemSlug } from "./combat-primitives.mjs";
import { moverSpeedsOf } from "./combat-leaves.mjs";
import { isAbilityRecharged, setMoverElevation } from "./combat-leaves-2.mjs";
import { collectStrikeReactionOptions } from "./combat-leaves-3.mjs";
import { npcMoveDescriptorFor, planNpcMove } from "./combat-leaves-4.mjs";
import { currentGrabTargets } from "./dungeon-strike-riders.mjs";
import { diveEntryFor } from "./npc-powerful-dive.mjs";

/** The climb to the fly height is difficult terrain: twice its height in Speed. */
export const TAKEOFF_SPEED_FT = FLY_ELEVATION_FT * 2;

const elevationOf = (token) => Number(token?.elevation) || 0;

/** Whether the take-off is offered: grounded, a fly Speed that covers the climb, a reviewed dive entry, the take-off action
 * plus the dive's actions left, a legal dive from the air, and nothing holding the creature or reacting to its move. */
export function takeoffOffered({ grounded, hasFlySpeed, hasDiveEntry, actionsRemaining, diveActions = 2, diveLegalFromAir, unhindered } = {}) {
  return grounded === true && hasFlySpeed === true && hasDiveEntry === true && diveLegalFromAir === true && unhindered === true && Number(actionsRemaining) >= Math.max(2, 1 + diveActions); // #3256: never fewer than 2, so a take-off cannot force a fall the same turn
}

/** The one candidate: a one-action Fly straight up (type `stride`, posture `takeoff`, no target). */
export function takeoffCandidate() {
  return { id: "fly:takeoff", type: "stride", posture: "takeoff", targetId: null, cost: 1, summary: `Take off (fly to ${FLY_ELEVATION_FT} ft) to dive` };
}

/** Whether `combatant` is held or an enemy could react to a move action in its square (Reactive Strike and the other
 * move-triggered Strike reactions); an unreadable answer counts as hindered. */
function hindered(combat, combatant) {
  try {
    if (actorHasAnyConditionOf(combatant.actor, IMMOBILIZING_CONDITION_SLUGS)) return true;
    if (currentGrabTargets(combat, combatant).length) return true; // moving ends a grab it holds
    const t = combatant.token;
    const here = { x: t.x, y: t.y, width: t.width ?? 1, height: t.height ?? 1 };
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
    const options = collectStrikeReactionOptions(combat, combatant, { trigger: "move", path: [here, here], onlyDisrupting: false, allowPlayers: true }, gridSize, gridDistanceFt);
    return options.length > 0;
  } catch {
    return true;
  }
}

/** The first reviewed Powerful Dive the creature can use now (frequency left, recharged), as its move descriptor, or null. */
function usableDiveDescriptor(combat, combatant) {
  const actor = combatant?.actor;
  for (const item of actorActionItems(actor)) {
    if (!diveEntryFor(item)) continue;
    const d = npcMoveDescriptorFor(combat, combatant, item, actor);
    const uses = d?.frequency?.value;
    if (!d?.plan?.dive || (d.frequency && !(typeof uses === "number" && uses > 0)) || !isAbilityRecharged(combat, combatant.id, actionItemSlug(item))) continue;
    return d;
  }
  return null;
}

/**
 * #3256: whether an airborne flyer should Hover (rather than Land): it holds a usable reviewed Powerful Dive, the dive
 * is legal from its current height against some target, and the dive's actions are left after the one Hover. Reads only;
 * an unreadable answer is false (land).
 */
export function hoverPreferred(combat, combatant, { actionsRemaining, targets = [] } = {}) {
  try {
    const descriptor = usableDiveDescriptor(combat, combatant);
    if (!descriptor || !(Number(actionsRemaining) >= 1 + descriptor.cost)) return false;
    const start = Math.max(elevationOf(combatant.token), FLY_ELEVATION_FT);
    return targets.some((target) => planNpcMove(combat, combatant, descriptor, "approach", target, { startElevation: start }).ok === true);
  } catch {
    return false;
  }
}

/**
 * The take-off candidate for `combatant`, or null. `actionsRemaining` and `targets` (the enemy combatants) come from the
 * caller; the dive table must be loaded. Reads only: asks the dive planner (`planNpcMove`, `startElevation` the fly height)
 * whether a legal dive to any target exists from the air.
 */
export function takeoffFor(combat, combatant, { actionsRemaining, targets = [] } = {}) {
  try {
    const actor = combatant?.actor;
    if (actor?.type !== "npc" || !combatant.token) return null;
    const grounded = elevationOf(combatant.token) === 0;
    const hasFlySpeed = (moverSpeedsOf(actor).fly ?? 0) >= TAKEOFF_SPEED_FT;
    const descriptor = usableDiveDescriptor(combat, combatant);
    const hasDiveEntry = descriptor !== null;
    if (!grounded || !hasFlySpeed || !hasDiveEntry) return null;
    if (!(Number(actionsRemaining) >= 1 + descriptor.cost)) return null;
    const diveLegalFromAir = targets.some((target) => planNpcMove(combat, combatant, descriptor, "approach", target, { startElevation: FLY_ELEVATION_FT }).ok === true);
    const offered = takeoffOffered({ grounded, hasFlySpeed, hasDiveEntry, actionsRemaining, diveActions: descriptor.cost, diveLegalFromAir, unhindered: diveLegalFromAir ? !hindered(combat, combatant) : false });
    return offered ? takeoffCandidate() : null;
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #2917: take-off check failed:", err?.message ?? err);
    return null;
  }
}

/**
 * Executes the take-off: re-reads the elevation fresh (an airborne creature does nothing and spends nothing), raises it
 * through `setMoverElevation(combatant, "fly")` and reports whether it really changed. `{ performed, text, skipped? }`;
 * the caller charges the action only when `performed`.
 */
export async function takeOff(combatant, deps = {}) {
  const raise = deps.setMoverElevation ?? setMoverElevation;
  const before = elevationOf(combatant?.token);
  if (before > 0) return { performed: false, skipped: "already airborne", text: "already airborne" };
  await raise(combatant, "fly");
  const after = elevationOf(combatant?.token);
  if (after === before) return { performed: false, skipped: "could not take off", text: "could not take off" };
  return { performed: true, text: `takes off (${after} ft)` };
}
