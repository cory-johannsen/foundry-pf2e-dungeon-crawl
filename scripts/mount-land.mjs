/**
 * #3643: the owner's AI lands a rank-5 Marvelous Mount. pf2e 8.7.2: the 5th-rank mount "has a fly Speed of 60 feet, but it must end its turn on a
 * surface or fall" (#3614, mount-fall.mjs drops it at the owner's turn end), and the Fly action says "If you Fly to the ground, you don't take falling
 * damage". Landing is one Fly action ending on the ground: 1 action, no damage. So an AI owner whose flagged mount is airborne is offered a one-action
 * `landMount` stride (the AI chooses it like any candidate; the module never forces it; the turn-end fall stays the fallback).
 *
 * Offered to an NPC owner with an AI turn only (a player or a GM-driven owner moves the token themselves). Unlike an NPC flyer's own Land
 * (flyer-fall.mjs `executeHoverOrLand`), a mount that already flew this turn may land: it is another Fly action, so the Fly record is not read.
 * Execution re-reads everything; a stale offer costs nothing. One action lands one mount (the first airborne flagged live minion); a rider token
 * (the owner's own) that is above the ground is landed with it.
 *
 * Leaf: imports npc-summon.mjs, flyer-fall.mjs and mount-fall.mjs; never dungeon-combat.mjs (#2388).
 */
import { liveMinionsOf } from "./npc-summon.mjs";
import { elevationOf, landToken, markFlew } from "./flyer-fall.mjs";
import { FLY_ENDS_ON_SURFACE_FLAG } from "./mount-fall.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const LAND_MOUNT_POSTURE = "landMount";

/** The first live minion of `owner` that must end its turn on a surface and is airborne now, or null. */
export function airborneMountOf(combat, owner) {
  try {
    if (!combat || !owner?.id) return null;
    return liveMinionsOf(combat, owner.id).find((m) => m.actor?.getFlag?.(MODULE_ID, FLY_ENDS_ON_SURFACE_FLAG) === true && elevationOf(m.token) > 0) ?? null;
  } catch {
    return null;
  }
}

/** Whether `owner` is an NPC (an AI-run creature): a character's player moves the token by hand. */
const isNpcOwner = (owner) => owner?.actor?.type === "npc";

/** The `landMount` candidate for `owner`, or null. Never throws. */
export function landMountFor(combat, owner, { actionsRemaining } = {}) {
  try {
    if (!(Number(actionsRemaining) >= 1) || !isNpcOwner(owner)) return null;
    const mount = airborneMountOf(combat, owner);
    if (!mount) return null;
    return { id: "fly:land-mount", type: "stride", posture: LAND_MOUNT_POSTURE, targetId: null, cost: 1, summary: `Land the mount (${mount.name}: no fall damage; otherwise it falls at your turn end)` };
  } catch (err) {
    console.error(`${MODULE_ID} | #3643: the land-mount check failed:`, err?.message ?? err);
    return null;
  }
}

/** Lands the mount now. `{ performed, text }`; `performed: false` (the caller charges nothing) when it is no longer airborne, flagged or live. Never throws. */
export async function executeLandMount(combat, owner, _candidate) {
  const noop = (skipped) => ({ performed: false, skipped, text: skipped });
  try {
    if (!isNpcOwner(owner)) return noop("owner is not an NPC");
    const mount = airborneMountOf(combat, owner);
    if (!mount) return noop("no airborne mount");
    if (!(await landToken(mount))) return noop("could not land");
    if (elevationOf(owner.token) > 0) await landToken(owner); // the rider comes down with the mount
    await markFlew(mount.actor, combat);
    return { performed: true, text: `${mount.name} lands (Fly to the ground, no fall damage)` };
  } catch (err) {
    console.error(`${MODULE_ID} | #3643: landing the mount failed:`, err?.message ?? err);
    return noop("error");
  }
}
