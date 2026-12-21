/**
 * #1078: the movable aura source -- Direct Halo ("The dragon tosses their
 * halo to a square within 90 feet. While the halo is deployed in this way,
 * the dragon loses their inspiring presence aura, and the aura instead
 * emanates from the halo with the same emanation radius. The dragon can
 * Sustain to recall the halo from any distance. The halo is made of pure
 * light -- it doesn't occupy space and can't be targeted or destroyed").
 *
 * State, on the bearer's actor: `flags.pf2e-dungeon-crawl.auraSource =
 * { type: "point", x, y (top-left pixel of the square), markerId,
 * deployedAtWorldTime }` and `auraDisplaced = true`. The marker is an
 * AmbientLight at the square (pure light: no token, no space, nothing to
 * target); it belongs to the scene, so it goes with the scene. The bearer's
 * own aura item is not edited: the system's own `direct-halo` roll option
 * (the ability's native toggle, switched by the prose toggle mechanism)
 * already disables the item's aura rule element while the halo is out, and
 * `dungeon-combat.mjs`'s `auraCenterOf` returns this point so every aura
 * consumer the module owns (Halo Pulse and the other area heals) follows it.
 *
 * Pure over actor/scene-like objects; no import of dungeon-combat (it imports
 * this file).
 *
 * #1593: the halo may also carry a zone (a circular Region from
 * prose-zones.mjs) whose creature effect gives the +1 status bonus of
 * Inspiring Presence to creatures within the aura's radius of the halo. Its
 * `regionId` is kept in the `auraSource` record as `zoneRegionId`, and every
 * teardown path funnels through `recallAura`, which removes it.
 */
import { createZone, removeZone } from "./prose-zones.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
const AURA_FLAG = "auraSource";
const DISPLACED_FLAG = "auraDisplaced";
const MARKER_FLAG = "haloMarker";

/** The marker light: a soft, pale, slowly pulsing glow. */
export const HALO_LIGHT = Object.freeze({
  dim: 10,
  bright: 5,
  color: "#fff1b8",
  alpha: 0.35,
  animation: Object.freeze({ type: "pulse", speed: 2, intensity: 2 }),
});

const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);

function rawSource(actor) {
  const v = actor?.getFlag?.(MODULE_ID, AURA_FLAG);
  return v && typeof v === "object" ? v : null;
}

async function clearFlags(actor) {
  await clearFlag(actor, MODULE_ID, AURA_FLAG);
  await clearFlag(actor, MODULE_ID, DISPLACED_FLAG, false);
}

/**
 * The actor's deployed aura source `{ x, y, markerId }`, or null. A record
 * whose marker is gone (deleted by hand, scene change) reads as not deployed
 * and is cleaned (fire-and-forget; reads stay synchronous).
 */
export function deployedAuraSource(actor, scene) {
  const record = rawSource(actor);
  if (!record) {
    if (actor?.getFlag?.(MODULE_ID, DISPLACED_FLAG)) {
      try {
        Promise.resolve(clearFlag(actor, MODULE_ID, DISPLACED_FLAG, false)).catch(() => {});
      } catch {
        // Cleaning is best-effort; the read is already "not deployed".
      }
    }
    return null;
  }
  if (record.markerId && scene?.lights?.get?.(record.markerId)) return { x: record.x, y: record.y, markerId: record.markerId };
  try {
    Promise.resolve(clearFlags(actor)).catch(() => {});
  } catch {
    // Cleaning is best-effort; the read is already "not deployed".
  }
  return null;
}

/** The point an aura is centered on while deployed, as a 1x1 token-like
 * `{x, y, width, height}` (so `pf2eDistanceFeet` takes it as is), or null. */
export function auraCenterPoint(actor, scene) {
  const source = deployedAuraSource(actor, scene);
  return source ? { x: source.x, y: source.y, width: 1, height: 1 } : null;
}

/**
 * Tosses the halo to `point` (top-left pixel of a square): creates the marker
 * light and writes the flags. A halo already out is recalled first. Throws
 * when the marker cannot be created (nothing is left half-written).
 *
 * #1593: `zone` (`{ radiusFeet, effect: { uuid, who }, sourceTokenId, name }`)
 * also creates the halo's effect zone (the aura is an emanation from the
 * halo's square) and returns `zoneRegionId` (null when it could not be
 * created: the halo is still out, it just carries no bonus).
 */
