/**
 * #2368: the two small questions the last-action Blood Drains ask of the world. Pure; no Foundry imports.
 *
 * `hasBlood(actor)`: the Giant Bloodseeker's Blood Drain needs "a target with blood". No rule defines that set, so the module reads
 * it from the rules' own gloss (Bloodsense: "creatures ... that have blood (this includes most creatures that aren't immune to
 * bleed)"; Boil Blood: "a nonliving creature with blood (such as a vampire)"): a target has blood unless it is immune to bleed.
 * The immunity is read the way the system reads one: `actor.attributes.immunities` is an Array of pf2e `Immunity` objects and an
 * Immunity answers `test(rollOptionSet)` (its type's predicate minus its exceptions'), so the question is asked of the roll options
 * bleed damage carries. A plain { type, exceptions } row (the compendium shape) is read with the same rules. Traits do not decide it:
 * the pack already gives the bleed immunity to the undead that lack blood (Migration 0.954 leaves vampires out). Unreadable: no blood.
 */
import { lastActionSatisfies } from "./npc-strike-shapes.mjs";

/**
 * OWNER APPROVAL NEEDED: "has blood" = "is not immune to bleed" is the module's reading (the rules' Bloodsense wording), not a rule
 * that defines the set. These are the roll options a bleed damage roll carries (the system's own `damage`, `damage:type:bleed`,
 * `damage:category:physical`); an immunity that tests true against them means no blood.
 */
export const BLEED_ROLL_OPTIONS = Object.freeze(["damage", "damage:type:bleed", "damage:category:physical"]);

/** The immunity types whose pf2e predicate (IWR#describe) matches bleed damage's roll options, for a plain row with no `test`. */
const BLEED_COVERING_TYPES = Object.freeze(["bleed", "object-immunities", "all-damage", "physical"]);
const typeOf = (x) => (typeof x === "string" ? x : x?.type);
const covers = (type) => BLEED_COVERING_TYPES.includes(type);

/** One immunity row: true / false, or null when it cannot be read. */
function immuneToBleed(row, options) {
  if (!row || typeof row !== "object") return null;
  if (typeof row.test === "function") return row.test(options) === true; // the live Immunity: the system's own predicate
  if (typeof row.type !== "string") return null;
  const exceptions = Array.isArray(row.exceptions) ? row.exceptions : [];
  return covers(row.type) && !exceptions.some((e) => covers(typeOf(e)));
}

/** True when `actor` is readable and has no immunity that covers bleed damage; false otherwise (fail closed). */
export function hasBlood(actor) {
  const list = actor?.attributes?.immunities ?? actor?.system?.attributes?.immunities;
  if (!Array.isArray(list)) return false;
  const options = new Set(BLEED_ROLL_OPTIONS);
  for (const row of list) {
    let immune = null;
    try {
      immune = immuneToBleed(row, options);
    } catch {
      immune = null;
    }
    if (immune !== false) return false; // immune, or unreadable
  }
  return true;
}

/**
 * The creature a turn state's `lastAction` record says the user's previous action was a SUCCESSFUL Strike with `limb` against
 * (#978's record, written by `recordLastAction`), else null: a miss, another limb, a non-Strike action, a stale or missing record.
 * `limb` is compared as `lastStrikeLimb` does (hyphens to spaces), so the Strike action's slug `feeding-tendril` matches
 * "feeding tendril". A Blood Drain is not a Strike, so a record it leaves behind never satisfies this (it cannot chain).
 * #2795: with `damaged` ("a fangs Strike that damaged the target") the record must also say the Strike dealt damage (`strike.dealtDamage`).
 */
export function lastStrikeTargetId(lastAction, limb, { damaged = false } = {}) {
  const needs = [{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: limb }, ...(damaged === true ? [{ type: "lastActionDealtDamage" }] : [])];
  if (!lastActionSatisfies(lastAction, needs)) return null;
  return lastAction.strike.targetId ?? null;
}
