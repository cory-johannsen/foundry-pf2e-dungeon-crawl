/**
 * #3319: the Foundry-bound wiring for trigger-timed-self-effects.mjs. Two entry points, each a one-line call-through from
 * dungeon-combat.mjs: `guidedByTheStarsBeforeSave` (the module's TWO save funnels, rollNpcAbilitySaveDetailed and, #4104, rollSaveWithReactions, just before a save is rolled) and
 * `livingFortificationAtInitiative` (applyInitiativeReactions, once every initiative exists). Both never throw.
 */
import { agentSelfEffectSource, ambushChatDeps } from "./combat-leaves.mjs";
import { initiativeActionItemFor, loadInitiativeActionsTable } from "./npc-initiative-actions.mjs";
import { applyGuidedByTheStars, useLivingFortification } from "./trigger-timed-self-effects.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const loadEffect = (uuid) => globalThis.fromUuid(uuid);

/** Guided by the Stars for `target` (the combatant about to roll `saveSlug` against an effect of `origin`). */
export async function guidedByTheStarsBeforeSave(origin, target, saveSlug, combat = null) {
  try {
    if (!target?.actor) return;
    await applyGuidedByTheStars(target, { combat: combat ?? target.combat ?? origin?.combat ?? globalThis.game?.combat ?? null, origin, saveSlug, loadEffect, sourceOf: agentSelfEffectSource, now: globalThis.game?.time?.worldTime });
  } catch (err) {
    console.error(`${MODULE_ID} | #3319: Guided by the Stars wiring failed:`, err?.message ?? err);
  }
}

/** Living Fortification for one combatant whose initiative has been rolled: `{ performed }`. Not for a player-controlled character. */
export async function livingFortificationAtInitiative(_combat, combatant) {
  try {
    if (!Array.from(combatant?.actor?.items ?? []).some((i) => i?.name === "Living Fortification")) return { performed: false };
    await loadInitiativeActionsTable();
    const found = initiativeActionItemFor(combatant.actor, undefined, "livingFortification");
    if (!found) return { performed: false };
    return await useLivingFortification(combatant, found.item, { ...ambushChatDeps(), loadEffect, sourceOf: agentSelfEffectSource });
  } catch (err) {
    console.error(`${MODULE_ID} | #3319: Living Fortification wiring failed:`, err?.message ?? err);
    return { performed: false };
  }
}
