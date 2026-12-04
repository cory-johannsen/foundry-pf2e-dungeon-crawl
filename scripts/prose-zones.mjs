/**
 * #984: temporary terrain zones created by prose-table abilities (Belly
 * Grease's uneven ground, Conjure Storm's storm). A zone is a Foundry Region
 * with a circle shape, one module Terrain behavior (#973's
 * "pf2e-dungeon-crawl.terrain", extended by #984) and a
 * `flags.pf2e-dungeon-crawl.zone` record. Lifetime follows #983's summon
 * pattern: expiry on the game clock (read fresh), removal when the source
 * is defeated or its token is deleted, removal at combat end. A zone created
 * with `followsSource` is re-centered by an updateToken handler.
 *
 * Until #973 registers the Terrain behavior type, a zone is created without
 * the behavior (visible on the map, with its terrain parameters in the zone
 * flag, for the GM to adjudicate) rather than failing the whole ability.
 */

import { roundTurnReached } from "./aura-linked-save.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const TERRAIN_BEHAVIOR_TYPE = `${MODULE_ID}.terrain`;
const ZONE_FLAG = "zone";

/** Pixels from a token's center to the edge of an emanation/burst. */
export function zoneRadiusPx({ shape, distanceFeet, gridSize = 100, gridDistance = 5, tokenRadiusPx = 0 }) {
  const reach = (distanceFeet / gridDistance) * gridSize;
  return shape === "emanation" ? tokenRadiusPx + reach : reach;
}

const regionsOf = (scene) => Array.from(scene?.regions?.contents ?? scene?.regions ?? []);
const zoneOf = (region) => region?.getFlag?.(MODULE_ID, ZONE_FLAG) ?? region?.flags?.[MODULE_ID]?.[ZONE_FLAG] ?? null;

/** The Region creation data for a zone (pure). */
export function buildZoneRegionData({
  name, shape, distanceFeet, center, terrain, durationSeconds = null, expiresAtRoundTurn = null, followsSource = false,
  sourceTokenId = null, itemKey, worldTime = 0, gridSize = 100, gridDistance = 5, tokenRadiusPx = 0,
  behaviorRegistered = true,
}) {
  const radius = zoneRadiusPx({ shape, distanceFeet, gridSize, gridDistance, tokenRadiusPx });
  const { excludeSource, ...terrainParams } = terrain ?? {};
  const system = {
    ...terrainParams,
    ...(excludeSource && sourceTokenId ? { excludeSourceTokenId: sourceTokenId } : {}),
  };
  return {
    name,
    color: terrain?.kind === "uneven" ? "#7a6a1e" : "#3a5f8f",
    visibility: 2,
    shapes: [{ type: "circle", x: center.x, y: center.y, radius, hole: false }],
    behaviors: behaviorRegistered ? [{ type: TERRAIN_BEHAVIOR_TYPE, name, system }] : [],
    flags: {
      [MODULE_ID]: {
        [ZONE_FLAG]: {
          itemKey,
          sourceTokenId,
          createdAtWorldTime: worldTime,
          expiresAtWorldTime: durationSeconds == null ? null : worldTime + durationSeconds,
          // #1104: a zone that ends at a combat turn ("until the start of the
          // source's next turn") rather than on the game clock.
          expiresAtRoundTurn,
          followsSource: !!followsSource,
          terrain: system,
        },
      },
    },
  };
}

/**
 * Creates the zone Region. `durationSeconds: null` = toggle-controlled (no
 * expiry). Returns `{ regionId }`; throws when the Region can't be created
 * (the caller reports it and spends nothing).
 */
export async function createZone(scene, params, { worldTime = globalThis.game?.time?.worldTime ?? 0, behaviorRegistered } = {}) {
  const registered = behaviorRegistered ?? !!globalThis.CONFIG?.RegionBehavior?.dataModels?.[TERRAIN_BEHAVIOR_TYPE];
  const data = buildZoneRegionData({ ...params, worldTime, behaviorRegistered: registered });
  const [region] = await scene.createEmbeddedDocuments("Region", [data]);
  if (!region?.id) throw new Error("the Region was not created");
  return { regionId: region.id, behaviorRegistered: registered };
}

