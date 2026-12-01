/**
 * #1296: lifecycle of the temporary battle-map scene an encounter runs on.
 * Foundry-bound; the pure map/edge helpers live in encounter-maps.mjs.
 */
import { MODULE_ID } from "./cover-items.mjs";

const SCENE_WIDTH = 1920;
const GRID = 64;
// Bundled maps are 2752x1536; height keeps the aspect, floored to whole squares.
const SCENE_HEIGHT = Math.floor(((1536 * SCENE_WIDTH) / 2752) / GRID) * GRID;

const resolving = new Set();
export const markResolving = (sceneId) => void resolving.add(sceneId);
export const clearResolving = (sceneId) => void resolving.delete(sceneId);
export const isResolving = (sceneId) => resolving.has(sceneId);

export async function createEncounterScene({ map, originSceneId, encounterId, environment } = {}) {
  return Scene.create({
    name: `Encounter: ${map.label ?? map.id}`,
    background: { src: map.file },
    width: SCENE_WIDTH,
    height: SCENE_HEIGHT,
    grid: { size: GRID, distance: 5, units: "ft" },
    padding: 0,
    tokenVision: false,
    fog: { exploration: false },
    environment: { globalLight: { enabled: true } },
    flags: {
      [MODULE_ID]: {
        encounterScene: { originSceneId, encounterId, mapId: map.id, environment },
      },
    },
  });
}

/** Activating moves every connected user (GM included) onto the scene. */
export async function enterEncounterScene(scene) {
  await scene.activate();
}

/** Returns "returned" once the origin is active and the scene is deleted, else "kept". Never throws. */
export async function returnFromEncounterScene(scene) {
  try {
    const info = scene?.flags?.[MODULE_ID]?.encounterScene;
    if (!info) return "kept";
    if (scene.id === info.originSceneId) return "kept";
    const busy = [...(game.combats ?? [])].some(
      (c) => (c.scene?.id ?? c.sceneId) === scene.id,
    );
    if (busy) return "kept";
    const origin = game.scenes?.get(info.originSceneId);
    if (!origin) {
      ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.ReturnOriginMissing"));
      return "kept";
    }
    await origin.activate();
    await scene.delete();
    return "returned";
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1296: returnFromEncounterScene failed", err);
    return "kept";
  }
}
