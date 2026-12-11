/**
 * One-time world migration (#1992): creature art moved into the
 * `pf2e-dungeon-crawl-art` module, so world documents that stored the old
 * `modules/pf2e-dungeon-crawl/assets/creature-art/` prefix (actor `img`,
 * prototype tokens, scene tokens and tiles) are rewritten to the new one.
 * Compendium entries are rebuilt by `npm run packs:build` and need no
 * migration. The world setting `artModuleMigrated` makes it run once; a
 * failure leaves it unset so the next GM `ready` retries.
 */
import { OLD_ART_PREFIX, ART_PREFIX, isArtModuleActive, warnArtModuleMissing } from "./art-module.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const ART_MIGRATED_SETTING = "artModuleMigrated";
const BATCH = 100;

/** Replaces only the old prefix; anything else (including non-strings) is returned unchanged. */
export function rewriteArtPath(path) {
  if (typeof path !== "string" || !path.startsWith(OLD_ART_PREFIX)) return path;
  return ART_PREFIX + path.slice(OLD_ART_PREFIX.length);
}

const isOld = (p) => typeof p === "string" && p.startsWith(OLD_ART_PREFIX);
const list = (c) => Array.from(c?.contents ?? c ?? []);

/** Pure: the updates that move every old-prefix path to the art module. */
export function planArtMigration({ actors, scenes }) {
  const actorUpdates = [];
  const sceneUpdates = [];
  let count = 0;
  for (const a of list(actors)) {
    const u = {};
    if (isOld(a.img)) u.img = rewriteArtPath(a.img);
    const src = a.prototypeToken?.texture?.src;
    if (isOld(src)) u["prototypeToken.texture.src"] = rewriteArtPath(src);
    const n = Object.keys(u).length;
    if (n) {
      actorUpdates.push({ _id: a.id, ...u });
      count += n;
    }
  }
  for (const s of list(scenes)) {
    const tokens = list(s.tokens)
      .filter((t) => isOld(t.texture?.src))
      .map((t) => ({ _id: t.id, "texture.src": rewriteArtPath(t.texture.src) }));
    const tiles = list(s.tiles)
      .filter((t) => isOld(t.texture?.src))
      .map((t) => ({ _id: t.id, "texture.src": rewriteArtPath(t.texture.src) }));
    if (tokens.length || tiles.length) {
      sceneUpdates.push({ sceneId: s.id, tokens, tiles });
      count += tokens.length + tiles.length;
    }
  }
  return { actorUpdates, sceneUpdates, count };
}

const chunks = (arr) => Array.from({ length: Math.ceil(arr.length / BATCH) }, (_, i) => arr.slice(i * BATCH, (i + 1) * BATCH));

/**
 * @returns "done" (flag already set), "skipped" (non-GM or art module inactive),
 *   "migrated", or "failed" (flag left unset so a later ready retries).
 */
export async function runArtMigration(game, deps = {}) {
  const {
    ui = globalThis.ui,
    log = (...a) => console.log(...a),
    error = (...a) => console.error(...a),
    updateActors = (updates) => globalThis.Actor.updateDocuments(updates),
  } = deps;
  if (game.settings.get(MODULE_ID, ART_MIGRATED_SETTING) === true) return "done";
  if (!game.user?.isGM) return "skipped";
  if (!isArtModuleActive(game)) {
    warnArtModuleMissing(game, ui);
    return "skipped";
  }
  const plan = planArtMigration({ actors: game.actors, scenes: game.scenes });
  try {
    for (const batch of chunks(plan.actorUpdates)) await updateActors(batch);
    for (const { sceneId, tokens, tiles } of plan.sceneUpdates) {
      const scene = list(game.scenes).find((s) => s.id === sceneId);
      for (const batch of chunks(tokens)) await scene.updateEmbeddedDocuments("Token", batch);
      for (const batch of chunks(tiles)) await scene.updateEmbeddedDocuments("Tile", batch);
    }
    await game.settings.set(MODULE_ID, ART_MIGRATED_SETTING, true);
  } catch (err) {
    error(`${MODULE_ID} | #1992: art path migration failed, will retry next load:`, err?.message ?? err);
    return "failed";
  }
  log(
    `${MODULE_ID} | #1992: art path migration rewrote ${plan.count} path(s) ` +
      `(${plan.actorUpdates.length} actor(s), ${plan.sceneUpdates.length} scene(s))`,
  );
  return "migrated";
}
