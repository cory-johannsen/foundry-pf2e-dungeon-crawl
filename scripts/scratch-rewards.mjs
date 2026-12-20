import { totalCombatXp } from "./combat-rewards.mjs";
import { isEmptyLoot, normalizeLoot, payoutFromLoot } from "./encounter-loot.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";

// #3076: a scene flagged `noRewards` is scratch: a victory there pays no XP, loot or level-up flag and posts one note
// with the would-be totals. Only `module.api.startCombat`'s `opts.noRewards` (or a hand `scene.setFlag`) sets it, and
// the setter THROWS on a real-play scene (an encounter scene or a dungeon run): a caller that asked for `noRewards`
// must never silently get a combat that pays the real Party.

const MODULE_ID = "pf2e-dungeon-crawl";
export const NO_REWARDS_FLAG = "noRewards";
/** Scene flags that mark real play (encounter-scene.mjs sets `encounterScene`). A dungeon run is not a scene flag: see isRealPlayScene. */
export const REAL_PLAY_SCENE_FLAGS = ["encounterScene"];

const readFlag = (scene, key) => scene?.getFlag?.(MODULE_ID, key) ?? scene?.flags?.[MODULE_ID]?.[key];

/** True only for `noRewards === true` on the scene. Never throws on null. */
export function noRewardsScene(scene) {
  return readFlag(scene, NO_REWARDS_FLAG) === true;
}

/** Real play: an encounter scene, a scene with a `dungeonRuns` world-setting entry (dungeon-runner.mjs getRunState), or one holding a
 * built-room tile (`dungeonRoomBuilt`) or a `dungeonSlot` token (dungeon-scene.mjs). */
export function isRealPlayScene(scene) {
  if (!scene) return false;
  if (REAL_PLAY_SCENE_FLAGS.some((k) => readFlag(scene, k) != null)) return true;
  if (scene.id && globalThis.game?.settings?.get?.(MODULE_ID, "dungeonRuns")?.[scene.id]) return true;
  const some = (coll, key) => Array.from(coll ?? []).some((d) => d?.getFlag?.(MODULE_ID, key) != null);
  return some(scene.tiles, "dungeonRoomBuilt") || some(scene.tokens, "dungeonSlot");
}

/** Flags the scene `noRewards`; throws (and sets nothing) for a real-play scene or no scene. */
export async function markNoRewards(scene) {
  if (!scene) throw new Error("noRewards: no scene to mark");
  if (isRealPlayScene(scene)) {
    throw new Error(`noRewards: scene "${scene.name ?? scene.id}" is a real-play scene (encounter scene or dungeon run); refusing to mark it, no combat started`);
  }
  await scene.setFlag(MODULE_ID, NO_REWARDS_FLAG, true);
  return true;
}

/** The lootable item count the payout would create (coins are not counted), same filters as moveLootToParty. */
export function wouldBePayout(defeatedHostiles, gmLoot) {
  const loot = normalizeLoot(gmLoot);
  const listed = !isEmptyLoot(loot);
  let items = 0;
  if (!listed || loot.includeNpcGear) {
    for (const c of defeatedHostiles ?? []) {
      for (const i of c.actor?.toObject?.().items ?? []) {
        if (i.system?.stackGroup === "coins" || i.system?.category === "coin") continue;
        if (LOOTABLE_ITEM_TYPES.includes(i.type)) items += 1;
      }
    }
  }
  if (listed) items += payoutFromLoot(loot).itemDataList.length;
  return { items };
}

/** The chat note text. */
export function rewardsSkippedNote({ sceneName, xp, items }) {
  return globalThis.game.i18n.format("PF2EDC.Dungeon.RewardsSkipped", { scene: sceneName, xp, items });
}

/**
 * The victory-block gate (dungeon-combat.mjs resolveCombatInner): true when the combat's scene is a scratch scene, after
 * posting the one note; the caller then pays nothing. false (nothing done) otherwise, including a combat on no scene.
 */
export async function skipScratchRewards(combat, defeatedHostiles, api) {
  const scene = combat?.scene;
  if (!noRewardsScene(scene)) return false;
  try {
    const levels = (defeatedHostiles ?? []).map((c) => c.actor?.system?.details?.level?.value ?? 0);
    const xp = totalCombatXp(levels, await api.partyLevel());
    const { items } = wouldBePayout(defeatedHostiles, combat.getFlag?.(MODULE_ID, "loot"));
    await api.postChatCard({ content: rewardsSkippedNote({ sceneName: scene.name ?? scene.id, xp, items }) });
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #3076: rewards-skipped note failed (nothing was paid):", err);
  }
  return true;
}
