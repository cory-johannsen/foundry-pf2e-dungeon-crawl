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
import { TRIGGER_BEHAVIOR_TYPE } from "./trigger-rune.mjs";
import { ZONE_EFFECT_BEHAVIOR_TYPE } from "./zone-effect-region-behavior.mjs"; // #1762
import { benefitsFromBlood } from "./blood-drinkers.mjs"; // #1965
import { combatantTokenIds } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";
export const TERRAIN_BEHAVIOR_TYPE = `${MODULE_ID}.terrain`;
export { TRIGGER_BEHAVIOR_TYPE, ZONE_EFFECT_BEHAVIOR_TYPE };
const ZONE_FLAG = "zone";

/** Pixels from a token's center to the edge of an emanation/burst. */
export function zoneRadiusPx({ shape, distanceFeet, gridSize = 100, gridDistance = 5, tokenRadiusPx = 0 }) {
  const reach = (distanceFeet / gridDistance) * gridSize;
  return shape === "emanation" ? tokenRadiusPx + reach : reach;
}

/** #1702: the point is inside the polygon (`[{x,y}]`), the boundary included; fewer than three points contains nothing. */
export function pointInPolygon(point, points) {
  if (!Array.isArray(points) || points.length < 3 || !point) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i];
    const b = points[j];
    const cross = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x);
    const within = Math.min(a.x, b.x) - 1e-9 <= point.x && point.x <= Math.max(a.x, b.x) + 1e-9 && Math.min(a.y, b.y) - 1e-9 <= point.y && point.y <= Math.max(a.y, b.y) + 1e-9;
    if (Math.abs(cross) < 1e-9 && within) return true; // on an edge or vertex
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const CONE_ARC_STEPS = 12;

/**
 * #1702: a 90-degree cone as a polygon (pixels): the origin, then points along the outer arc, which lies
 * `lengthFeet` beyond the token's edge (`tokenRadiusPx`). `facingRad` is in screen coordinates (0 = east, y down).
 */
export function conePolygonPx({ origin, facingRad, lengthFeet, gridSize = 100, gridDistance = 5, tokenRadiusPx = 0 }) {
  const radius = tokenRadiusPx + (lengthFeet / gridDistance) * gridSize;
  const half = Math.PI / 4;
  const points = [{ x: origin.x, y: origin.y }];
  for (let i = 0; i <= CONE_ARC_STEPS; i += 1) {
    const angle = facingRad - half + (i * 2 * half) / CONE_ARC_STEPS;
    points.push({ x: origin.x + radius * Math.cos(angle), y: origin.y + radius * Math.sin(angle) });
  }
  return points;
}

/**
 * #1702: of the eight compass directions (index k = k * 45 degrees), the facing whose cone covers the most
 * opponent points; ties go to the facing nearest the direction of the closest opponent, then the lowest index.
 * No opponents: 0 (east).
 */
export function bestConeFacing(origin, opponentPoints, lengthFeet, { gridSize = 100, gridDistance = 5, tokenRadiusPx = 0 } = {}) {
  const points = opponentPoints ?? [];
  if (!points.length) return 0;
  const facings = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4);
  const counts = facings.map((facingRad) => {
    const poly = conePolygonPx({ origin, facingRad, lengthFeet, gridSize, gridDistance, tokenRadiusPx });
    return points.filter((p) => pointInPolygon(p, poly)).length;
  });
  const best = Math.max(...counts);
  const tied = facings.map((_, k) => k).filter((k) => counts[k] === best);
  if (tied.length === 1) return facings[tied[0]];
  const closest = points.reduce((a, b) => (Math.hypot(b.x - origin.x, b.y - origin.y) < Math.hypot(a.x - origin.x, a.y - origin.y) ? b : a));
  const toward = Math.atan2(closest.y - origin.y, closest.x - origin.x);
  const gap = (k) => Math.abs(Math.atan2(Math.sin(facings[k] - toward), Math.cos(facings[k] - toward)));
  return facings[tied.reduce((a, b) => (gap(b) < gap(a) - 1e-9 ? b : a))];
}

const regionsOf = (scene) => Array.from(scene?.regions?.contents ?? scene?.regions ?? []);
const zoneOf = (region) => region?.getFlag?.(MODULE_ID, ZONE_FLAG) ?? region?.flags?.[MODULE_ID]?.[ZONE_FLAG] ?? null;

