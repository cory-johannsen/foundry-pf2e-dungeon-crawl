/**
 * #1751: Stunning Blows (Monk feat). "When you target the same creature with
 * two Strikes from your Flurry of Blows, you can try to stun the creature. If
 * either Strike hits and deals damage, the target must succeed at a Fortitude
 * save against your class DC or be Stunned 1 (or Stunned 3 on a critical
 * failure). This is an incapacitation effect."
 *
 * Pure helpers plus one orchestrator, `resolveStunningBlows`, called once per
 * Flurry after its combined damage has landed (player: flurry-of-blows.mjs,
 * AI: executeTwoUnarmedStrikes in dungeon-combat.mjs). The orchestrator takes
 * its collaborators as injected deps so this file never imports
 * dungeon-combat.mjs statically (dungeon-combat imports this file).
 *
 * INCAPACITATION (verified in pf2e 8.7.2, Check#roll): the system shifts the
 * save one degree in the target's favour only when the roll options contain
 * `incapacitation` / `item:trait:incapacitation` AND an `origin` actor is
 * passed (it compares the target's level with the origin's). rollSaveWith-
 * Reactions passes neither (its `traits` option only feeds reactions), so the
 * default save here is rollNpcAbilitySave, which sends the Monk as origin with
 * the trait as an extra roll option; pf2e then applies the shift itself and
 * nothing is shifted by hand.
 */
import { classDcOf } from "./feat-action-sequences.mjs";

export const STUNNING_BLOWS_SLUG = "stunning-blows";
const LANG = "PF2EDC.Dungeon.Combat.StunningBlows";
const TAG = "pf2e-dungeon-crawl | #1751:";

const HIT = new Set(["success", "criticalSuccess"]);

/** Whether the actor owns the Stunning Blows feat. */
export function hasStunningBlows(actor) {
  const items = actor?.items;
  if (!items) return false;
  const list = Array.isArray(items) ? items : Array.isArray(items.contents) ? items.contents : [...items];
  return list.some((i) => i?.slug === STUNNING_BLOWS_SLUG && (i.type === "feat" || i.type === undefined));
}

/**
 * The feat is a toggle: a RollOption rule (domain `damage`, option
 * `stunning-blows`, toggleable) -- on when that rule's value is true. A player's
 * Monk must have it on; an AI Monk (agentControlled) is treated as on.
 */
export function stunningBlowsActive(actor, { agentControlled = false } = {}) {
  if (!hasStunningBlows(actor)) return false;
  if (agentControlled) return true;
  const rules = actor?.rules ?? [];
  const rule = rules.find((r) => r?.key === "RollOption" && r?.option === STUNNING_BLOWS_SLUG);
  if (rule) return rule.value === true || rule.value === "true";
  return !!actor?.rollOptions?.damage?.[STUNNING_BLOWS_SLUG];
}

/** At least one Strike hit and the damage actually applied (after resistances, temp HP included) was above 0. */
export function dealtDamage({ outcomes, appliedDamage }) {
  return (outcomes ?? []).some((o) => HIT.has(o)) && Number(appliedDamage) > 0;
}

/** The Stunned value a Fortitude save outcome gives: 0 / 0 / 1 / 3. */
export function degreeToStunned(outcome) {
  if (outcome === "failure") return 1;
  if (outcome === "criticalFailure") return 3;
  return 0;
}

/** HP + temp HP, the quantity compared before and after the damage lands. */
export function totalHitPoints(actor) {
  const hp = actor?.system?.attributes?.hp ?? actor?.attributes?.hp;
  return (Number(hp?.value) || 0) + (Number(hp?.temp) || 0);
}

/** Dependencies bound to the real implementations; dungeon-combat.mjs is imported lazily (it imports this file). */
export function defaultStunningDeps() {
  return {
    rollSave: async (combat, monk, target, dc) => {
      const { rollNpcAbilitySave } = await import("./dungeon-combat.mjs");
      return rollNpcAbilitySave(monk, target, null, { save: "fortitude", dc, traits: ["incapacitation"], rollOptions: [] });
    },
    applyCondition: async (combat, target, condition, monk) => {
      const { applyConditionWithReactions } = await import("./dungeon-combat.mjs");
      return applyConditionWithReactions(combat, target, condition, { source: monk });
    },
    classDc: classDcOf,
    localize: (key, data) => {
      const i18n = globalThis.game?.i18n;
      if (!i18n) return key;
      return data ? i18n.format(key, data) : i18n.localize(key);
    },
    log: console,
  };
}

const NAMES = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };

/**
 * Rolls the Stunning Blows save and applies Stunned when it applies. Never
 * throws. Returns `{ fired: false }` when gated or nothing to do, else
 * `{ fired: true, outcome, stunned, dc, text }`.
 */
export async function resolveStunningBlows({ combat, monk, target, outcomes, appliedDamage, agentControlled = false, deps = {} }) {
  const d = { ...defaultStunningDeps(), ...deps };
  try {
    if (!monk?.actor || !target?.actor) return { fired: false };
    if (!stunningBlowsActive(monk.actor, { agentControlled })) return { fired: false };
    if (!dealtDamage({ outcomes, appliedDamage })) return { fired: false };
    if (target.isDefeated || (target.actor?.system?.attributes?.hp?.value ?? 1) <= 0) return { fired: false };
    const dc = d.classDc(monk.actor);
    if (!Number.isFinite(dc)) return { fired: false };
    const outcome = await d.rollSave(combat, monk, target, dc);
    if (!outcome) return { fired: false };
    const stunned = degreeToStunned(outcome);
    let applied = null;
    if (stunned > 0) applied = await d.applyCondition(combat, target, { slug: "stunned", value: stunned }, monk);
    const name = target.name ?? target.actor.name ?? "";
    let text;
    if (stunned === 0) text = d.localize(`${LANG}.Resisted`, { target: name, dc, outcome: NAMES[outcome] ?? outcome });
    else if (applied === "negated" || applied === false) text = d.localize(`${LANG}.Unaffected`, { target: name, dc, outcome: NAMES[outcome] ?? outcome });
    else text = d.localize(`${LANG}.Stunned`, { target: name, dc, outcome: NAMES[outcome] ?? outcome, value: stunned });
    return { fired: true, outcome, stunned, dc, text };
  } catch (err) {
    d.log?.error?.(`${TAG} Stunning Blows failed:`, err?.message ?? err);
    return { fired: false };
  }
}
