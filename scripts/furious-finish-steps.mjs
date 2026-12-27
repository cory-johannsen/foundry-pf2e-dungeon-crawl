/**
 * #3318: the three sequence steps Furious Finish needs, bound to the actor by dungeon-combat's sequence executors:
 *  - `selfEffect { valueFrom: "rageRounds" }`: applies the feat's own effect (its one `bonus` ChoiceSet baked to the rounds left
 *    in Rage, read now from the live Rage effect); records the created effect's id for `endEffect { applied: true }`.
 *    A result flagged `silent` is bookkeeping, not an action: the runner does not count it as the sequence having happened.
 *  - `endEffect { slug | applied, always? }`: removes the actor's effect with that slug, or the one `selfEffect` made.
 *  - `applyConditionUntilRest { slug: "fatigued" }`: the module's existing indefinite Fatigued (timed-fatigued.mjs, #2703),
 *    which stays until a rest removes it, like the Fatigued every other rage leaves behind.
 * Collaborators come in by injection (the module never imports the combat leaves): `loadEffect(uuid)` and
 * `sourceOf(combatant, item, effect)` (agentSelfEffectSource).
 */

import { rageRoundsRemaining } from "./rage-rounds.mjs";
import { selectChoice } from "./feat-effect-choices.mjs";
import { applyFatiguedAfter } from "./timed-fatigued.mjs";

const BONUS_FLAG = "bonus";
const slugOf = (e) => e?.slug ?? e?.system?.slug ?? null;

export function rageFinishExecutors({ combatant, item, loadEffect, sourceOf } = {}) {
  const actor = combatant?.actor;
  return {
    selfEffect: async (step, { state } = {}) => {
      if (step?.valueFrom !== "rageRounds") return { started: false, text: "unknown bonus source" };
      const rounds = rageRoundsRemaining(actor);
      if (rounds === null) return { started: false, text: "no Rage to read" };
      const uuid = item?.system?.selfEffect?.uuid;
      const effect = uuid ? await loadEffect?.(uuid) : null;
      if (typeof effect?.toObject !== "function") return { started: false, text: "the Furious Finish effect could not be loaded" };
      const source = sourceOf?.(combatant, item, effect);
      const rules = source?.system?.rules;
      const index = Array.isArray(rules) ? rules.findIndex((r) => r?.key === "ChoiceSet" && r.flag === BONUS_FLAG) : -1;
      if (index < 0 || !(rules[index].choices ?? []).some((c) => c?.value === rounds)) return { started: false, text: "the Furious Finish choice is unreadable" };
      const baked = selectChoice(source, index, rounds);
      if (!baked) return { started: false, text: "the Furious Finish choice could not be set" };
      const made = await actor.createEmbeddedDocuments("Item", [baked]);
      const ids = (made ?? []).map((d) => d?.id).filter(Boolean);
      if (state) state.appliedEffectIds = [...(state.appliedEffectIds ?? []), ...ids];
      return { started: true, silent: true, text: `+${rounds} damage (rounds left in Rage)` };
    },

    endEffect: async (step, { state } = {}) => {
      const effects = Array.from(actor?.itemTypes?.effect ?? []);
      const ids = step?.applied === true ? (state?.appliedEffectIds ?? []) : effects.filter((e) => slugOf(e) === step?.slug).map((e) => e.id);
      const present = ids.filter((id) => effects.some((e) => e.id === id));
      if (present.length) await actor.deleteEmbeddedDocuments("Item", present);
      return { started: true, silent: true, text: present.length ? "ends" : null };
    },

    applyConditionUntilRest: async (step) => {
      if (step?.slug !== "fatigued") return { started: false, text: "unsupported condition" };
      await applyFatiguedAfter(actor, { durationSeconds: null });
      return { started: true, silent: true, text: "Fatigued until rest" };
    },
  };
}
