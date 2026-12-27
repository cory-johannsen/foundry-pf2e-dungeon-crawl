/**
 * #3337: the facts of the turn's most recent Cast a Spell that Energy Ward and Bespell Strikes read, and the `restrictChoices` context
 * derived from them. Pure and import-free (agent-candidates.mjs, multi-pick-choices.mjs and feat-effect-choices.mjs all use it).
 *
 * The one source is the turn state's `lastAction.spellCast` (agent-feature-state.mjs `markLastActionSpellCast`, #3335): present only on the
 * record of a resolved Cast a Spell and replaced by every later action, so it always means "the most recent action was that cast". It
 * carries `cantrip` (true / false / null unknown), `rank` (the rank cast at, null unknown) and (#3337) `types`, the damage types the cast
 * spell could deal (omitted when it deals none or cannot be read). The older chat-card flag `lastSpellCast` (Arcane Cascade, #2225) is
 * NOT read here: it is only rewritten by a spell that has a damage type, so it can name an earlier spell than the most recent cast.
 */

/** The eight energy types of the pack texts (Energy Ward, Energy Ablation): acid, cold, electricity, fire, force, sonic, vitality, void. */
export const ENERGY_TYPES = Object.freeze(["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"]);

/** `{cantrip, rank, types}` of the most recent cast on `turnState`, or null when the last action was not a resolved cast. An unreadable value reads as unknown (null / `[]`). */
export function lastCastFacts(turnState) {
  const stamp = turnState?.lastAction?.spellCast;
  if (!stamp || typeof stamp !== "object") return null;
  const types = Array.isArray(stamp.types) ? stamp.types.filter((t) => typeof t === "string" && t) : [];
  return { cantrip: typeof stamp.cantrip === "boolean" ? stamp.cantrip : null, rank: Number.isFinite(stamp.rank) ? stamp.rank : null, types };
}

/** Whether the cast spell could deal at least one energy type ("a non-cantrip spell that dealt energy damage"). */
export const dealtEnergy = (facts) => (facts?.types ?? []).some((t) => ENERGY_TYPES.includes(t));

/**
 * Bespell Strikes: "If the spell dealt a different type of damage, the Strike deals this type of damage instead (or one type of your choice
 * if the spell could deal multiple types of damage)": the spell's own types without force when it has another one, else force (also when the
 * spell dealt no damage: the extra 1d6 is force). Unlike Arcane Cascade (#2225), force is NOT kept beside a different type.
 */
export function insteadTypes(facts) {
  const types = [...new Set(facts?.types ?? [])];
  const other = types.filter((t) => t !== "force");
  return other.length ? other : ["force"];
}

/** The gate of an allow-list entry against the last cast: `requiresLastActionCast` (+ `nonCantrip`: a spell known not to be a cantrip, + `dealtEnergy`). An entry with no cast gate always holds. */
export function lastCastGateHolds(config, turnState) {
  if (!config?.requiresLastActionCast) return true;
  const facts = lastCastFacts(turnState);
  if (!facts) return false;
  if (config.nonCantrip && facts.cantrip !== false) return false;
  if (config.dealtEnergy && !dealtEnergy(facts)) return false;
  return true;
}

/**
 * The extra `restrictChoices` context for `config.choicesFrom` "castRank" (Energy Ward: `castRank`, the rank the ChoiceSet is fixed to) or
 * "castInstead" (Bespell Strikes: `insteadTypes`); `{}` for any other entry, and for a missing or unreadable stamp (nothing is then offered).
 */
export function castDerivedCtx(config, turnState) {
  if (config?.choicesFrom !== "castRank" && config?.choicesFrom !== "castInstead") return {};
  const facts = lastCastFacts(turnState);
  if (!facts) return {};
  if (config.choicesFrom === "castRank") return facts.rank !== null && facts.rank >= 1 ? { castRank: facts.rank } : {};
  return { insteadTypes: insteadTypes(facts) };
}
