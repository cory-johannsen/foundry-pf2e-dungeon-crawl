/**
 * #1069: mount rules for a spell-derived steed (the graveknight's Phantom
 * Mount). A mounted rider is modelled as ONE creature that has become Large
 * with the mount's Speed -- every existing pathfinder, footprint and Speed
 * read then does the right thing -- while the mount token simply follows the
 * rider's token (see syncMountToRider). The mount takes no turn of its own.
 *
 * State (all under the module's flag namespace):
 *  - rider actor `mount` = { riderCombatantId, mountCombatantId, mountTokenId,
 *    riderOriginal: {width, height}, speedEffectId, ... };
 *  - mount combatant `mountOf` = the rider's combatant id;
 *  - rider actor `mountLockoutUntil` = world time before which the ability
 *    can't be used again (set when the steed is destroyed).
 */

import { freeSpot } from "./placement.mjs";
import { isLiveMinion } from "./npc-summon.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

/** Conditions that stop a summoner from being offered Phantom Mount. */
export const MOUNT_BLOCKING_CONDITIONS = Object.freeze([
  "prone", "unconscious", "dying", "grabbed", "restrained", "paralyzed", "immobilized",
]);

const finite = (n) => typeof n === "number" && Number.isFinite(n);

/**
 * Whether the summoner is still inside its one-hour lockout. The lockout is
 * game-clock based (`mountLockoutUntil` = worldTime at destruction + 3600). An
 * unreadable clock can't prove the lockout is over, so it is treated as
 * unlocked ONCE per combat: the caller records `clockWaived` on the combat
 * after using it.
 */
export function mountLockoutActive(actor, now, { clockWaived = false } = {}) {
  const until = actor?.getFlag?.(MODULE_ID, "mountLockoutUntil");
  if (!finite(until)) return false;
  if (!finite(now)) return clockWaived;
  return until > now;
}

/** The rider's live mount combatant, or null (no flag, or a stale one whose
 * combatant is gone / defeated / at 0 HP). */
export function activeMountOf(combat, riderCombatant) {
  const state = riderCombatant?.actor?.getFlag?.(MODULE_ID, "mount");
  if (!state?.mountCombatantId) return null;
  const mount = Array.from(combat?.combatants ?? []).find((c) => c.id === state.mountCombatantId);
  return mount && isLiveMinion(mount) ? mount : null;
}

/**
 * The first free 2x2 area adjacent to `summoner` ({gx,gy,gw,gh}): the same
 * outward ring search spawnCreatures uses (so the gate and the spawn agree),
 * additionally requiring that the four squares are inside `bounds`, aren't
 * split by a wall, and that the area touches the summoner without a wall
 * between. `isBlocked(a, b)` is the module's wall predicate on {gx,gy}.
 */
export function findMountSpot({ occupied = [], summoner, isBlocked = () => false, bounds = null }) {
  const accept = mountSpotAccept({ summoner, isBlocked, bounds });
  return freeSpot({ occupied, gx: summoner.gx, gy: summoner.gy, gw: 2, gh: 2, maxRing: 2, accept });
}

/** The predicate findMountSpot applies (also handed to spawnCreatures). */
export function mountSpotAccept({ summoner, isBlocked = () => false, bounds = null }) {
  const cellsOf = (f) => {
    const out = [];
    for (let gx = f.gx; gx < f.gx + f.gw; gx += 1) for (let gy = f.gy; gy < f.gy + f.gh; gy += 1) out.push({ gx, gy });
    return out;
  };
  const summonerCells = cellsOf(summoner);
  return (spot) => {
    const cells = cellsOf(spot);
    if (bounds && cells.some((c) => c.gx < bounds.gx0 || c.gy < bounds.gy0 || c.gx > bounds.gx1 || c.gy > bounds.gy1)) return false;
    const at = (gx, gy) => ({ gx: spot.gx + gx, gy: spot.gy + gy });
    const internal = [[at(0, 0), at(1, 0)], [at(0, 1), at(1, 1)], [at(0, 0), at(0, 1)], [at(1, 0), at(1, 1)]];
    if (internal.some(([a, b]) => isBlocked(a, b) || isBlocked(b, a))) return false;
    return summonerCells.some((s) =>
      cells.some((c) => Math.max(Math.abs(c.gx - s.gx), Math.abs(c.gy - s.gy)) === 1 && !isBlocked(s, c) && !isBlocked(c, s)));
  };
}

/**
 * Mounts `rider` on `mountCombatant` (enlarge, co-locate, speed effect, flags).
 * Implemented in the next change of #1069; until then it reports failure so a
 * summon rolls back cleanly.
 */
export async function mountRider(_combat, _rider, _mountCombatant, _stats) {
  return { mounted: false, reason: "mounting is not implemented yet" };
}
