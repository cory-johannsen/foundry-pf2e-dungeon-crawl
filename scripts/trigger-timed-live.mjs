/**
 * #3319: the Foundry-bound wiring for trigger-timed-self-effects.mjs. Two entry points, each a one-line call-through from
 * dungeon-combat.mjs: `guidedByTheStarsBeforeSave` (the module's TWO save funnels, rollNpcAbilitySaveDetailed and, #4104, rollSaveWithReactions, just before a save is rolled) and
 * `livingFortificationAtInitiative` (applyInitiativeReactions, once every initiative exists). Both never throw.
 */
import { agentSelfEffectSource, ambushChatDeps } from "./combat-leaves.mjs";
import { initiativeActionItemFor, loadInitiativeActionsTable } from "./npc-initiative-actions.mjs";
import { applyGuidedByTheStars, useLivingFortification } from "./trigger-timed-self-effects.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #4112

const MODULE_ID = "pf2e-dungeon-crawl";
const loadEffect = (uuid) => globalThis.fromUuid(uuid);

/** Guided by the Stars for `target` (the combatant about to roll `saveSlug` against an effect of `origin`). */
export async function guidedByTheStarsBeforeSave(origin, target, saveSlug, combat = null, opts = {}) {
  try {
    if (!target?.actor) return;
    await applyGuidedByTheStars(target, { combat: combat ?? target.combat ?? origin?.combat ?? globalThis.game?.combat ?? null, origin, saveSlug, loadEffect, sourceOf: agentSelfEffectSource, now: globalThis.game?.time?.worldTime, originIsHazard: opts.originIsHazard === true });
  } catch (err) {
    console.error(`${MODULE_ID} | #3319: Guided by the Stars wiring failed:`, err?.message ?? err);
  }
}

/**
 * #4112: Guided by the Stars for the creature at `token` (a placeable or a token document) about to roll `saveSlug` against `origin`, a hazard or trap ACTOR (it has no side, so
 * the hostility test is skipped). The target's combatant comes from the token's id in `combat ?? game.combat`; with no combat or no combatant for the token (a trap fired
 * outside any combat) nothing is offered. Never throws, and never stops the save.
 */
export async function guidedByTheStarsForToken(origin, who, saveSlug, combat = null) {
  try {
    const inCombat = combat ?? globalThis.game?.combat ?? null;
    await guidedByTheStarsBeforeSave(origin, combatantForTokenId(inCombat, who?.token?.id), saveSlug, inCombat, { originIsHazard: true });
  } catch (err) {
    console.error(`${MODULE_ID} | #4112: Guided by the Stars for a hazard save failed:`, err?.message ?? err);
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
