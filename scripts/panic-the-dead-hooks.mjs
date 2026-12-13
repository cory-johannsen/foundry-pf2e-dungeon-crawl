/**
 * #2590: the Foundry side of Panic the Dead (panic-the-dead.mjs holds the rules): the chat-card hook for a player's cast and the AI save seam,
 * each with the real lookups injected. Imports the combat leaf modules, never dungeon-combat.mjs (which imports this).
 */
import { applyPanicForSave, applyPanicTheDead, handlePanicSaveMessage } from "./panic-the-dead.mjs";
import { isActiveGmClient, findCombatantByTokenId, whisperGmContent } from "./combat-primitives.mjs";
import { recordManeuverRiderExpiry } from "./combat-leaves.mjs";

const note = async (text) => {
  const esc = (v) => foundry.utils.escapeHTML?.(String(v)) ?? String(v);
  await whisperGmContent(`<p><strong>Panic the Dead:</strong> ${esc(text)}</p>`);
};
const applyDeps = { recordExpiry: recordManeuverRiderExpiry, note };
const apply = (rider, ctx) => applyPanicTheDead(rider, ctx, applyDeps);
const combatantOfActor = (combat, actor) => Array.from(combat?.combatants ?? []).find((c) => c.actor === actor || (actor?.id && c.actor?.id === actor.id)) ?? null;
const handled = new Set();

/** createChatMessage: a player's Heal cast whose target failed its Fortitude save. `isModuleRolling` is dungeon-combat's isModuleRollingSave
 * (the AI's own saves are handled at its seam). Active GM only; never throws. */
export function onPanicSaveMessage(message, isModuleRolling) {
  return handlePanicSaveMessage(message, {
    isActiveGm: isActiveGmClient,
    isModuleRolling,
    findCombatant: findCombatantByTokenId,
    resolveActor: (uuid) => (uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null),
    casterCombatant: combatantOfActor,
    apply,
    driftNote: note,
    handled,
  });
}

/** The AI's own Heal cast, from rollSaveWithReactions with the final (reaction-adjusted) outcome. Active GM only; never throws. */
export async function panicAfterAiSave(combat, caster, target, spell, outcome) {
  if (!spell || spell.slug !== "heal" || !isActiveGmClient()) return;
  await applyPanicForSave(
    { combat: combat ?? caster?.combat ?? null, casterActor: caster?.actor, casterCombatant: caster, target, spellSlug: spell.slug, outcome },
    { apply, driftNote: note },
  );
}
