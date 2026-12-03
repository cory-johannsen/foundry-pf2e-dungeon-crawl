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

/** The combatant ids of `combatant`'s mount (when it is a rider) or rider
 * (when it is a mount); empty when unmounted. Read from the flags. */
export function mountPartnerIds(combatant) {
  if (!combatant) return [];
  const ids = [];
  const state = combatant.actor?.getFlag?.(MODULE_ID, "mount");
  if (state?.riderCombatantId === combatant.id && state.mountCombatantId) ids.push(state.mountCombatantId);
  const rider = combatant.getFlag?.(MODULE_ID, "mountOf");
  if (rider) ids.push(rider);
  return ids;
}

/** The mount's token document (a combatant's `token`, else looked up by id). */
function mountTokenOf(combat, mountCombatant) {
  return mountCombatant?.token ?? combat?.scene?.tokens?.get?.(mountCombatant?.tokenId) ?? null;
}

async function moveToken(token, x, y) {
  if (typeof token.move === "function") await token.move({ x, y, action: "displace" });
  else await token.update({ x, y }, { teleport: true });
}

/** The rider's speed effect. PF2e's BaseSpeed rule element takes the highest
 * candidate unless `force: true`, in which case the forced value wins -- so
 * `force` makes the rider's Speed exactly the mount's, whether higher or lower
 * than its own (verified in pf2e 8.5 BaseSpeedRuleElement / prepareMovementData).
 * Tagged `agentSelfEffect` so the existing combat-end cleanup also removes it. */
export function mountSpeedEffectSource(stats, steedName = "steed") {
  const rules = [{ key: "BaseSpeed", selector: "land", value: stats.speeds.land, force: true }];
  if (stats.speeds.fly) rules.push({ key: "BaseSpeed", selector: "fly", value: stats.speeds.fly, force: true });
  return {
    type: "effect",
    name: `Mounted on ${steedName}`,
    img: "systems/pf2e/icons/default-icons/effect.svg",
    system: {
      description: { value: `<p>Rides ${steedName}: uses its Speed.</p>` },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      tokenIcon: { show: false },
      rules,
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, mountEffect: true } },
  };
}

/**
 * Mounts `rider` on `mountCombatant`: (1) enlarges the rider's token to the
 * mount's footprint, (2) displaces it onto the mount's top-left square, (3)
 * adds the speed effect, (4) writes the flags (rider actor `mount`, mount
 * combatant `mountOf`). Fully reversible on failure -- nothing partial is
 * left behind. Resolves `{ mounted: true }` or `{ mounted: false, reason }`.
 */
export async function mountRider(combat, rider, mountCombatant, stats) {
  const riderToken = rider?.token;
  const mountToken = mountTokenOf(combat, mountCombatant);
  const actor = rider?.actor;
  if (!riderToken || !mountToken || !actor) return { mounted: false, reason: "missing rider or mount token" };
  if (actor.getFlag?.(MODULE_ID, "mount")) return { mounted: false, reason: "already mounted" };
  const original = { width: riderToken.width ?? 1, height: riderToken.height ?? 1, x: riderToken.x, y: riderToken.y };
  const done = { resized: false, moved: false, effectId: null, actorFlag: false, mountFlag: false };
  try {
    await riderToken.update({ width: mountToken.width ?? 2, height: mountToken.height ?? 2 });
    done.resized = true;
    await moveToken(riderToken, mountToken.x, mountToken.y);
    done.moved = true;
    const [effect] = await actor.createEmbeddedDocuments("Item", [mountSpeedEffectSource(stats, mountCombatant.name ?? "its steed")]);
    done.effectId = effect?.id ?? null;
    await actor.setFlag(MODULE_ID, "mount", {
      riderCombatantId: rider.id,
      mountCombatantId: mountCombatant.id,
      mountTokenId: mountToken.id ?? mountCombatant.tokenId ?? null,
      riderOriginal: { width: original.width, height: original.height },
      speedEffectId: done.effectId,
    });
    done.actorFlag = true;
    await mountCombatant.setFlag(MODULE_ID, "mountOf", rider.id);
    done.mountFlag = true;
    return { mounted: true };
  } catch (err) {
    console.warn(`${MODULE_ID} | #1069: mounting failed, rolling back:`, err?.message);
    await rollbackMount(riderToken, actor, mountCombatant, original, done);
    return { mounted: false, reason: err?.message ?? "mounting failed" };
  }
}

/** Undoes whatever `mountRider` had done; each step is independent and never throws. */
async function rollbackMount(riderToken, actor, mountCombatant, original, done) {
  const attempt = async (fn, what) => {
    try { await fn(); } catch (err) { console.warn(`${MODULE_ID} | #1069: mount rollback (${what}) failed:`, err?.message); }
  };
  if (done.mountFlag) await attempt(() => mountCombatant.unsetFlag(MODULE_ID, "mountOf"), "mountOf flag");
  if (done.actorFlag) await attempt(() => actor.unsetFlag(MODULE_ID, "mount"), "mount flag");
  if (done.effectId) await attempt(() => actor.deleteEmbeddedDocuments("Item", [done.effectId]), "speed effect");
  if (done.moved) await attempt(() => moveToken(riderToken, original.x, original.y), "position");
  if (done.resized) await attempt(() => riderToken.update({ width: original.width, height: original.height }), "size");
}

/** Rider token ids whose follower sync is running (the mount's own move fires
 * updateToken again; this keeps that from recursing). */
const syncing = new Set();

/**
 * The `updateToken` hook body: when a mounted rider's token moved, the mount's
 * token is displaced onto the rider's square. Runs on the active GM's client
 * only; ignores unmounted tokens, non-position changes and a mount that is
 * already there.
 */
export async function syncMountToRider(riderToken, changes) {
  try {
    if (!riderToken || (changes?.x === undefined && changes?.y === undefined)) return;
    if (globalThis.game?.users?.activeGM && !game.users.activeGM.isSelf) return;
    const state = riderToken.actor?.getFlag?.(MODULE_ID, "mount");
    if (!state?.mountTokenId || syncing.has(riderToken.id)) return;
    const mountToken = riderToken.parent?.tokens?.get?.(state.mountTokenId);
    if (!mountToken) return;
    const x = changes.x ?? riderToken.x;
    const y = changes.y ?? riderToken.y;
    if (mountToken.x === x && mountToken.y === y) return;
    syncing.add(riderToken.id);
    try {
      await moveToken(mountToken, x, y);
    } finally {
      syncing.delete(riderToken.id);
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1069: moving the mount with its rider failed:`, err?.message);
  }
}

/** Registers the mount hooks (one call from module.mjs, so later mount hooks
 * need no further module.mjs edits). */
export function registerMountHooks(hooks) {
  hooks.on("updateToken", (tokenDoc, changes) => syncMountToRider(tokenDoc, changes ?? {}));
}