export async function deployAura(actor, scene, point, { marker = {}, worldTime = globalThis.game?.time?.worldTime ?? 0, zone = null } = {}) {
  await recallAura(actor, scene);
  const gridSize = scene.grid?.size ?? 100;
  const [light] = await scene.createEmbeddedDocuments("AmbientLight", [
    {
      x: point.x + gridSize / 2,
      y: point.y + gridSize / 2,
      config: { ...HALO_LIGHT, animation: { ...HALO_LIGHT.animation }, ...marker },
      flags: { [MODULE_ID]: { [MARKER_FLAG]: { ownerActorId: actor.id ?? null } } },
    },
  ]);
  if (!light?.id) throw new Error("the halo's light was not created");
  let zoneRegionId = null;
  if (zone) {
    try {
      ({ regionId: zoneRegionId } = await createZone(scene, {
        name: zone.name,
        shape: "emanation",
        distanceFeet: zone.radiusFeet,
        center: { x: point.x + gridSize / 2, y: point.y + gridSize / 2 },
        tokenRadiusPx: gridSize / 2,
        gridSize,
        gridDistance: scene.grid?.distance ?? 5,
        effect: zone.effect,
        durationSeconds: null,
        followsSource: false,
        sourceTokenId: zone.sourceTokenId ?? null,
        itemKey: "direct-halo",
      }, { worldTime }));
    } catch (err) {
      console.warn(`${MODULE_ID} | #1593: creating the halo's zone failed:`, err?.message);
    }
  }
  try {
    await actor.setFlag(MODULE_ID, AURA_FLAG, { type: "point", x: point.x, y: point.y, markerId: light.id, deployedAtWorldTime: worldTime, ...(zone ? { zoneRegionId } : {}) });
    await actor.setFlag(MODULE_ID, DISPLACED_FLAG, true);
  } catch (err) {
    await scene.deleteEmbeddedDocuments("AmbientLight", [light.id]).catch(() => {});
    if (zoneRegionId) await removeZone(scene, zoneRegionId);
    await clearFlags(actor).catch(() => {});
    throw err;
  }
  return { x: point.x, y: point.y, markerId: light.id, ...(zone ? { zoneRegionId } : {}) };
}

/** Recalls the halo: marker deleted, flags cleared. Idempotent; true when there was something to clear. */
export async function recallAura(actor, scene) {
  const record = rawSource(actor);
  const displaced = !!actor?.getFlag?.(MODULE_ID, DISPLACED_FLAG);
  if (!record && !displaced) return false;
  if (record?.zoneRegionId) await removeZone(scene, record.zoneRegionId); // #1593 (never throws)
  if (record?.markerId && scene?.lights?.get?.(record.markerId)) {
    try {
      await scene.deleteEmbeddedDocuments("AmbientLight", [record.markerId]);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1078: deleting the halo marker failed:`, err?.message);
    }
  }
  await clearFlags(actor);
  return true;
}

/**
 * The best squares to toss the halo to. Pure over a board:
 * `{ gridSize, gridDistanceFt, origin: {x, y, width, height}, lineOfEffect(fromCell, toCell),
 *    distanceFeet(a, b), allies: [{x, y, width, height, id}], enemies: [...] }`.
 * A square qualifies when it is within `rangeFeet` of the bearer with line of
 * effect (walls block; creatures do not) and the aura centered there covers
 * more allies than enemies AND beats the aura where the bearer stands (a halo
 * that helps no more than the bearer's own aura is not worth the action).
 * Returns up to `limit` squares with distinct audiences, best first
 * (score = allies - enemies, then nearer, then reading order).
 */
export function candidateHaloSquares(board, { rangeFeet, auraRadiusFeet, limit = 3 }) {
  const { gridSize, gridDistanceFt, origin, lineOfEffect, distanceFeet } = board;
  const originCell = { gx: Math.round(origin.x / gridSize), gy: Math.round(origin.y / gridSize) };
  const reach = Math.ceil(rangeFeet / gridDistanceFt);
  const audience = (center) => {
    const allies = board.allies.filter((c) => distanceFeet(center, c) <= auraRadiusFeet);
    const enemies = board.enemies.filter((c) => distanceFeet(center, c) <= auraRadiusFeet);
    return { allies, enemies, score: allies.length - enemies.length };
  };
  const baseline = audience(origin).score;
  const found = [];
  for (let gy = originCell.gy - reach; gy <= originCell.gy + reach; gy += 1) {
    for (let gx = originCell.gx - reach; gx <= originCell.gx + reach; gx += 1) {
      if (gx < 0 || gy < 0) continue;
      const square = { x: gx * gridSize, y: gy * gridSize, width: 1, height: 1 };
      const distance = distanceFeet(origin, square);
      if (distance > rangeFeet) continue;
      const { allies, enemies, score } = audience(square);
      if (!allies.length || score <= baseline || score <= 0) continue;
      if (!lineOfEffect(originCell, { gx, gy })) continue;
      found.push({ gx, gy, x: square.x, y: square.y, allies: allies.length, enemies: enemies.length, score, distanceFeet: distance, key: [...allies, ...enemies].map((c) => c.id).sort().join("|") });
    }
  }
  found.sort((a, b) => b.score - a.score || a.distanceFeet - b.distanceFeet || a.gy - b.gy || a.gx - b.gx);
  const picked = [];
  const seen = new Set();
  for (const sq of found) {
    if (seen.has(sq.key)) continue;
    seen.add(sq.key);
    const { key, ...rest } = sq;
    picked.push(rest);
    if (picked.length >= limit) break;
  }
  return picked;
}

/**
 * Whether `point` (top-left pixel of a square) is a legal halo square for
 * `board` (same board as candidateHaloSquares): within range, line of effect.
 */
export function haloSquareLegal(board, point, { rangeFeet }) {
  const { gridSize, origin, lineOfEffect, distanceFeet } = board;
  const square = { x: point.x, y: point.y, width: 1, height: 1 };
  if (distanceFeet(origin, square) > rangeFeet) return false;
  return lineOfEffect({ gx: Math.round(origin.x / gridSize), gy: Math.round(origin.y / gridSize) }, { gx: Math.round(point.x / gridSize), gy: Math.round(point.y / gridSize) });
}

function sceneOfCombatant(combatant) {
  return combatant?.parent?.scene ?? combatant?.combat?.scene ?? combatant?.token?.parent ?? null;
}

/** Recalls every halo in `combat` (combat end, scene teardown). Never throws. */
export async function recallAllAuras(combat) {
  for (const combatant of listOf(combat?.combatants)) {
    try {
      await recallAura(combatant.actor, combat.scene ?? sceneOfCombatant(combatant));
    } catch (err) {
      console.warn(`${MODULE_ID} | #1078: recalling ${combatant?.actor?.name}'s halo failed:`, err?.message);
    }
  }
}

