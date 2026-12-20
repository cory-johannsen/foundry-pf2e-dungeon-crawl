/**
 * #2169: Two-Element Infusion (kineticist level 6 infusion, free action; pf2e 8.7.2 pack text, pinned by the description hash):
 * "If the next action you use is an Elemental Blast, choose two of your kinetic elements instead of one. The blast gains the traits
 * of both elements and uses the highest range and damage die among the two elements. Half the blast's damage is the damage type of
 * one element, and the other half is the damage type of the other element. If the total damage is an odd number, you choose which
 * element deals the higher damage. Determine the damage amounts before altering the amount due to halving, doubling, resistances,
 * weaknesses, and other calculations. If either element can deal more than one type of damage, you can still choose which damage
 * type to use. You gain any added effects of both elements, such as their critical blast junction effects."
 * This file holds the pinned text and the pure rules only (kinetic-state.mjs imports it for the audit row, so it must not import
 * elemental-blast.mjs, which imports kinetic-state.mjs); the vocabulary entries and the executors are in two-element-blast.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

export const TWO_ELEMENT_INFUSION_SLUG = "two-element-infusion";
// The system config's `range` is a number (schema shape) or `{ max }` (live shape, as elemental-blast.mjs reads it).
const configRangeMax = (r) => (Number.isFinite(r) ? r : Number.isFinite(r?.max) ? r.max : null);

export const TWO_ELEMENT_INFUSION_HASH = "1c408053e12f17";

/** True when `description` is exactly the reviewed pf2e 8.7.2 text (the hash is the pin). */
export function isReviewedTwoElementInfusion(description) {
  if (typeof description !== "string" || !description) return false;
  return descriptionHash(description) === TWO_ELEMENT_INFUSION_HASH;
}

/**
 * The combined blast of two ready configs: "the highest range and damage die among the two elements". The attack and the base
 * damage come from the config with the larger die (the first on a tie), so the dice and range of the blast are the higher ones.
 * `rangeMax` is the larger range, null when either is unreadable (the pair is then not offered).
 */
export function combineConfigs(a, b) {
  const faces = (c) => Number(c?.dieFaces) || 0;
  const best = faces(b) > faces(a) ? b : a;
  const ra = configRangeMax(a?.range);
  const rb = configRangeMax(b?.range);
  return {
    elements: [a?.element, b?.element],
    dieFaces: Math.max(faces(a), faces(b)),
    rangeMax: ra === null || rb === null ? null : Math.max(ra, rb),
    attackConfig: best,
    damageConfig: best,
  };
}

/**
 * "Half the blast's damage is the damage type of one element, and the other half is the other's. If the total damage is an odd
 * number, you choose which element deals the higher damage." `higherIndex` (0 or 1) is that choice; parts sum to `total`.
 */
export function splitTotal(total, higherIndex) {
  const t = Math.max(0, Math.trunc(Number(total) || 0));
  const high = Math.ceil(t / 2);
  const low = t - high;
  return higherIndex === 1 ? [low, high] : [high, low];
}

/** The multi-instance `DamageRoll` formula `"(a)[t1],(b)[t2]"` (confirmed live elsewhere, `breath-multi-damage.mjs`); a part of 0 is omitted. */
export function splitFormula(parts, types) {
  return parts.map((n, i) => (n > 0 ? `(${n})[${types[i]}]` : null)).filter(Boolean).join(",");
}

/**
 * The pending record the free action sets (`setAtAction`: the 1-based ordinal of the action that set it this turn, as the
 * spellshape record's): "If the next action you use is an Elemental Blast".
 */
export function pendingInfusionRecord(candidate, turnState, maxActions = 3) {
  return { slug: candidate?.slug ?? TWO_ELEMENT_INFUSION_SLUG, setAtAction: maxActions - (turnState?.actionsRemaining ?? maxActions) + 1 };
}
