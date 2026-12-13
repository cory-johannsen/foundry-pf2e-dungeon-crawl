/**
 * #960: save- and condition-triggered NPC reactions -- the pure half. No
 * Foundry API surface: dungeon-combat.mjs owns the roll, the collectors and
 * the chat output and calls in here for "does this reaction apply to this
 * save", "what outcome does it leave" and "is this condition harmful".
 *
 * Every row was checked against the compendium item text (pf2e 8.5.0,
 * Monster Core 1-2, Bestiary 1):
 *   - Golden Luck (gold dragon): "fails a saving throw" -> "improves its
 *     result by one degree of success, turning a failure into a success or a
 *     critical failure into a normal failure"; recharge 1d4 rounds.
 *   - Reality Twist (pleroma): "critically fails a saving throw" -> "The
 *     critical failure becomes a normal failure."
 *   - Abrogation of Consequences (Hellbound attorney): "rolls a success or
 *     critical failure on a saving throw against a linguistic effect" ->
 *     success becomes critical success, critical failure a normal failure.
 *   - Cat's Luck (catfolk pouncer, fortune, once per day): "fails or
 *     critically fails a Reflex saving throw" -> "Reroll that saving throw
 *     and take the better result."
 *   - Shift Fate (norn, occult): "A creature within 120 feet attempts a
 *     saving throw" -> "rolls the saving throw twice, and then the norn
 *     decides which result applies" (lower = misfortune, higher = fortune).
 *   - Distracting Frolic (caligni dancer, fortune): "An ally within 10 feet
 *     rolls a saving throw against a mental or illusion effect" -> "roll the
 *     save twice and take the better result".
 *   - Free Mind (yamah, mental): "An ally attempts a saving throw against an
 *     effect that has the mental trait" -> "+4 status bonus to the saving
 *     throw. If the ally rolls a success, they get a critical success
 *     instead."
 *   - Slough Skin (benthic worm, once per day): "would be affected by a
 *     condition or adverse effect" -> negates it; "artifacts, deities, or a
 *     similarly powerful source can't be avoided".
 */

import { degreeOfSuccess } from "./npc-reactions.mjs";
import { spellSaveReactionApplies, runSpellSaveReaction } from "./npc-reactions-spells.mjs";
import { rollCounteract } from "./counteract.mjs";
import { gritBonus } from "./grit-and-tenacity.mjs"; // #2289

const ORDER = ["criticalFailure", "failure", "success", "criticalSuccess"];

export const isFailureOutcome = (outcome) => outcome === "failure" || outcome === "criticalFailure";

export function improveOneDegree(outcome) {
  const index = ORDER.indexOf(outcome);
  return index < 0 || index === ORDER.length - 1 ? outcome : ORDER[index + 1];
}

/** PF2e's degree of success (the same arithmetic #931 uses, including the
 * natural-20 / natural-1 step). Argument order `(total, dc, natural)`. */
export function degreeFor(total, dc, natural = null) {
  return degreeOfSuccess(total, dc, natural);
}

/** The higher-total of two rolls (ties keep `a`). */
export function better(a, b) {
  return a.total >= b.total ? a : b;
}

/** The lower-total of two rolls (ties keep `a`). */
export function worse(a, b) {
  return a.total <= b.total ? a : b;
}

/** A roll's degree: its own `outcome` when it has one (the system's value,
 * which carries rule-element adjustments), else recomputed. */
function outcomeOfRoll(roll, dc) {
  if (roll?.outcome) return roll.outcome;
  return degreeFor(Number(roll?.total), Number(dc), roll?.natural ?? null);
}

/** Roll-option / trait strings reduced to plain trait slugs
 * (`item:trait:mental` -> `mental`; `damaging-effect` and the like pass
 * through, harmlessly). */
export function saveTraits(values) {
  const out = new Set();
  for (const value of values ?? []) {
    const text = String(value ?? "").toLowerCase();
    if (!text) continue;
    out.add(text.startsWith("item:trait:") ? text.slice("item:trait:".length) : text);
  }
  return [...out];
}

const hasTrait = (event, ...wanted) => {
  const traits = saveTraits(event?.traits);
  return wanted.some((t) => traits.includes(t));
};

/** Conditions that count as harmful for Slough Skin ("would be affected by a
 * condition or adverse effect"). Excludes dying/wounded (derived from damage,
 * not an effect applied to the creature), and the neutral/positive ones. */
