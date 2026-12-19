/**
 * #2878: which module effects end with the encounter. cleanupAgentSelfEffectsPass (combat-leaves-3.mjs) removes an
 * `agentSelfEffect` at combat end only when it is unlimited, a token mark, removed-from-play, or flagged `endsWithCombat`.
 * PF2e has no "the encounter ended, so its effects end" rule: pf2e's calculateRemainingDuration (pf2e.mjs 8.7.2, ~47412-47435)
 * expires an effect when `start + value * unit - worldTime <= 0`; only at exactly 0 with a combatant does the initiative-based
 * `expiry` ("turn-start" / "turn-end") decide. This module never advances the world clock, so an effect that counts rounds with a
 * turn-start / turn-end expiry ("until the start of your next turn") is never reached out of combat and outlives the fight.
 * That is the combat-scoped shape. Not flagged: an expiry of null or "round-end" (expires by world time), minutes / hours / days
 * (world time whatever the expiry), `unlimited` (already swept) and the system's own `encounter` unit (pf2e ends it).
 * Sources with a fixed duration set the flag by hand; sources whose duration comes from a pack effect or a reviewed table use this.
 * Pure: no Foundry globals, no imports.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

/** Whether `duration` (an effect's `system.duration`) is combat-scoped: rounds with an initiative-based expiry, not sustained. */
export function isCombatScopedDuration(duration) {
  return duration?.unit === "rounds" && (duration?.expiry === "turn-start" || duration?.expiry === "turn-end") && duration?.sustained !== true;
}

/**
 * `source` (an effect's creation data) with `flags[MODULE_ID].endsWithCombat = true` when it is agent-tagged and its own duration is
 * combat-scoped; every other source is returned unchanged. Existing flags are kept.
 */
export function withEndsWithCombat(source) {
  if (source?.flags?.[MODULE_ID]?.agentSelfEffect !== true) return source;
  if (!isCombatScopedDuration(source.system?.duration)) return source;
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags[MODULE_ID], endsWithCombat: true } } };
}

/**
 * #2905: the same flag for a module-built effect that is NOT tagged `agentSelfEffect` (a Called Shot, a Feint, an NPC ability penalty on
 * a target: their consumers read the tag to mean "the AI's own self effect", so it is not added). `source` gets
 * `flags[MODULE_ID].endsWithCombat = true` when its own duration is combat-scoped; a persistent shape (minutes / hours / days, a null or
 * round-end expiry, unlimited, encounter) is returned unchanged. Existing flags are kept. The sweep reads the flag through
 * `endsWithCombatOnly` below.
 */
export function withModuleEndsWithCombat(source) {
  if (!isCombatScopedDuration(source?.system?.duration)) return source;
  return { ...source, flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], endsWithCombat: true } } };
}

/** #2905: whether a live effect is an UNTAGGED module effect the combat-end sweep removes: it carries this module's `endsWithCombat` flag
 * (only `withEndsWithCombat` / `withModuleEndsWithCombat` / a hand-set flag write it) and is not agent-tagged (the agent-tagged branch of
 * the sweep owns those, with its curse exemption). A PC's own, a GM's or a pack-granted effect never has the module flag. */
export function endsWithCombatOnly(effect) {
  const flags = effect?.flags?.[MODULE_ID];
  return flags?.endsWithCombat === true && flags?.agentSelfEffect !== true;
}
