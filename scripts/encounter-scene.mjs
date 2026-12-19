/**
 * #1296: lifecycle of the temporary battle-map scene an encounter runs on.
 * Foundry-bound; the pure map/edge helpers live in encounter-maps.mjs.
 */
import { MODULE_ID } from "./cover-items.mjs";
import { buildForbiddenRegionData, buildTerrainZoneRegionData, buildZoneWallData } from "./encounter-maps.mjs";
import { isOutdoorMap } from "./environments.mjs";
import { BASELINE_THRESHOLDS } from "./light-model.mjs";
import { repairTokenLevels } from "./scene-level.mjs";

const SCENE_WIDTH = 1920;
const GRID = 64;
// Bundled maps are 2752x1536; height keeps the aspect, floored to whole squares.
const SCENE_HEIGHT = Math.floor(((1536 * SCENE_WIDTH) / 2752) / GRID) * GRID;

const resolving = new Set();
export const markResolving = (sceneId) => void resolving.add(sceneId);
export const clearResolving = (sceneId) => void resolving.delete(sceneId);
export const isResolving = (sceneId) => resolving.has(sceneId);

const LOG = "pf2e-dungeon-crawl | #1459:";

/**
 * #1459: the Scene.create fragment that makes an outdoor encounter scene follow
 * the world clock through PF2e's own darkness sync. Verified against pf2e 8.5.0
 * (`scene.darknessSyncedToTime`): `flags.pf2e.syncDarkness === "enabled"` syncs
 * regardless of the world-clock default. The module never writes darkness.
 * Null unless `enabled` and the map is outdoor.
 */
export function encounterSceneOptions(map, { enabled } = {}) {
  if (!enabled || !isOutdoorMap(map)) return null;
  return {
    tokenVision: true,
    environment: { globalLight: { enabled: false } },
    flags: { pf2e: { syncDarkness: "enabled" } },
  };
}

/** Dark scene (same threshold as the light model's baseline) and nobody who can see. */
export function playabilityWarning({ darkness, partyCanSee } = {}) {
  return Number.isFinite(darkness) && darkness >= BASELINE_THRESHOLDS.dark && !partyCanSee;
}

const SEEING_SENSES = new Set(["darkvision", "greater-darkvision", "low-light-vision"]);

/** Whether any party member has a light, darkvision or low-light vision. Unreadable -> true (no false alarm). */
function partyCanSeeInDark() {
  try {
    const members = [...(game.actors?.party?.members ?? [])];
    if (!members.length) return true;
    return members.some((a) => {
      try {
        const raw = a.system?.perception?.senses;
        const list = Array.isArray(raw) ? raw : Array.from(raw?.values?.() ?? []);
        if (list.some((x) => SEEING_SENSES.has(x?.type ?? x?.slug))) return true;
        const lights = [a.prototypeToken?.light, ...[...(a.getActiveTokens?.() ?? [])].map((t) => t.document?.light ?? t.light)];
        return lights.some((l) => Number(l?.bright) > 0 || Number(l?.dim) > 0);
      } catch {
        return true;
      }
    });
  } catch {
    return true;
  }
}

async function whisperGM(key) {
  try {
    await ChatMessage.create({
      content: game.i18n.localize(key),
      whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id),
    });
  } catch (err) {
    console.error(`${LOG} GM whisper failed`, err);
  }
}

