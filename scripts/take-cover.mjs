/**
 * #3339: the Take Cover basic action for the AI. Characters hold no Take Cover item (a basic action is not an actor item), so
 * `computeSelfEffectVocabularyEntries` (combat-leaves-4.mjs) appends `takeCoverEntry(...)` to the self-effect list, a `selfEffect` candidate whose
 * `itemId` is the sentinel `TAKE_COVER_ID`, and `executeSelfEffectFeat` (combat-leaves-2.mjs) hands it to the executor registered here
 * (SELF_EFFECT_EXECUTORS; combat-leaves-2 cannot import this module, which reads the cover input from combat-leaves-3).
 *
 * The level comes from `takeCoverLevel` (take-cover-level.mjs), recomputed at execution so a stale offer spends nothing. It is baked into the
 * pack's "Effect: Cover" ChoiceSet with `selectChoice`, NOT `applyChoice`: the choices' values are objects `{ bonus, level }` and `legalChoices`
 * only interprets string or number values (the pick is derived, not the model's choice, so there is nothing to validate against a menu). pf2e's
 * own ChoiceSet takes the object as a preselection (deep equality) and mirrors it to `flags.pf2e.rulesSelections.cover`, the shape
 * `existingCoverLevel` reads. The effect carries `agentSelfEffect` + `endsWithCombat` (the combat-end sweep) and `takeCover` (take-cover-watch.mjs
 * ends it when the creature moves, attacks or falls unconscious). No dungeon-combat.mjs import.
 */
import { takeCoverLevel, takeCoverLevels, MODULE_ID, TAKE_COVER_FLAG } from "./take-cover-level.mjs";
import { selectChoice } from "./feat-effect-choices.mjs";
import { COVER_EFFECT_UUID } from "./combat-primitives.mjs";
import { barrierShieldActive, FROM_BARRIER_SHIELD_FLAG } from "./barrier-shield.mjs"; // #3984
import { SELF_EFFECT_EXECUTORS } from "./combat-leaves-2.mjs";

export const TAKE_COVER_ID = "take-cover";

const SUMMARY = Object.freeze({
  standard: "standard cover (+2 circumstance bonus to AC, to Reflex saves against area effects and to Stealth)",
  greater: "greater cover (+4 circumstance bonus to AC, to Reflex saves against area effects and to Stealth)",
  "greater-prone": "standard cover (+2 circumstance bonus to AC against every attack) and greater cover against ranged attacks while prone (+4 against them)",
});

/** The creature's combat: its combatant's, else the active one (live: `Actor#combatant` is the first combatant of the active combat). */
function combatOf(actor) {
  return actor?.combatant?.combat ?? globalThis.game?.combat ?? null;
}

/** The vocabulary entry for Take Cover, or null (no action left, not a creature in this combat, or not eligible). `combat` defaults to the actor's. */
export function takeCoverEntry(actor, actionsRemaining, combat = combatOf(actor)) {
  if (!(actionsRemaining >= 1)) return null;
  const level = takeCoverLevel(actor, combat);
  if (!level) return null;
  return {
    itemId: TAKE_COVER_ID,
    slug: "take-cover",
    name: "Take Cover",
    cost: 1,
    replacesStance: null,
    traits: [],
    level,
    effectSummary: SUMMARY[level],
    durationLabel: "until it moves, attacks or falls unconscious",
    frequencyLabel: null,
  };
}

/**
 * The creation data for a Take Cover effect: `effectSource` (the pack's Effect: Cover, `toObject()`) with the ChoiceSet baked to the choice whose
 * level is `level`, flagged for the sweep and the watch. Null when the pack effect has no `cover` ChoiceSet or no such level (a drifted pack).
 */
export function buildTakeCoverSource(effectSource, level, { actorUuid = null, tokenUuid = null, group = null, fromBarrier = false } = {}) {
  const rules = effectSource?.system?.rules ?? [];
  const index = rules.findIndex((r) => r?.key === "ChoiceSet" && r.flag === "cover");
  const value = index >= 0 && Array.isArray(rules[index].choices) ? rules[index].choices.find((c) => c?.value?.level === level)?.value : null;
  if (!value) return null;
  const baked = selectChoice(effectSource, index, structuredClone(value));
  if (!baked) return null;
  const { _id, ...source } = baked;
  return {
    ...source,
    _stats: { ...source._stats, compendiumSource: COVER_EFFECT_UUID },
    system: { ...source.system, context: { origin: { actor: actorUuid, token: tokenUuid, item: null, spellcasting: null, rollOptions: [] }, target: null, roll: null } },
    flags: { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], agentSelfEffect: true, endsWithCombat: true, [TAKE_COVER_FLAG]: { level, group }, ...(fromBarrier ? { [FROM_BARRIER_SHIELD_FLAG]: true } : {}) } },
  };
}

/** Take Cover for `combatant`: re-derives the level, creates the one effect. `{ performed, attacks }`; nothing is spent on a stale offer. */
export async function executeTakeCover(combatant, _candidate = {}) {
  const actor = combatant?.actor;
  const combat = combatant?.combat ?? combatant?.parent ?? combatOf(actor);
  const level = takeCoverLevel(actor, combat);
  if (!level) return { performed: false };
  let effect;
  try {
    effect = await globalThis.fromUuid?.(COVER_EFFECT_UUID);
  } catch {
    return { performed: false };
  }
  if (typeof effect?.toObject !== "function") return { performed: false };
  // A prone creature gets two effects (takeCoverLevels), tagged with one group id so the watch and the refusal see them as one Take Cover.
  const group = `tc-${globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 10)}`;
  // #3984: the cover is tagged (and goes with the Barrier Shield) only when the barrier is the one reason Take Cover was possible: standard cover, and nothing else would have allowed it.
  const fromBarrier = barrierShieldActive(actor) && takeCoverLevel(actor, combat, { ignoreBarrier: true }) === null;
  const sources = takeCoverLevels(level).map((l) => buildTakeCoverSource(effect.toObject(), l, { actorUuid: actor.uuid ?? null, tokenUuid: combatant.token?.uuid ?? null, group, fromBarrier }));
  if (!sources.length || sources.some((src) => !src)) return { performed: false };
  try {
    await actor.createEmbeddedDocuments("Item", sources);
  } catch (err) {
    console.error(`${MODULE_ID} | #3339: Take Cover's effect could not be created:`, err?.message ?? err);
    return { performed: false };
  }
  return { performed: true, attacks: 0, effectName: "Take Cover" };
}

SELF_EFFECT_EXECUTORS.set(TAKE_COVER_ID, executeTakeCover);
