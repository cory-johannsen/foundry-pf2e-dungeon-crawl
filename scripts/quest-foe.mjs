// #4270: the named foe of a "defeat a named foe" side quest. `markQuestFoe` picks ONE creature of the bound combat room when its encounter is populated and
// flags it (`flags.pf2e-dungeon-crawl.questFoe`, plus a display-name suffix); `handleQuestFoeDefeated` (the updateCombatant hook body) tells the quest plan when that
// creature is defeated. No statistic is changed: the module applies no Elite today, and an Elite creature counts as one level higher for encounter XP (Monster Core /
// GM Core "Elite and Weak Adjustments"), so making it Elite would grow the room's budget. Both never throw.
const MODULE_ID = "pf2e-dungeon-crawl";
import { getRunState, applyQuestEvent } from "./dungeon-runner.mjs";
import { seedFromString } from "./prng.mjs";

export const QUEST_FOE_FLAG = "questFoe";
/** The display-name suffix of the quest foe (its name only: nothing else about the creature changes). */
export const QUEST_FOE_SUFFIX = " (Quest)";

const isFoeCandidate = (t) => t?.actor && t.actor.type === "npc";

/** The token flagged as `roomId`'s quest foe, or null. The pick is deterministic for the run seed and room; a token already flagged is kept. Returns the token. */
export async function markQuestFoe(scene, roomId, { settingsRef } = {}) {
  try {
    const state = getRunState(scene?.id, settingsRef ? { settingsRef } : undefined);
    const quest = state?.quests?.side?.find((s) => s.type === "foe" && s.roomId === roomId && !s.done);
    if (!quest) return null;
    const inRoom = scene.tokens.filter((t) => isFoeCandidate(t) && t.getFlag?.(MODULE_ID, "dungeonSlot") === roomId);
    if (!inRoom.length) return null;
    const already = inRoom.find((t) => t.getFlag?.(MODULE_ID, QUEST_FOE_FLAG));
    if (already) return already;
    const ordered = inRoom.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const foe = ordered[seedFromString(`${state.seed}:${roomId}:foe`) % ordered.length];
    await foe.setFlag(MODULE_ID, QUEST_FOE_FLAG, { roomId });
    await foe.update({ name: `${foe.name ?? foe.actor?.name ?? "Creature"}${QUEST_FOE_SUFFIX}` });
    return foe;
  } catch (err) {
    console.error(`${MODULE_ID} | #4270: naming the quest foe failed:`, err?.message ?? err);
    return null;
  }
}

/** updateCombatant hook body: a defeat of the flagged quest foe completes its side goal. Active GM only (one writer); a non-defeat update or any other creature is ignored. */
export async function handleQuestFoeDefeated(combatant, changes, { applyQuestEvent: apply = applyQuestEvent, settingsRef } = {}) {
  try {
    if (changes?.defeated !== true) return;
    const token = combatant?.token?.document ?? combatant?.token;
    const flag = token?.getFlag?.(MODULE_ID, QUEST_FOE_FLAG);
    if (!flag?.roomId) return;
    if (!(game.users?.activeGM?.isSelf ?? game.user?.isGM)) return;
    const sceneId = token.parent?.id ?? combatant.combat?.scene?.id ?? combatant.parent?.scene?.id;
    if (!sceneId) return;
    await apply(sceneId, { type: "foeDefeated", roomId: flag.roomId, tokenId: token.id }, settingsRef ? { settingsRef } : undefined);
  } catch (err) {
    console.error(`${MODULE_ID} | #4270: the quest foe's defeat could not be recorded:`, err?.message ?? err);
  }
}