async function createSceneDocument({ map, originSceneId, encounterId, environment, outdoorTimeLighting = false } = {}) {
  const data = {
    name: `Encounter: ${map.label ?? map.id}`,
    // Foundry v14 dropped Scene#background; the art lives on the level.
    levels: [{ name: "Level", background: { src: `modules/${MODULE_ID}/${map.file}`, color: "#000000" } }],
    width: SCENE_WIDTH,
    height: SCENE_HEIGHT,
    grid: { size: GRID, distance: 5, units: "ft" },
    padding: 0,
    // Foundry's default scene background is grey; encounter scenes are black.
    // v14 keeps the colour on the level (levels[].background.color, set above); a
    // top-level backgroundColor is ignored, but kept so scene.backgroundColor is explicit (#1713).
    backgroundColor: "#000000",
    tokenVision: false,
    fog: { exploration: false },
    environment: { globalLight: { enabled: true } },
    flags: {
      [MODULE_ID]: {
        encounterScene: { originSceneId, encounterId, mapId: map.id, environment },
      },
    },
  };
  const extra = encounterSceneOptions(map, { enabled: outdoorTimeLighting });
  if (!extra) return Scene.create(data);

  let scene;
  try {
    scene = await Scene.create({
      ...data,
      ...extra,
      environment: { ...data.environment, ...extra.environment },
      flags: { ...data.flags, ...extra.flags },
    });
  } catch (err) {
    // Creation is never blocked by the outdoor options: retry exactly as before.
    console.error(`${LOG} outdoor lighting options rejected, retrying without`, err);
    scene = await Scene.create(data);
    await whisperGM("PF2EDC.Encounter.OutdoorLighting.Skipped");
    return scene;
  }

  try {
    if (game.pf2e?.settings?.worldClock?.syncDarkness === false) {
      // The scene flag still forces the sync; this just flags the world default.
      await whisperGM("PF2EDC.Encounter.OutdoorLighting.SyncOff");
    }
    // Needs live verification: PF2e writes the synced darkness onto the scene
    // when it is viewed, so right after creation this is often still 0 (then
    // no whisper). Undefined/unreadable darkness skips the whisper.
    const darkness = Number(scene?.environment?.darknessLevel);
    if (playabilityWarning({ darkness, partyCanSee: partyCanSeeInDark() })) {
      await whisperGM("PF2EDC.Encounter.OutdoorLighting.NoLight");
    }
  } catch (err) {
    console.error(`${LOG} outdoor lighting whispers failed`, err);
  }
  return scene;
}

/**
 * #1928: one Region per forbidden zone the map lists, each carrying this module's Terrain behavior at kind "forbidden"
 * (#1843), created in one call after the scene exists. Returns how many were created; never throws: a failure or an
 * unregistered behavior type is logged and the scene is used as before.
 */
export async function createForbiddenRegions(scene, map, { behaviorRegistered } = {}) {
  try {
    const FORBIDDEN_BEHAVIOR_TYPE = `${MODULE_ID}.terrain`; // read here, not at load: some suites mock cover-items without MODULE_ID
    const data = buildForbiddenRegionData(map, { gridSize: GRID, behaviorType: FORBIDDEN_BEHAVIOR_TYPE, moduleId: MODULE_ID });
    if (!data.length) return 0;
    const registered = behaviorRegistered ?? !!globalThis.CONFIG?.RegionBehavior?.dataModels?.[FORBIDDEN_BEHAVIOR_TYPE];
    if (!registered) {
      console.error(`pf2e-dungeon-crawl | #1928: map ${map?.id}: the Terrain Region behavior is not registered; its ${data.length} forbidden zone(s) were not created`);
      return 0;
    }
    const made = await scene.createEmbeddedDocuments("Region", data);
    return Array.from(made ?? []).length;
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #1928: map ${map?.id}: the forbidden-zone Regions could not be created`, err);
    return 0;
  }
}

/**
 * #2740: the map's terrain zones (difficult, greater-difficult, water) as Regions, in one call. A zone whose behaviour type is not
 * registered on this world (the module's Terrain type, or the system's environmentFeature) is skipped and named in the log; the
 * rest are created. Returns how many were created; never throws.
 */
export async function createTerrainZoneRegions(scene, map, { registeredTypes } = {}) {
  try {
    const terrainType = `${MODULE_ID}.terrain`;
    const data = buildTerrainZoneRegionData(map, { gridSize: GRID, terrainBehaviorType: terrainType, moduleId: MODULE_ID });
    if (!data.length) return 0;
    const models = registeredTypes ?? globalThis.CONFIG?.RegionBehavior?.dataModels ?? {};
    const has = (type) => (Array.isArray(models) ? models.includes(type) : !!models[type]);
    const usable = data.filter((d) => d.behaviors.every((b) => has(b.type)));
    for (const type of new Set(data.flatMap((d) => d.behaviors.map((b) => b.type)).filter((t) => !has(t)))) {
      console.error(`pf2e-dungeon-crawl | #2740: map ${map?.id}: the ${type} Region behavior is not registered; its terrain zone(s) were not created`);
    }
    if (!usable.length) return 0;
    const made = await scene.createEmbeddedDocuments("Region", usable);
    return Array.from(made ?? []).length;
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #2740: map ${map?.id}: the terrain-zone Regions could not be created`, err);
    return 0;
  }
}

