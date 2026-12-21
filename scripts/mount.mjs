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

import { freeSpot, footprint, overlaps } from "./placement.mjs";
import { findPath, blockedEdgesFromWalls, wallBlocksMovement } from "./pathfinding.mjs";
import { isLiveMinion } from "./npc-summon.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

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
export function findMountSpot({ occupied = [], summoner, isBlocked = () => false, bounds = null, isForbidden = null }) {
  const accept = mountSpotAccept({ summoner, isBlocked, bounds, isForbidden });
  return freeSpot({ occupied, gx: summoner.gx, gy: summoner.gy, gw: 2, gh: 2, maxRing: 2, accept });
}

/** The predicate findMountSpot applies (also handed to spawnCreatures). */
export function mountSpotAccept({ summoner, isBlocked = () => false, bounds = null, isForbidden = null }) {
  const cellsOf = (f) => {
    const out = [];
    for (let gx = f.gx; gx < f.gx + f.gw; gx += 1) for (let gy = f.gy; gy < f.gy + f.gh; gy += 1) out.push({ gx, gy });
    return out;
  };
  const summonerCells = cellsOf(summoner);
  return (spot) => {
    const cells = cellsOf(spot);
    if (isForbidden?.(spot, { gw: spot.gw, gh: spot.gh })) return false; // #1843: the 2x2 never touches a forbidden zone
    if (bounds && cells.some((c) => c.gx < bounds.gx0 || c.gy < bounds.gy0 || c.gx > bounds.gx1 || c.gy > bounds.gy1)) return false;
    const at = (gx, gy) => ({ gx: spot.gx + gx, gy: spot.gy + gy });
    const internal = [[at(0, 0), at(1, 0)], [at(0, 1), at(1, 1)], [at(0, 0), at(0, 1)], [at(1, 0), at(1, 1)]];
    if (internal.some(([a, b]) => isBlocked(a, b) || isBlocked(b, a))) return false;
    // Touches the summoner by a legal single step (findPath's own wall and
    // corner-cutting rules), not just by grid adjacency.
    return summonerCells.some((s) =>
      cells.some((c) => {
        if (Math.max(Math.abs(c.gx - s.gx), Math.abs(c.gy - s.gy)) !== 1) return false;
        const path = findPath(s, c, isBlocked, bounds, 50);
        return !!path && path.length === 2;
      }));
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
      // A flying steed: a rider thrown from it falls Prone (see dismount).
      flying: !!stats.speeds?.fly,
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
  if (done.actorFlag) await attempt(() => clearFlag(actor, MODULE_ID, "mount"), "mount flag");
  if (done.effectId) await attempt(() => actor.deleteEmbeddedDocuments("Item", [done.effectId]), "speed effect");
  if (done.moved) await attempt(() => moveToken(riderToken, original.x, original.y), "position");
  if (done.resized) await attempt(() => riderToken.update({ width: original.width, height: original.height }), "size");
}

// --- dismount, destruction, lockout ---------------------------------------

/** Reasons after which a dismounted rider does NOT fall Prone even from a
 * flying steed: the rider is already down/out, or the combat is simply over
 * (cleanup, not play). Every other reason (the steed destroyed or removed,
 * its token deleted, dismissal) leaves a flying steed's rider falling. */
const NO_FALL_REASONS = new Set(["combat-end", "rider-incapacitated", "rider-defeated"]);

const dismounting = new Set();

const escHtml = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

async function chat(content, { whisper = false } = {}) {
  try {
    const gmIds = whisper ? ChatMessage.getWhisperRecipients("GM").map((u) => u.id) : null;
    await ChatMessage.create({ content, ...(gmIds ? { whisper: gmIds } : {}) });
  } catch (err) {
    console.warn(`${MODULE_ID} | #1069: posting a mount message failed:`, err?.message);
  }
}

/**
 * The square (in grid units) a dismounted rider lands on: its own current
 * (the mount's) top-left square when its restored footprint fits there, else
 * the nearest free square within 4 rings that is reachable without crossing a
 * wall. Tokens in `ignoreTokenIds` (the rider itself; a steed that is going
 * away) do not count as occupying. Null when nothing fits.
 */
export function findDismountLanding({ combat, riderToken, original, ignoreTokenIds = [] }) {
  const grid = combat.scene?.grid?.size ?? 100;
  const ignore = new Set([riderToken.id, ...ignoreTokenIds]);
  const occupied = Array.from(combat.scene?.tokens ?? [])
    .filter((t) => !ignore.has(t.id))
    .map((t) => footprint(t, grid));
  const here = footprint(riderToken, grid);
  const gw = original.width;
  const gh = original.height;
  const first = { gx: here.gx, gy: here.gy, gw, gh };
  if (!occupied.some((o) => overlaps(first, o))) return first;
  const walls = (combat.scene?.walls?.contents ?? [])
    .filter(wallBlocksMovement)
    .map((w) => ({ x1: w.c[0], y1: w.c[1], x2: w.c[2], y2: w.c[3] }));
  const isBlocked = blockedEdgesFromWalls(walls, grid);
  const width = combat.scene?.width;
  const height = combat.scene?.height;
  const bounds = width && height ? { gx0: 0, gy0: 0, gx1: Math.ceil(width / grid) - 1, gy1: Math.ceil(height / grid) - 1 } : null;
  const accept = (spot) => {
    if (bounds && (spot.gx < bounds.gx0 || spot.gy < bounds.gy0 || spot.gx + gw - 1 > bounds.gx1 || spot.gy + gh - 1 > bounds.gy1)) return false;
    return !!findPath({ gx: here.gx, gy: here.gy }, { gx: spot.gx, gy: spot.gy }, isBlocked, bounds, 4000, { gw, gh });
  };
  return freeSpot({ occupied, gx: here.gx, gy: here.gy, gw, gh, maxRing: 4, accept });
}

/**
 * Ends `rider`'s ride: removes the speed effect, restores the token size,
 * places the rider (default: the mount's square if free, else the nearest free
 * reachable square), clears both flags, announces. Idempotent -- no mount
 * state means `{ dismounted: false }`. Each step is independent and never
 * throws, so one failing write can't strand the rest. A rider thrown from a
 * flying steed falls Prone (unless the reason is in NO_FALL_REASONS); falling
 * damage is left to the table and noted in a GM whisper. `ignoreIds` are token
 * ids that don't block the landing (a steed that is about to be removed).
 * Never calls anything in dungeon-combat.mjs.
 */
export async function dismount(combat, rider, { reason = "dismounted", ignoreIds = [], landing = findDismountLanding } = {}) {
  const actor = rider?.actor;
  const state = actor?.getFlag?.(MODULE_ID, "mount");
  if (!state || dismounting.has(rider.id)) return { dismounted: false };
  dismounting.add(rider.id);
  const attempt = async (fn, what) => {
    try { return await fn(); } catch (err) { console.warn(`${MODULE_ID} | #1069: dismount (${what}) failed:`, err?.message); return undefined; }
  };
  try {
    const riderToken = rider.token;
    const original = { width: state.riderOriginal?.width ?? 1, height: state.riderOriginal?.height ?? 1 };
    const steed = Array.from(combat?.combatants ?? []).find((c) => c.id === state.mountCombatantId);
    // Flags first: the follower hook and a re-entrant trigger now see an unmounted rider.
    await attempt(() => clearFlag(actor, MODULE_ID, "mount"), "mount flag");
    if (steed?.unsetFlag) await attempt(() => steed.unsetFlag(MODULE_ID, "mountOf"), "mountOf flag");
    if (state.speedEffectId) await attempt(() => actor.deleteEmbeddedDocuments("Item", [state.speedEffectId]), "speed effect");
    if (riderToken) {
      await attempt(() => riderToken.update({ width: original.width, height: original.height }), "size");
      const spot = await attempt(async () => landing({ combat, riderToken, original, ignoreTokenIds: ignoreIds }), "landing");
      if (spot) await attempt(() => moveToken(riderToken, spot.gx * (combat.scene?.grid?.size ?? 100), spot.gy * (combat.scene?.grid?.size ?? 100)), "position");
    }
    const name = escHtml(rider.name ?? actor.name ?? "The rider");
    const falls = !!state.flying && !NO_FALL_REASONS.has(reason);
    if (falls) await attempt(() => actor.increaseCondition?.("prone"), "prone");
    const why = {
      destroyed: "its steed is destroyed",
      "token-deleted": "its steed vanishes",
      "combat-end": "the fight ends",
      "rider-incapacitated": "it is knocked down",
      "rider-defeated": "it falls",
    }[reason] ?? "it dismounts";
    await chat(`<p><strong>${name}</strong> is no longer mounted: ${why}.</p>`);
    if (falls) {
      await chat(`<p><strong>${name}</strong> fell from a flying steed (now Prone). Falling damage, if the steed was above the ground, is left to the table.</p>`, { whisper: true });
    }
    return { dismounted: true };
  } finally {
    dismounting.delete(rider.id);
  }
}

/** The rider combatant of `mountCombatant` (by its `mountOf` flag, else by the
 * riders' own `mount` flags). */
export function riderOfMount(combat, mountCombatant) {
  const all = Array.from(combat?.combatants ?? []);
  const id = mountCombatant?.getFlag?.(MODULE_ID, "mountOf");
  return (
    (id && all.find((c) => c.id === id)) ||
    all.find((c) => c.actor?.getFlag?.(MODULE_ID, "mount")?.mountCombatantId === mountCombatant?.id) ||
    null
  );
}

/**
 * The steed was destroyed (0 HP / defeated): dismount the rider, record the
 * one-hour lockout (`mountLockoutUntil = world time + the summon record's
 * lockoutSeconds`, 3600 by default) on the rider's actor, then remove the
 * steed through `remove(combat, [mountCombatant])` -- the existing summon
 * cleanup, which dungeon-combat.mjs passes in. Idempotent: with no mount state
 * left it neither writes the lockout again nor removes twice. An unreadable
 * game clock writes no lockout (the gate then treats it as unlocked once per
 * combat). Never throws.
 */
export async function onMountDestroyed(combat, mountCombatant, { remove } = {}) {
  try {
    const rider = riderOfMount(combat, mountCombatant);
    if (!rider) return { dismounted: false };
    const steedTokenId = mountCombatant.tokenId ?? mountCombatant.token?.id;
    const result = await dismount(combat, rider, { reason: "destroyed", ignoreIds: steedTokenId ? [steedTokenId] : [] });
    if (!result.dismounted) return result;
    const record = mountCombatant.token?.getFlag?.(MODULE_ID, "summon") ?? mountCombatant.token?.flags?.[MODULE_ID]?.summon ?? null;
    const seconds = Number.isFinite(record?.lockoutSeconds) ? record.lockoutSeconds : 3600;
    const now = globalThis.game?.time?.worldTime;
    if (finite(now)) await rider.actor.setFlag(MODULE_ID, "mountLockoutUntil", now + seconds);
    else console.warn(`${MODULE_ID} | #1069: game clock unreadable; no Phantom Mount lockout recorded`);
    await remove?.(combat, [mountCombatant]);
    return result;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1069: handling a destroyed steed failed:`, err?.message);
    return { dismounted: false };
  }
}

const combatsOnScene = (sceneId) =>
  Array.from(globalThis.game?.combats?.contents ?? globalThis.game?.combats ?? []).filter((c) => c.scene?.id === sceneId);

const isActiveGm = () => !globalThis.game?.users?.activeGM || game.users.activeGM.isSelf;

/** deleteToken: a steed's token was deleted out from under its rider. */
export async function onMountTokenDeleted(tokenDoc) {
  try {
    if (!isActiveGm()) return;
    for (const combat of combatsOnScene(tokenDoc?.parent?.id)) {
      for (const rider of Array.from(combat.combatants ?? [])) {
        if (rider.actor?.getFlag?.(MODULE_ID, "mount")?.mountTokenId === tokenDoc.id) {
          await dismount(combat, rider, { reason: "token-deleted", ignoreIds: [tokenDoc.id] });
        }
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1069: dismount on token delete failed:`, err?.message);
  }
}

const DISMOUNTING_CONDITIONS = new Set(["prone", "unconscious", "dying"]);

/** createItem: a rider became prone / unconscious / dying -- it dismounts. */
export async function onRiderConditionCreated(item) {
  try {
    if (item?.type !== "condition" || !DISMOUNTING_CONDITIONS.has(item.slug)) return;
    const actor = item.parent;
    if (!actor?.getFlag?.(MODULE_ID, "mount") || !isActiveGm()) return;
    for (const combat of Array.from(globalThis.game?.combats?.contents ?? globalThis.game?.combats ?? [])) {
      for (const rider of Array.from(combat.combatants ?? [])) {
        if (rider.actor === actor || (rider.actor?.id && rider.actor.id === actor.id)) {
          await dismount(combat, rider, { reason: "rider-incapacitated" });
        }
      }
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #1069: dismount on condition failed:`, err?.message);
  }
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
  hooks.on("deleteToken", (tokenDoc) => onMountTokenDeleted(tokenDoc));
  hooks.on("createItem", (item) => onRiderConditionCreated(item));
}
