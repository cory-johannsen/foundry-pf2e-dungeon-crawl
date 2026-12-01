/**
 * #1327: player-rolled initiative -- pure helpers and the chat prompt.
 *
 * A party combatant whose actor has a connected, non-GM owning player waits
 * for that player to roll; everyone else autorolls at combat creation
 * (dungeon-combat.mjs's startCombat). Foundry-free apart from
 * `defaultOwnerOnline` (reads game.users) and `postInitiativePrompt`.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

/** `{ waiting, autoroll }`: a combatant waits iff the run is not GM-less, its
 * actor is a party member and `ownerOnline(actor)` holds. Order preserved. */
export function partitionInitiativeRollers(combatants, { partyIds, isGmLess, ownerOnline }) {
  const waiting = [];
  const autoroll = [];
  for (const c of combatants) {
    const waits = !isGmLess && partyIds.has(c.actor?.id) && !!ownerOnline(c.actor);
    (waits ? waiting : autoroll).push(c);
  }
  return { waiting, autoroll };
}

/** The flagged waiter ids that still exist in the combat without an
 * initiative (`initiative: 0` counts as rolled; a deleted combatant no longer
 * counts as pending). */
export function pendingInitiativeIds(flagIds, combatants) {
  const byId = new Map();
  for (const c of combatants ?? []) byId.set(c.id, c);
  return (flagIds ?? []).filter((id) => byId.has(id) && byId.get(id).initiative == null);
}

/** True when some active, non-GM user owns `actor`. */
export function defaultOwnerOnline(actor) {
  return !!game.users?.some(
    (u) => u.active && !u.isGM && actor?.testUserPermission?.(u, "OWNER"),
  );
}

/** Same shape as reactionConfirmActionFor/retreatCardActionFor. */
export function initiativePromptActionFor(message, { isGM = false } = {}) {
  const card = message?.flags?.[MODULE_ID]?.initiativePrompt;
  if (!card?.combatId) return null;
  return { combatId: card.combatId, enabled: !!isGM };
}

/** One public chat prompt naming who must roll, with a GM "Start now" button. */
export async function postInitiativePrompt(combat, waiting, sneakerIds = new Set()) {
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const names = waiting
    .map((c) =>
      sneakerIds.has(c.id)
        ? game.i18n.format("PF2EDC.Dungeon.Combat.InitiativeStealthName", { name: c.name })
        : c.name,
    )
    .join(", ");
  const text = game.i18n.format("PF2EDC.Dungeon.Combat.InitiativePrompt", { names });
  const label = game.i18n.localize("PF2EDC.Dungeon.Combat.InitiativeStartNow");
  await ChatMessage.create({
    content: `<p>${esc(text)}</p><button type="button" data-pf2edc-start-now>${esc(label)}</button>`,
    flags: { [MODULE_ID]: { initiativePrompt: { combatId: combat.id } } },
  });
}
