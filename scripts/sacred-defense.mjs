/**
 * #3338: Sacred Defense (skill feat, pf2e 8.7.2): "Attempt a Religion check [DC 30]. If you have legendary proficiency in Religion,
 * you can instead attempt a DC 40 check to increase the temporary Hit Points you gain on a successful check to 15 (25 on a critical
 * success). Critical Success: 10 temporary Hit Points, lost after 1 minute. Success: 5 ... Critical Failure: ... You cannot attempt to
 * call to your deity again for 1 day."
 *
 * The feat runs as a two-step `sequence` override (feat-action-overrides.mjs) whose steps this module executes:
 *  - `selfSkillCheck { skill: "religion", dcFrom: "sacredDefense" }`: rolls Religion against the DC `sacredDefenseDc` picks and
 *    records `{ outcome, dc, dcPick }` in the run's `state`;
 *  - `applyEffectItem { effect: "selfEffect", dcFlag, degreeFlag, fromDegree, lockOnCriticalFailureSeconds }`: bakes the effect's two
 *    ChoiceSets from the recorded check (the DC pick, and the degree pick the `fromDegree` map gives; a failure applies nothing, which
 *    the effect's own `TempHP` formula `ceil(dc * degree) * 5` turns into 5, 10, 15 or 25), creates it ending with the combat, and on a
 *    critical failure locks the feat's frequency for the stated seconds.
 * Both picks derive from the roll: a free pick would grant temporary HP the character never earned. The feat's use is spent by the
 * runner when the check resolves, so the lock is written by the effect step, after the spend.
 * Collaborators come in by injection (this module never imports the combat leaves): `loadEffect(uuid)`, `sourceOf(combatant, item,
 * effect)` (agentSelfEffectSource), `now()` and `localize`.
 */

import { rollStatisticForActor } from "./roll-statistic-for-actor.mjs"; // #2863
import { applyChoice } from "./feat-effect-choices.mjs";
import { frequencyLockUpdate } from "./frequency-refill.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const LEGENDARY = 4;
const NAT_DEGREE_STEPS = 1;

/** The effect's `dc` ChoiceSet value for each DC: `1` = DC 30, `3` = DC 40 (it multiplies the degree's 5 temporary HP). */
export const DC_PICKS = Object.freeze({ 30: 1, 40: 3 });

const TEMP_HP = Object.freeze({ 30: { 2: 5, 3: 10 }, 40: { 2: 15, 3: 25 } });
const OUTCOMES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** The degree (0 critical failure .. 3 critical success) of a d20 `roll` plus `mod` against `dc`: 10 over or under moves it one step, and a natural 20 or 1 moves it one more. */
function degreeOf(roll, mod, dc) {
  const total = roll + mod;
  let degree = total >= dc + 10 ? 3 : total >= dc ? 2 : total > dc - 10 ? 1 : 0;
  if (roll === 20) degree += NAT_DEGREE_STEPS;
  if (roll === 1) degree -= NAT_DEGREE_STEPS;
  return Math.max(0, Math.min(3, degree));
}

/** The expected temporary Hit Points of attempting Sacred Defense at `dc` (30 or 40) with a Religion modifier of `mod`, over the d20. */
export function sacredDefenseExpectedTempHp(mod, dc) {
  const table = TEMP_HP[dc];
  if (!table || !Number.isFinite(mod)) return 0;
  let sum = 0;
  for (let roll = 1; roll <= 20; roll += 1) sum += table[degreeOf(roll, mod, dc)] ?? 0;
  return sum / 20;
}

/**
 * The DC to attempt: 30 below legendary Religion; at legendary, the DC whose expected temporary HP is higher (ties keep 30). Chosen on
 * expected temporary HP alone, not on risk: a critical failure locks the feat for a day at either DC and is not weighed (owner-flagged
 * call, #3338). Unreadable input gives 30.
 */
export function sacredDefenseDc(religionMod, rank) {
  if (!(Number(rank) >= LEGENDARY) || !Number.isFinite(Number(religionMod))) return 30;
  return sacredDefenseExpectedTempHp(Number(religionMod), 40) > sacredDefenseExpectedTempHp(Number(religionMod), 30) ? 40 : 30;
}