/** A defeated bearer's halo goes with it. */
export async function recallAuraOfDefeated(combatant, changes) {
  try {
    if (changes?.defeated !== true) return;
    await recallAura(combatant.actor, sceneOfCombatant(combatant));
  } catch (err) {
    console.warn(`${MODULE_ID} | #1078: recalling a defeated bearer's halo failed:`, err?.message);
  }
}

/** A deleted bearer token's halo goes with it. */
export async function recallAuraOfDeletedToken(tokenDoc) {
  try {
    const actor = tokenDoc?.actor;
    if (actor) await recallAura(actor, tokenDoc.parent);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1078: recalling a deleted token's halo failed:`, err?.message);
  }
}

/** Turn start: a dangling `auraDisplaced` (marker deleted by hand) is cleared. */
export async function sweepDanglingAuras(combat) {
  for (const combatant of listOf(combat?.combatants)) {
    try {
      const actor = combatant.actor;
      if (!actor?.getFlag?.(MODULE_ID, AURA_FLAG) && !actor?.getFlag?.(MODULE_ID, DISPLACED_FLAG)) continue;
      const scene = combat.scene ?? sceneOfCombatant(combatant);
      if (!deployedAuraSource(actor, scene)) await clearFlags(actor);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1078: sweeping a dangling halo failed:`, err?.message);
    }
  }
}

/** Registers the cleanup hooks (GM client only). Called once from module.mjs. */
export function registerAuraSourceHooks(Hooks, isActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM) {
  Hooks.on("updateCombatant", (combatant, changes) => { if (isActiveGM()) recallAuraOfDefeated(combatant, changes ?? {}); });
  Hooks.on("deleteToken", (tokenDoc) => { if (isActiveGM()) recallAuraOfDeletedToken(tokenDoc); });
  Hooks.on("updateCombat", async (combat, changes) => {
    if (!isActiveGM() || (changes.turn === undefined && changes.round === undefined)) return;
    await sweepDanglingAuras(combat);
  });
  Hooks.on("deleteCombat", async (combat) => {
    if (!isActiveGM()) return;
    await recallAllAuras(combat);
  });
}
