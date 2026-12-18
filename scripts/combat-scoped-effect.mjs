/**
 * #2878: which module effects end with the encounter. cleanupAgentSelfEffectsPass (combat-leaves-3.mjs) removes an
 * `agentSelfEffect` at combat end only when it is unlimited, a token mark, removed-from-play, or flagged `endsWithCombat`.
 * A duration stated in ROUNDS ("for 1 round", "until the end of your next turn", 2d4 rounds) is encounter time in PF2e; out of
 * combat it would run on the world clock (1 round = 6 seconds), which this module never advances, so the effect would outlive the
 * fight. A duration in minutes / hours / days is world time and persists, and the system's own `encounter` unit ends itself.
 * Sources with a fixed duration set the flag by hand; sources whose duration comes from a pack effect or a reviewed table use this.
 * Pure: no Foundry globals, no imports.
 */
const MODULE_ID = "pf2e-dungeon-crawl";

/** Whether `duration` (an effect's `system.duration`) is a combat-scoped one: a number of rounds, not sustained. */
export function isCombatScopedDuration(duration) {
  return duration?.unit === "rounds" && duration?.sustained !== true;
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