/**
 * #2414: real Foundry walls along each forbidden zone's outline (zones with `walls: false` make none), created in one call.
 * Returns how many were created; never throws: a failure is logged and the scene and its Regions are used as before.
 */
export async function createZoneWalls(scene, map) {
  try {
    const data = buildZoneWallData(map, { gridSize: GRID, moduleId: MODULE_ID });
    if (!data.length) return 0;
    const made = await scene.createEmbeddedDocuments("Wall", data);
    return Array.from(made ?? []).length;
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #2414: map ${map?.id}: the forbidden-zone walls could not be created`, err);
    return 0;
  }
}

/** Creates the temporary battle-map scene for an encounter and, when the map lists forbidden zones, their Regions (#1928) and walls (#2414). */
export async function createEncounterScene(args = {}) {
  const scene = await createSceneDocument(args);
  await createForbiddenRegions(scene, args.map);
  await createTerrainZoneRegions(scene, args.map); // #2740
  await createZoneWalls(scene, args.map);
  return scene;
}

/** Activating moves every connected user (GM included) onto the scene. */
export async function enterEncounterScene(scene) {
  // #1708 guard: a token whose level is not one of the scene's levels is never drawn.
  await repairTokenLevels(scene);
  await scene.activate();
}

/**
 * #1296: spawned NPC world Actors outlive a hand-deleted combat (only the
 * normal resolve path deletes them). Delete those of the scene's non-party
 * tokens; never party members, characters or player-owned actors. Never throws.
 */
async function sweepOrphanNpcActors(scene) {
  try {
    const partyIds = new Set((game.actors?.party?.members ?? []).map((m) => m.id));
    const ids = [
      ...new Set(
        [...(scene.tokens ?? [])]
          .map((t) => t.actor)
          .filter(
            (a) =>
              a?.id &&
              !partyIds.has(a.id) &&
              a.type !== "character" &&
              !a.hasPlayerOwner,
          )
          .map((a) => a.id),
      ),
    ];
    if (ids.length) await Actor.deleteDocuments(ids);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1296: orphan NPC actor sweep failed", err);
  }
}

/** Returns "returned" once the origin is active and the scene is deleted, else "kept". Never throws. */
export async function returnFromEncounterScene(scene, { ignoreCombatId } = {}) {
  try {
    const info = scene?.flags?.[MODULE_ID]?.encounterScene;
    if (!info) return "kept";
    if (scene.id === info.originSceneId) return "kept";
    const busy = [...(game.combats ?? [])].some(
      (c) => (ignoreCombatId == null || c.id !== ignoreCombatId) && (c.scene?.id ?? c.sceneId) === scene.id,
    );
    if (busy) return "kept";
    const origin = game.scenes?.get(info.originSceneId);
    if (!origin) {
      ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.ReturnOriginMissing"));
      return "kept";
    }
    await origin.activate();
    await sweepOrphanNpcActors(scene);
    await scene.delete();
    return "returned";
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1296: returnFromEncounterScene failed", err);
    return "kept";
  }
}

/** #1296: deleteCombat hook step -- a combat deleted by hand still returns the party. */
export async function returnAfterHandDeletedCombat(combat) {
  try {
    const scene = combat?.scene;
    if (!scene?.getFlag?.(MODULE_ID, "encounterScene")) return "kept";
    if (isResolving(scene.id)) return "kept";
    return await returnFromEncounterScene(scene, { ignoreCombatId: combat.id });
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1296: return after deleted combat failed", err);
    return "kept";
  }
}
