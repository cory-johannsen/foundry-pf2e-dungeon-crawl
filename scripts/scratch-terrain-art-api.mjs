/**
 * #4373: TEST/VERIFICATION hook `module.api.testing.explainTerrainArt(sceneId)` (GM only, `zz` scenes only, READ-ONLY). Returns what a terrain-art
 * sync of that scene would do and the first gate that stops it (terrain-art-hooks.mjs `explainSceneTerrainArt`): hooks registered, active GM, setting,
 * viewed scene, and per Region the art kind, visibility, hidden, behaviours read, the art path and the Drawings it would create. It creates and deletes
 * nothing. The guards run first and a refusal throws "holdAi: ... refusing ..., nothing run". Imported by module.mjs only (#2388).
 */
const refuse = (why) => new Error(`holdAi: ${why}; refusing to explain terrain art, nothing run`);

/** `deps` = { explain(scene), getScene(id), isGM() }. */
export function createTerrainArtApi(deps = {}) {
  return {
    async explainTerrainArt(sceneId) {
      if (!deps.isGM?.()) throw refuse("it is GM only");
      const scene = deps.getScene?.(sceneId);
      if (!scene) throw refuse(`there is no scene "${String(sceneId)}"`);
      if (!String(scene.name ?? "").startsWith("zz")) throw refuse(`scene "${scene.name}" is not a zz scratch scene`);
      return deps.explain(scene);
    },
  };
}