export const HARMFUL_CONDITIONS = Object.freeze(
  new Set([
    "blinded",
    "clumsy",
    "confused",
    "controlled",
    "dazzled",
    "deafened",
    "doomed",
    "drained",
    "enfeebled",
    "fascinated",
    "fatigued",
    "fleeing",
    "frightened",
    "grabbed",
    "immobilized",
    "off-guard",
    "paralyzed",
    "petrified",
    "prone",
    "restrained",
    "sickened",
    "slowed",
    "stunned",
    "stupefied",
    "unconscious",
  ]),
);

export const isHarmfulCondition = (slug) => HARMFUL_CONDITIONS.has(String(slug ?? "").toLowerCase());

/** Free Mind's result: +4 status bonus recomputed against the DC, and a
 * success (as rolled with the bonus) becomes a critical success. */
export function freeMindOutcome(event) {
  const total = Number(event?.total) + 4;
  const dc = Number(event?.dc);
  if (!Number.isFinite(total) || !Number.isFinite(dc)) return event?.outcome ?? null;
  const degree = degreeFor(total, dc, event.natural ?? null);
  const result = degree === "success" ? "criticalSuccess" : degree;
  // A bonus never lowers the result the creature already rolled.
  return ORDER.indexOf(result) >= ORDER.indexOf(event.outcome) ? result : event.outcome;
}

/**
 * Whether the reaction's own trigger clause holds for this save. `event` is
 * `{ outcome, total, dc, natural, saveSlug, traits }`. This is the single
 * eligibility test for the collector AND the defense in depth the adjust
 * functions repeat.
 */
export function saveReactionApplies(defId, event, item = null) {
  const outcome = event?.outcome;
  if (!outcome) return false;
  switch (defId) {
    case "golden-luck":
      return isFailureOutcome(outcome);
    case "reality-twist":
      return outcome === "criticalFailure";
    case "abrogation-of-consequences":
      return hasTrait(event, "linguistic") && (outcome === "success" || outcome === "criticalFailure");
    case "cats-luck":
      return event.saveSlug === "reflex" && isFailureOutcome(outcome);
    case "grit-and-tenacity": // #2289
      return (event.saveSlug === "fortitude" || event.saveSlug === "will") && isFailureOutcome(outcome);
    case "shift-fate":
      return true;
    case "distracting-frolic":
      return hasTrait(event, "mental", "illusion");
    case "free-mind":
      return hasTrait(event, "mental") && freeMindOutcome(event) !== outcome;
    case "capture-spell": // #1021
    case "reflect-spell":
      return spellSaveReactionApplies(defId, event, item);
    default:
      return false;
  }
}

/** Defense in depth: an adjust never improves an outcome its trigger does
 * not cover, whatever the caller checked. */
export function adjustGoldenLuck(event) {
  if (!isFailureOutcome(event.outcome)) return { outcome: event.outcome, note: null };
  return { outcome: improveOneDegree(event.outcome), note: "Golden Luck improves the result by one degree." };
}

export function adjustRealityTwist(event) {
  if (event.outcome !== "criticalFailure") return { outcome: event.outcome, note: null };
  return { outcome: "failure", note: "Reality Twist softens the critical failure." };
}

export function adjustAbrogation(event) {
  if (!hasTrait(event, "linguistic")) return null;
  if (event.outcome === "success") return { outcome: "criticalSuccess", note: "Abrogation of Consequences improves the success." };
  if (event.outcome === "criticalFailure") return { outcome: "failure", note: "Abrogation of Consequences softens the critical failure." };
  return { outcome: event.outcome, note: null };
}

/** Cat's Luck: `rolls.reroll` is `{ total, natural?, outcome? }`. Keeps the
 * better DEGREE (ties by total; a tie keeps the original). */
export function adjustCatsLuck(event, rolls) {
  if (event.saveSlug !== "reflex" || !isFailureOutcome(event.outcome) || !rolls?.reroll) return null;
  const rerollOutcome = outcomeOfRoll(rolls.reroll, event.dc);
  const rerollIndex = ORDER.indexOf(rerollOutcome);
  const originalIndex = ORDER.indexOf(event.outcome);
  const takeReroll =
    rerollIndex > originalIndex || (rerollIndex === originalIndex && Number(rolls.reroll.total) > Number(event.total ?? -Infinity));
  return {
    outcome: takeReroll ? rerollOutcome : event.outcome,
    newRoll: rolls.reroll,
    note: takeReroll ? "Cat's Luck rerolls and takes the better result." : "Cat's Luck rerolls; the original result was no worse.",
  };
}

