/**
 * #2162: Split Shot and Split Hex, the two `extraTargets` spellshape executors, and the ready-list facts their eligibility reads.
 * New code lives here, not in dungeon-combat.mjs (#2388): the executors take their core (the cast, outcome and damage helpers
 * that still live in dungeon-combat.mjs) as a parameter, so this module imports nothing from it.
 */
import { hasSpellSlotRemaining } from "./agent-candidates.mjs";

/** Pack text (pf2e 8.7.2, Split Hex): "reduce its rank by 2 (making it 2 ranks lower than the maximum spell rank you can cast)". */
export const SPLIT_HEX_RANK_REDUCTION = 2;

/** The highest spell rank a character can cast: ceil(level / 2) (plan #2162; the live `system.spellcasting` read is unverified live). */
export const maxSpellRank = (actor) => Math.ceil((Number(actor?.level) || 0) / 2);

/** The rank Split Hex casts at: maximum rank minus 2, never below 1 (plan #2162). */
export const splitHexRank = (actor) => Math.max(1, maxSpellRank(actor) - SPLIT_HEX_RANK_REDUCTION);

const traitsOf = (spell) => Array.from(spell?.system?.traits?.value ?? []);
const hasDurationOf = (spell) => !!String(spell?.system?.duration?.value ?? "").trim() || spell?.system?.duration?.sustained === true;

/**
 * The ready-list fields of one spell for the spell candidate builders: `{ traits: string[], hasDuration: boolean }` and, for a
 * hex only, `lowerRankCastable` (a cantrip hex always; any other hex when its base rank is no higher than the Split Hex rank
 * and a slot of that rank remains, read as `hasSpellSlotRemaining` reads the slot of a heightened spell).
 */
export function splitSpellFields(spell, entry, actor) {
  const traits = traitsOf(spell);
  const out = { traits, hasDuration: hasDurationOf(spell) };
  if (!traits.includes("hex")) return out;
  if (traits.includes("cantrip")) return { ...out, lowerRankCastable: true };
  const rank = splitHexRank(actor);
  const base = Number(spell?.system?.level?.value) || 1;
  const asRank = { id: spell.id, system: { level: spell.system?.level, location: { heightenedLevel: rank } } };
  return { ...out, lowerRankCastable: base <= rank && hasSpellSlotRemaining(asRank, entry) };
}

export async function castSplitShot() { return null; } // STUB (red capture)
export async function castSplitHex() { return null; } // STUB (red capture)