/** The Region creation data for a zone (pure). */
export function buildZoneRegionData({
  name, shape, distanceFeet, center, terrain, obscure = null, durationSeconds = null, expiresAtRoundTurn = null, followsSource = false,
  sourceTokenId = null, itemKey, worldTime = 0, gridSize = 100, gridDistance = 5, tokenRadiusPx = 0,
  behaviorRegistered = true,
  // #1611: a trigger zone (Entangling Rune) carries the trigger behavior and a
  // rune state instead of terrain, and may outlive its source.
  behavior = "terrain", rune = null, persistsWithoutSource = false,
  // #1762: a creature effect synced to the zone's occupants (`{ uuid, who }`), carried by a
  // second behavior beside the terrain one.
  effect = null, zoneEffectRegistered = true,
  // #1702: a cone zone's facing (radians, 0 = east, y down); used when `shape` is "cone".
  facingRad = 0,
  // #1965: Sanguine Rain. `concealsWithin`: creatures in the zone are Concealed from one another (read by
  // obscuring-zones.mjs `concealingZonesAt`); `bleedLock`: a creature in it cannot end persistent bleed damage
  // with a flat check (read by bleed-lock.mjs). Flag-only zones carry no terrain.
  concealsWithin = false, bleedLock = false,
  // #2311: a square block (pixels `{ x, y, width, height }`) instead of a circle, for a crash area.
  rect = null,
}) {
  const trigger = behavior === "trigger";
  // #1774: an obscuring cloud (Ink Cloud) is a behavior-less Region; its zone
  // flag carries `obscuring`, read by obscuring-zones.mjs for visibility.
  const obscuring = !trigger && !!obscure;
  const hasEffect = !trigger && !obscuring && !!effect;
  const radius = zoneRadiusPx({ shape, distanceFeet, gridSize, gridDistance, tokenRadiusPx });
  const { excludeSource, enemyOnly, ...terrainParams } = terrain ?? {};
  const system = {
    ...terrainParams,
    ...(excludeSource && sourceTokenId ? { excludeSourceTokenId: sourceTokenId } : {}),
    ...(enemyOnly && sourceTokenId ? { enemyOnlyOfTokenId: sourceTokenId } : {}), // #1702
  };
  const regionShape = rect
    ? { type: "rectangle", x: rect.x, y: rect.y, width: rect.width, height: rect.height, rotation: 0, hole: false }
    : shape === "cone"
    ? { type: "polygon", points: conePolygonPx({ origin: center, facingRad, lengthFeet: distanceFeet, gridSize, gridDistance, tokenRadiusPx }).flatMap((p) => [p.x, p.y]), hole: false }
    : { type: "circle", x: center.x, y: center.y, radius, hole: false };
  return {
    name,
    color: trigger ? "#8f3a6a" : obscuring ? "#4a5568" : terrain?.kind === "uneven" ? "#7a6a1e" : "#3a5f8f",
    visibility: 2,
    shapes: [regionShape],
    behaviors: [
      ...(obscuring || !behaviorRegistered ? [] : trigger ? [{ type: TRIGGER_BEHAVIOR_TYPE, name, system: {} }] : hasEffect && !terrain ? [] : [{ type: TERRAIN_BEHAVIOR_TYPE, name, system }]),
      ...(hasEffect && zoneEffectRegistered ? [{ type: ZONE_EFFECT_BEHAVIOR_TYPE, name, system: {} }] : []),
    ],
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
          ...(trigger ? { rune, persistsWithoutSource: !!persistsWithoutSource } : obscuring ? { obscuring: { blocksSight: !!obscure.blocksSight } } : { terrain: system }),
          // #2285: an inline effect source (`source`, an item data object) stands in for a compendium `uuid` when no pack effect exists.
          ...(hasEffect ? { effect: effect.source ? { source: effect.source, who: effect.who ?? "any" } : { uuid: effect.uuid, who: effect.who ?? "any" } } : {}),
          ...(!trigger && concealsWithin ? { concealsWithin: true } : {}),
          ...(!trigger && bleedLock ? { bleedLock: true } : {}),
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
export async function createZone(scene, params, { worldTime = globalThis.game?.time?.worldTime ?? 0, behaviorRegistered, zoneEffectRegistered, zoneEffectDeps = effectDeps } = {}) {
  const trigger = params?.behavior === "trigger";
  // #1774: an obscuring cloud has no behavior, so registration is irrelevant.
  if (params?.obscure && !trigger) {
    const data = buildZoneRegionData({ ...params, worldTime });
    const [region] = await scene.createEmbeddedDocuments("Region", [data]);
    if (!region?.id) throw new Error("the Region was not created");
    return { regionId: region.id, behaviorRegistered: true };
  }
  const hasEffect = !trigger && !!params?.effect;
  if (hasEffect && !ZONE_EFFECT_WHO.includes(params.effect.who ?? "any")) throw new Error(`the zone effect "who" ${params.effect.who} is not recognized`);
  if (hasEffect && !params.effect.uuid && !params.effect.source) throw new Error("the zone effect needs a uuid or an inline source");
  const effectRegistered = zoneEffectRegistered ?? !!globalThis.CONFIG?.RegionBehavior?.dataModels?.[ZONE_EFFECT_BEHAVIOR_TYPE];
  // A zone effect without its behavior could never sync on enter and exit: refuse rather than half-apply it.
  if (hasEffect && !effectRegistered) throw new Error("the zone effect Region behavior is not registered");
  const registered = behaviorRegistered ?? !!globalThis.CONFIG?.RegionBehavior?.dataModels?.[trigger ? TRIGGER_BEHAVIOR_TYPE : TERRAIN_BEHAVIOR_TYPE];
  // A trigger zone without its behavior could never fire: refuse rather than
  // leave an inert Region (the caller reports it and spends nothing).
  if (trigger && !registered) throw new Error("the trigger Region behavior is not registered");
  const data = buildZoneRegionData({ ...params, worldTime, behaviorRegistered: registered, zoneEffectRegistered: effectRegistered });
  const [region] = await scene.createEmbeddedDocuments("Region", [data]);
  if (!region?.id) throw new Error("the Region was not created");
  if (hasEffect) await applyEffectToOccupants(scene, region, zoneEffectDeps);
  return { regionId: region.id, behaviorRegistered: registered };
}

export async function removeZone(scene, regionId, deps = effectDeps) {
  try {
    const region = regionId ? scene?.regions?.get?.(regionId) : null;
    if (!region) return false;
    if (zoneOf(region)?.effect) await stripEffectFromHolders(scene, regionId, deps);
    await scene.deleteEmbeddedDocuments("Region", [regionId]);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: removing zone ${regionId} failed:`, err?.message);
    return false;
  }
}

/* ---- #1762: zone creature effects, synced on enter and exit ---- */

/** The `who` predicate vocabulary, relative to the zone's source token. */
export const ZONE_EFFECT_WHO = Object.freeze(["any", "notSource", "foes", "allies", "benefitsFromBlood"]);

/** Injected by module.mjs (`configureZoneEffects`) so this file imports no combat code:
 * `{ fromUuid, createEffectOn(actor, source), holdsEffect(actor, regionId), removeEffectFrom(actor, regionId),
 * dispositionOf(tokenId, scene), isActiveGM? }`. Without it, effects are neither given nor removed. */
let effectDeps = null;
export function configureZoneEffects(deps) {
  effectDeps = deps ?? null;
}

/** Whether `tokenDocument` receives a zone effect with this `who`: any; notSource (not the zone's
 * source); foes (a different disposition from the source's); allies (the source's disposition, source
 * excluded); benefitsFromBlood (#1965: a vampire or a creature with a blood-drinking action, the source
 * included). An unknown value matches nobody. */
export function whoMatches(who, sourceTokenId, tokenDocument, dispositionOf) {
  const kind = who ?? "any";
  if (kind === "any") return true;
  const isSource = !!sourceTokenId && tokenDocument?.id === sourceTokenId;
  if (kind === "notSource") return !isSource;
  if (kind === "benefitsFromBlood") return benefitsFromBlood(tokenDocument?.actor); // #1965
  if (kind !== "foes" && kind !== "allies") return false;
  if (isSource) return false;
  const scene = tokenDocument?.parent;
  const same = dispositionOf(tokenDocument?.id, scene) === dispositionOf(sourceTokenId, scene);
  return kind === "allies" ? same : !same;
}

/** The effect item data for one region: a copy of the compendium (or, #2285, inline) effect carrying its own
 * `zoneEffect.regionId` flag -- deliberately NOT `agentSelfEffect`, which the combat-end sweep
 * removes (#1249); zone removal (including combat end) is what takes it off. Pure. */
export function zoneEffectSource(doc, regionId) {
  const data = typeof doc?.toObject === "function" ? doc.toObject() : { ...doc };
  delete data._id;
  return { ...data, flags: { ...data.flags, [MODULE_ID]: { ...data.flags?.[MODULE_ID], zoneEffect: { regionId } } } };
}

/** #1593: one queue per actor and region. The creation sweep and the token-enter event both give the effect,
 * and each checks "already held" before an await, so unserialized they both pass and the actor ends up with
 * two copies. Serialized, the second finds the first's copy. Gives and removals share the queue, so an exit
 * cannot land between a give's check and its create. */
const zoneEffectQueues = new Map();
function withZoneEffectLock(actor, regionId, run) {
  const key = `${actor?.uuid ?? actor?.id ?? "?"}|${regionId}`;
  const prev = zoneEffectQueues.get(key) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(run);
  const tail = next.catch(() => {});
  zoneEffectQueues.set(key, tail);
  tail.then(() => { if (zoneEffectQueues.get(key) === tail) zoneEffectQueues.delete(key); });
  return next;
}

async function giveEffect(region, zone, tokenDocument, deps) {
  const actor = tokenDocument?.actor;
  if (!actor) return;
  if (!whoMatches(zone.effect.who, zone.sourceTokenId, tokenDocument, deps.dispositionOf)) return;
  await withZoneEffectLock(actor, region.id, async () => {
    if (deps.holdsEffect(actor, region.id)) return;
    // #2285: an inline source is copied per occupant; a uuid is looked up as before.
    const doc = zone.effect.source ? structuredClone(zone.effect.source) : await deps.fromUuid(zone.effect.uuid);
    if (!doc || deps.holdsEffect(actor, region.id)) return;
    await deps.createEffectOn(actor, zoneEffectSource(doc, region.id));
  });
}

/** Foundry 14 region token enter / exit: the effect is given on enter (never twice) and removed on exit. */
export async function onZoneEffectEvent({ event, region, tokenDocument }, deps = effectDeps) {
  try {
    const zone = zoneOf(region);
    if (!deps || !zone?.effect || !tokenDocument?.actor) return;
    if (deps.isActiveGM && !deps.isActiveGM()) return; // only the active GM client writes the effect
    if (event === "enter") await giveEffect(region, zone, tokenDocument, deps);
    else if (event === "exit") await withZoneEffectLock(tokenDocument.actor, region.id, () => deps.removeEffectFrom(tokenDocument.actor, region.id));
  } catch (err) {
    console.warn(`${MODULE_ID} | #1762: zone effect ${event} failed:`, err?.message);
  }
}

const tokensOf = (scene) => Array.from(scene?.tokens?.contents ?? scene?.tokens ?? []);

/** Gives the effect to every token already inside a freshly created zone (the scene's tokens whose
 * center `region.testPoint` accepts, the same call terrain.mjs makes). */
async function applyEffectToOccupants(scene, region, deps) {
  if (!deps) return;
  const zone = zoneOf(region);
  const grid = scene?.grid?.size ?? 100;
  for (const token of tokensOf(scene)) {
    try {
      const point = {
        x: (token.x ?? 0) + ((token.width ?? 1) * grid) / 2,
        y: (token.y ?? 0) + ((token.height ?? 1) * grid) / 2,
        elevation: token.elevation ?? 0,
      };
      if (region.testPoint?.(point)) await giveEffect(region, zone, token, deps);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1762: applying a zone effect to ${token?.id} failed:`, err?.message);
    }
  }
}

/** Removes the zone's effect from every actor on the scene that holds it (zone expiry, source
 * defeat or deletion, combat end -- every path goes through removeZone). */
async function stripEffectFromHolders(scene, regionId, deps) {
  if (!deps) return;
  for (const token of tokensOf(scene)) {
    try {
      if (token.actor) await withZoneEffectLock(token.actor, regionId, () => deps.removeEffectFrom(token.actor, regionId));
    } catch (err) {
      console.warn(`${MODULE_ID} | #1762: removing a zone effect from ${token?.id} failed:`, err?.message);
    }
  }
}

/**
 * #1702: toggles that switch a creature's own roll option on for a roll against a target standing inside the
 * creature's own zone (Grasping Tendrils' "+2 circumstance bonus to attack rolls against targets within that
 * area"). The option, its item and the +2 are the system's own rules on the NPC's item; the entry is used only
 * while the item still carries exactly the reviewed pair. `itemKeyPrefix` selects the zones' prose-table keys.
 */
export const ZONE_TARGET_TOGGLES = Object.freeze([
  Object.freeze({ itemKeyPrefix: "grasping-tendrils|", itemName: "Grasping Tendrils", domain: "all", option: "grasping-tendrils" }),
]);

function itemCarriesToggle(item, spec) {
  const rules = item?.system?.rules;
  return Array.isArray(rules) && rules.some((r) => r?.key === "RollOption" && r.option === spec.option && r.toggleable === true) &&
    rules.some((r) => r?.key === "FlatModifier" && Array.isArray(r.predicate) && r.predicate.includes(spec.option));
}

/**
 * Runs `run()` (the attack roll) with the creature's zone-target roll option on when `target` stands inside a zone
 * the creature created, and always switches it off again. A failing toggle skips the bonus (warned), never the roll.
 */
export async function withZoneTargetToggle(combat, combatant, target, run) {
  const actor = combatant?.actor;
  const scene = combat?.scene;
  const sourceTokenId = combatant?.token?.id ?? combatant?.tokenId ?? null;
  const targetToken = target?.token?.document ?? target?.token;
  if (!actor || !scene || !sourceTokenId || !targetToken || typeof actor.toggleRollOption !== "function") return run();
  const gridSize = scene.grid?.size ?? 100;
  const point = {
    x: (targetToken.x ?? 0) + ((targetToken.width ?? 1) * gridSize) / 2,
    y: (targetToken.y ?? 0) + ((targetToken.height ?? 1) * gridSize) / 2,
    elevation: targetToken.elevation ?? 0,
  };
  const applied = [];
  for (const spec of ZONE_TARGET_TOGGLES) {
    try {
      const inside = findZones(scene, { sourceTokenId }).some((region) => zoneOf(region)?.itemKey?.startsWith(spec.itemKeyPrefix) && region.testPoint?.(point));
      if (!inside) continue;
      const item = Array.from(actor.items ?? []).find((i) => i?.name === spec.itemName && itemCarriesToggle(i, spec));
      if (!item) continue;
      await actor.toggleRollOption(spec.domain, spec.option, item.id, true);
      applied.push({ spec, item });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1702: could not set toggle "${spec.option}"; the roll proceeds without it:`, err?.message);
    }
  }
  if (!applied.length) return run();
  try {
    return await run();
  } finally {
    for (const { spec, item } of applied) {
      try {
        await actor.toggleRollOption(spec.domain, spec.option, item.id, false);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1702: could not clear toggle "${spec.option}":`, err?.message);
      }
    }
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

/** #1611: a zone that outlives its source (`persistsWithoutSource`) is skipped
 * by the source-defeat and source-deletion cleanups. */
const removeNonPersistentZonesOfSource = (scene, sourceTokenId) =>
  removeRegions(scene, findZones(scene, { sourceTokenId }).filter((region) => !zoneOf(region)?.persistsWithoutSource));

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
    await removeNonPersistentZonesOfSource(tokenDoc?.parent, tokenDoc?.id);
  } catch (err) {
    console.warn(`${MODULE_ID} | #984: cleaning up zones of a deleted token failed:`, err?.message);
  }
}

/** A defeated source combatant takes its zones with it. */
export async function removeZonesOfDefeatedSource(combatant, changes) {
  try {
    if (changes?.defeated !== true) return;
    const scene = combatant?.combat?.scene ?? combatant?.parent?.scene ?? combatant?.token?.parent;
    for (const id of combatantTokenIds(combatant)) await removeNonPersistentZonesOfSource(scene, id);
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
