// #1708: Foundry 14 draws only the tokens whose `level` is one of the scene's
// levels (Scene Levels). `actor.getTokenDocument()` fills `level` from the
// scene currently being VIEWED, so a token built for a scene that is not yet
// viewed (a freshly generated encounter scene) can carry a stale id such as
// "defaultLevel0000" and is never drawn. Every token built for a scene we
// create must be pinned to one of that scene's own levels before creation.

/** Ids of the levels a scene really has (source data first, then the collection). */
export function sceneLevelIds(scene) {
  const fromSource = scene?._source?.levels;
  if (Array.isArray(fromSource) && fromSource.length) {
    return fromSource.map((l) => l?.id).filter(Boolean);
  }
  const lv = scene?.levels;
  const list = Array.isArray(lv) ? lv : lv?.contents ?? (lv ? [...lv] : []);
  return list.map((l) => l?.id).filter(Boolean);
}

/**
 * Token data with a valid `level` for `scene`. Leaves a level that already
 * belongs to the scene alone; replaces a missing or foreign one with the
 * scene's first level. A scene without levels (legacy data) is untouched.
 */
export function withSceneLevel(tokenData, scene) {
  const ids = sceneLevelIds(scene);
  if (!ids.length || !tokenData || typeof tokenData !== "object") return tokenData;
  if (tokenData.level && ids.includes(tokenData.level)) return tokenData;
  return { ...tokenData, level: ids[0] };
}

/** Create tokens on `scene` with every token pinned to one of the scene's levels. */
export function createSceneTokens(scene, tokenDataList) {
  return scene.createEmbeddedDocuments(
    "Token",
    tokenDataList.map((d) => withSceneLevel(d, scene)),
  );
}

/**
 * Guard: repair any token already on `scene` whose level is not one of the
 * scene's levels. Returns the number repaired. Never throws.
 */
export async function repairTokenLevels(scene, log = console) {
  try {
    const ids = sceneLevelIds(scene);
    if (!ids.length) return 0;
    const bad = [...(scene.tokens ?? [])].filter((t) => !ids.includes(t.level ?? t._source?.level));
    if (!bad.length) return 0;
    await scene.updateEmbeddedDocuments(
      "Token",
      bad.map((t) => ({ _id: t.id, level: ids[0] })),
    );
    log.warn?.(`pf2e-dungeon-crawl | #1708: repaired ${bad.length} token(s) with a stale level on scene ${scene.id}`);
    return bad.length;
  } catch (err) {
    log.error?.("pf2e-dungeon-crawl | #1708: token level repair failed", err);
    return 0;
  }
}
