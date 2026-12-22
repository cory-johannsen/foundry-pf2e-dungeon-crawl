import { totalCombatXp } from "./combat-rewards.mjs";
import { payoutFromLoot } from "./encounter-loot.mjs";
import { lootPlanFor, lootPaysOnVictory } from "./force-loot.mjs"; // #3275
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
export function isRealPlayScene(scene, { ignoreRoomTiles = false } = {}) { // #3458: only the hazard runner passes ignoreRoomTiles (see isScratchHallScene)
  if (!scene) return false;
  if (REAL_PLAY_SCENE_FLAGS.some((k) => readFlag(scene, k) != null)) return true;
  if (scene.id && globalThis.game?.settings?.get?.(MODULE_ID, "dungeonRuns")?.[scene.id]) return true;
  const some = (coll, key) => Array.from(coll ?? []).some((d) => d?.getFlag?.(MODULE_ID, key) != null);
  return (!ignoreRoomTiles && some(scene.tiles, "dungeonRoomBuilt")) || some(scene.tokens, "dungeonSlot");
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

/** The coin keys in the order the real payout prints them (`moveLootToParty`). */
const COIN_ORDER = ["pp", "gp", "sp", "cp"];

/**
 * What a victory would pay for `plan` (`lootPlanFor`'s `[{ loot, gear, includeNpcGear }]`): `{ items, coinText }`, the lootable item count (coins never
 * counted) and the summed coin text in the real payout's format ("5 gp, 4 sp", "" for none). Per payout, as `payEncounterLoot` pays it: the gear of
 * `p.gear` only when `p.includeNpcGear` (the `moveLootToParty` filters: no coin items, only `LOOTABLE_ITEM_TYPES`) plus the payout's own list.
 */
export function wouldBePayout(plan) {
  let items = 0;
  const totals = {};
  for (const p of Array.isArray(plan) ? plan : []) {
    if (!p) continue;
    if (p.includeNpcGear) {
      for (const c of p.gear ?? []) {
        for (const i of c.actor?.toObject?.().items ?? []) {
          if (i.system?.stackGroup === "coins" || i.system?.category === "coin") continue;
          if (LOOTABLE_ITEM_TYPES.includes(i.type)) items += 1;
        }
      }
    }
    if (p.loot) {
      const { itemDataList, totals: coins } = payoutFromLoot(p.loot);
      items += itemDataList.length;
      for (const [k, v] of Object.entries(coins)) totals[k] = (totals[k] ?? 0) + v;
    }
  }
  const coinText = COIN_ORDER.filter((k) => totals[k]).map((k) => `${totals[k]} ${k}`).join(", ");
  return { items, coinText };
}

/** The chat note text; with coins it uses the second key (the no-coin note is unchanged). */
export function rewardsSkippedNote({ sceneName, xp, items, coinText = "" }) {
  return coinText
    ? globalThis.game.i18n.format("PF2EDC.Dungeon.RewardsSkippedCoins", { scene: sceneName, xp, items, coins: coinText })
    : globalThis.game.i18n.format("PF2EDC.Dungeon.RewardsSkipped", { scene: sceneName, xp, items });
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
    // #3275: the same plan the real payout would make, gated as the victory branch gates it (a dungeon-room fight on an ordinary scene pays no lists).
    const { items, coinText } = lootPaysOnVictory(combat) ? wouldBePayout(lootPlanFor(combat, defeatedHostiles)) : { items: 0, coinText: "" };
    await api.postChatCard({ content: rewardsSkippedNote({ sceneName: scene.name ?? scene.id, xp, items, coinText }) });
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #3076: rewards-skipped note failed (nothing was paid):", err);
  }
  return true;
}