export async function removeZone(scene, regionId) {
  try {
    if (!regionId || !scene?.regions?.get?.(regionId)) return false;
    await scene.deleteEmbeddedDocuments("Region", [regionId]);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: removing zone ${regionId} failed:`, err?.message);
    return false;
  }
}

/** The zone Regions on `scene` matching `{ sourceTokenId?, itemKey? }`. */
export function findZones(scene, { sourceTokenId, itemKey } = {}) {
  return regionsOf(scene).filter((region) => {
    const z = zoneOf(region);
    if (!z) return false;
    if (sourceTokenId !== undefined && z.sourceTokenId !== sourceTokenId) return false;
    if (itemKey !== undefined && z.itemKey !== itemKey) return false;
    return true;
  });
}

async function removeRegions(scene, regions) {
  const removed = [];
  for (const region of regions) if (await removeZone(scene, region.id)) removed.push(region);
  return removed;
}

/** Removes every zone of `sourceTokenId` (optionally one `itemKey`). */
export const removeZonesOfSource = (scene, sourceTokenId, itemKey) =>
  removeRegions(scene, findZones(scene, { sourceTokenId, ...(itemKey !== undefined ? { itemKey } : {}) }));

/** Removes zones whose expiry has passed (the game clock, or -- when `now`
 * `{ round, turn }` is given -- a round/turn expiry); a zone with no expiry is left. */
export async function sweepExpiredZones(scene, worldTime = globalThis.game?.time?.worldTime ?? 0, now = null) {
  const due = regionsOf(scene).filter((region) => {
    const zone = zoneOf(region);
    if (typeof zone?.expiresAtWorldTime === "number" && worldTime >= zone.expiresAtWorldTime) return true;
    return !!now && !!zone?.expiresAtRoundTurn && roundTurnReached(now, zone.expiresAtRoundTurn);
  });
  return removeRegions(scene, due);
}

/** Combat-end cleanup: every zone on the scene. */
export const removeAllZones = (scene) => removeRegions(scene, findZones(scene));

/** Re-centers a following zone on its source token when the token moves. */
export async function followSourceToken(tokenDoc, changes) {
  try {
    if (changes?.x === undefined && changes?.y === undefined) return;
    const scene = tokenDoc?.parent;
    const gridSize = scene?.grid?.size ?? 100;
    const center = {
      x: (changes.x ?? tokenDoc.x) + ((tokenDoc.width ?? 1) * gridSize) / 2,
      y: (changes.y ?? tokenDoc.y) + ((tokenDoc.height ?? 1) * gridSize) / 2,
    };
    for (const region of findZones(scene, { sourceTokenId: tokenDoc.id })) {
      if (!zoneOf(region)?.followsSource) continue;
      const shape = region.shapes?.[0] ?? region._source?.shapes?.[0];
      if (!shape) continue;
      const plain = typeof shape.toObject === "function" ? shape.toObject() : { ...shape };
      await region.update({ shapes: [{ ...plain, x: center.x, y: center.y }] });
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: moving a zone with its source failed:`, err?.message);
  }
}

/** A deleted source token takes its zones with it. */
export async function removeZonesOfDeletedToken(tokenDoc) {
  try {
    await removeZonesOfSource(tokenDoc?.parent, tokenDoc?.id);
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: cleaning up zones of a deleted token failed:`, err?.message);
  }
}

/** A defeated source combatant takes its zones with it. */
export async function removeZonesOfDefeatedSource(combatant, changes) {
  try {
    if (changes?.defeated !== true) return;
    const scene = combatant?.combat?.scene ?? combatant?.parent?.scene ?? combatant?.token?.parent;
    if (combatant?.tokenId) await removeZonesOfSource(scene, combatant.tokenId);
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: cleaning up zones of a defeated combatant failed:`, err?.message);
  }
}

/** Registers the hooks above (GM client only). Called once from module.mjs. */
export function registerProseZoneHooks(Hooks, isActiveGM = () => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM) {
  Hooks.on("updateToken", (tokenDoc, changes) => { if (isActiveGM()) followSourceToken(tokenDoc, changes); });
  Hooks.on("deleteToken", (tokenDoc) => { if (isActiveGM()) removeZonesOfDeletedToken(tokenDoc); });
  Hooks.on("updateCombatant", (combatant, changes) => { if (isActiveGM()) removeZonesOfDefeatedSource(combatant, changes ?? {}); });
  Hooks.on("updateCombat", async (combat, changes) => {
    if (!isActiveGM() || (changes.turn === undefined && changes.round === undefined)) return;
    await sweepExpiredZones(combat.scene, undefined, { round: combat.round ?? 0, turn: combat.turn ?? 0 }).catch((err) => console.warn(`${MODULE_ID} | #984: zone sweep failed:`, err?.message));
  });
  Hooks.on("deleteCombat", async (combat) => {
    if (!isActiveGM()) return;
    await removeAllZones(combat.scene).catch((err) => console.warn(`${MODULE_ID} | #984: zone cleanup failed:`, err?.message));
  });
}