/** Whether a sequence starts with the self check, so it is offered to (and run for) the actor itself with no opponent. */
export function isSelfSequence(params) {
  return Array.isArray(params?.steps) && params.steps[0]?.kind === "selfSkillCheck";
}

/** The one vocabulary entry of a self sequence (a character with a Religion skill), or none. `summarize(descriptor, name)` words it. */
export function selfSequenceOffer(actor, item, descriptor, summarize = defaultSummary) {
  if (!actor?.skills?.religion) return [];
  return [{
    itemId: item.id,
    slug: item.slug,
    name: item.name,
    cost: descriptor.cost,
    targetId: null,
    traits: item.system?.traits?.value ?? [],
    attack: false,
    effectSummary: summarize(descriptor, "yourself"),
  }];
}
const defaultSummary = () => "Religion check for temporary Hit Points";

export function selfCheckExecutors({ combatant, item, now = () => globalThis.game?.time?.worldTime ?? 0, loadEffect, sourceOf, localize = (k) => k } = {}) {
  const actor = combatant?.actor;
  return {
    selfSkillCheck: async (step, { state } = {}) => {
      if (step?.skill !== "religion" || step?.dcFrom !== "sacredDefense") return { started: false, text: "unknown self check" };
      const religion = actor?.skills?.religion;
      if (!religion || typeof religion.roll !== "function") return { started: false, text: "no Religion skill" };
      const dc = sacredDefenseDc(religion.mod, religion.rank);
      const roll = await rollStatisticForActor(actor, "skill:religion", { dc: { value: dc }, skipDialog: true, createMessage: true }); // #2863
      const outcome = typeof roll?.degreeOfSuccess === "number" ? OUTCOMES[roll.degreeOfSuccess] : null;
      if (!outcome) return { started: false, text: "the Religion check gave no result" };
      if (state) state.selfCheck = { outcome, dc, dcPick: DC_PICKS[dc] };
      return { started: true, outcome, text: `Religion DC ${dc}: ${outcome}` };
    },

    applyEffectItem: async (step, { state } = {}) => {
      const check = state?.selfCheck;
      if (!check || !(check.dcPick > 0)) return { started: false, text: "no check to read" };
      if (check.outcome === "criticalFailure" && step?.lockOnCriticalFailureSeconds > 0) {
        const lock = frequencyLockUpdate(item, now(), step.lockOnCriticalFailureSeconds);
        if (lock) await item.update(lock);
        return { started: true, silent: true, text: "your deity withholds their blessing: no more for a day" };
      }
      const pick = step?.fromDegree?.[check.outcome];
      if (!pick) return { started: true, silent: true, text: null };
      const uuid = item?.system?.selfEffect?.uuid;
      const effect = step.effect === "selfEffect" && uuid ? await loadEffect?.(uuid) : null;
      if (typeof effect?.toObject !== "function") return { started: false, text: "the Sacred Defense effect could not be loaded" };
      const source = sourceOf?.(combatant, item, effect);
      const rules = source?.system?.rules;
      const indexOf = (flag) => (Array.isArray(rules) ? rules.findIndex((r) => r?.key === "ChoiceSet" && r.flag === flag) : -1);
      const dcIndex = indexOf(step.dcFlag);
      const degreeIndex = indexOf(step.degreeFlag);
      if (dcIndex < 0 || degreeIndex < 0 || dcIndex === degreeIndex) return { started: false, text: "the Sacred Defense choices are unreadable" };
      // The picks go in rule order, each checked against the actor's live options (a DC 40 pick needs legendary Religion).
      const picks = [{ ruleIndex: dcIndex, value: check.dcPick }, { ruleIndex: degreeIndex, value: pick.degree }].sort((a, b) => a.ruleIndex - b.ruleIndex);
      const baked = applyChoice(source, actor, { picks }, localize);
      if (!baked) return { started: false, text: "the Sacred Defense choice could not be set" };
      const withCombat = { ...baked, flags: { ...baked.flags, [MODULE_ID]: { ...baked.flags?.[MODULE_ID], endsWithCombat: true } } };
      await actor.createEmbeddedDocuments("Item", [withCombat]);
      return { started: true, silent: true, text: `${check.outcome === "criticalSuccess" ? "a critical success" : "a success"}: temporary Hit Points` };
    },
  };
}