/** #2289: Grit and Tenacity: `rolls.reroll` is `{ total, natural?, outcome? }`, made with the +2 circumstance bonus. The SECOND result is
 * used unconditionally (even a worse degree): that is the feat's text, not a choice. */
export function adjustGritAndTenacity(event, rolls) {
  if (!saveReactionApplies("grit-and-tenacity", event) || !rolls?.reroll) return null;
  const outcome = outcomeOfRoll(rolls.reroll, event.dc);
  const shown = (n) => (Number.isFinite(Number(n)) && n !== null ? Number(n) : "?");
  return {
    outcome,
    newRoll: rolls.reroll,
    note: `Grit and Tenacity: rerolled with +2 (${shown(event.total)} -> ${shown(rolls.reroll.total)}); the second result is used.`,
  };
}

/** Shift Fate: the norn picks the lower roll against an opponent of hers,
 * the higher for an ally. `rolls` is `{ first, second }`. */
export function adjustShiftFate(event, rolls) {
  const chosen = event.saverIsAllyOfReactor ? better(rolls.first, rolls.second) : worse(rolls.first, rolls.second);
  const outcome = chosen === rolls.first && !chosen.outcome ? event.outcome : outcomeOfRoll(chosen, event.dc);
  return {
    chosen,
    outcome,
    note: event.saverIsAllyOfReactor ? "Shift Fate: fortune, the higher roll applies." : "Shift Fate: misfortune, the lower roll applies.",
  };
}

export function adjustDistractingFrolic(event, rolls) {
  if (!hasTrait(event, "mental", "illusion")) return null;
  const chosen = better(rolls.first, rolls.second);
  const outcome = chosen === rolls.first && !chosen.outcome ? event.outcome : outcomeOfRoll(chosen, event.dc);
  return { chosen, outcome, note: "Distracting Frolic lets the ally take the better roll." };
}

export function adjustFreeMind(event) {
  if (!hasTrait(event, "mental")) return null;
  return { outcome: freeMindOutcome(event), note: "Free Mind grants a +4 status bonus." };
}

/** Which defs need a second roll before they can adjust. */
export const REROLL_DEF_IDS = Object.freeze(new Set(["cats-luck", "shift-fate", "distracting-frolic", "grit-and-tenacity"]));

/**
 * Runs one chosen save reaction. `deps.reroll()` (only called for the defs
 * in REROLL_DEF_IDS) rolls the save again and returns `{ total, natural,
 * outcome }`, or null when it cannot. Returns `{ outcome, note, newRoll? }`
 * -- `outcome` is what the caller must now use -- or null when the reaction
 * could not be carried out (the original outcome stands and the reaction is
 * not spent).
 */
export async function runSaveReaction(defId, event, deps = {}) {
  const first = { total: event.total, natural: event.natural ?? null, outcome: event.outcome };
  if (defId === "golden-luck") return adjustGoldenLuck(event);
  if (defId === "reality-twist") return adjustRealityTwist(event);
  if (defId === "abrogation-of-consequences") return adjustAbrogation(event);
  if (defId === "free-mind") return adjustFreeMind(event);
  if (defId === "capture-spell" || defId === "reflect-spell") {
    return runSpellSaveReaction(defId, event, { item: deps.item, actor: deps.actor, rollCounteract, rng: deps.rng });
  }
  if (REROLL_DEF_IDS.has(defId)) {
    // #2289: Grit and Tenacity's reroll carries the row's +2 circumstance bonus; the others roll plainly.
    const second = await deps.reroll?.(defId === "grit-and-tenacity" ? gritBonus(deps.rerollBonus) : undefined);
    if (!second) return null;
    if (defId === "grit-and-tenacity") return adjustGritAndTenacity(event, { reroll: second });
    if (defId === "cats-luck") return adjustCatsLuck(event, { reroll: second });
    if (defId === "shift-fate") return adjustShiftFate(event, { first, second });
    return adjustDistractingFrolic(event, { first, second });
  }
  return null;
}
