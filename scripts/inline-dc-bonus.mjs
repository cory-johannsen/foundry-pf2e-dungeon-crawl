/**
 * #2270: the inline-DC modifier of a live effect. A pack effect can carry `FlatModifier` rules on a selector `<ability-slug>-inline-dc` (Effect:
 * Commanding Shout raises the DCs of Fire Crossbows! and Raise Swords! by 2), the PF2e way an effect changes the DC an ability's inline
 * `@Check[...|dc:N]` shows. The module reads each save DC from the item description's `dc:N` text and never from the actor's modifiers, so a seam adds
 * the effect's bonus where an executor reads that DC. Pure: no Foundry globals, no imports.
 *
 * Stacking is PF2e's: bonuses (and penalties) of the same type do not stack, only the highest (lowest) of each type counts; untyped ones all stack.
 * Fail closed: an `ignored` rule, a rule with a non-empty predicate (the module cannot evaluate rule predicates here) or a non-numeric value counts for
 * nothing.
 */

/** Abilities whose DC the seam cannot reach, with the reason (an unrouted ability keeps its text DC; nothing is guessed). */
export const INLINE_DC_UNROUTED = Object.freeze([
  {
    slug: "raise-swords",
    reason: "the Gorumite infantry's Raise Swords! (1-3 actions, a 10-foot emanation with a basic Reflex save) is read by no executor: its damage is an action-count-dependent @Damage[(1d12+4)...] list, not the NdM[type] breath-weapon text parseBreathWeaponEffect reads, and no reviewed table covers it, so no DC reader exists to wire; the +2 stays in the effect and is not applied",
  },
]);

const selectorList = (selector) => (Array.isArray(selector) ? selector : [selector]).filter((s) => typeof s === "string");

/** The sum of the effect bonuses to `<abilitySlug>-inline-dc` on `actor`'s live effects (0 when none or unreadable). Never throws. */
export function inlineDcBonus(actor, abilitySlug) {
  try {
    const selector = `${abilitySlug}-inline-dc`;
    const effects = actor?.itemTypes?.effect;
    if (!Array.isArray(effects) && typeof effects?.[Symbol.iterator] !== "function") return 0;
    const best = new Map(); // bonus type -> { high, low }
    let untyped = 0;
    for (const effect of Array.from(effects)) {
      const rules = effect?.system?.rules;
      if (!Array.isArray(rules)) continue;
      for (const rule of rules) {
        if (rule?.key !== "FlatModifier" || rule.ignored === true) continue;
        if (Array.isArray(rule.predicate) ? rule.predicate.length > 0 : rule.predicate != null) continue;
        if (!selectorList(rule.selector).includes(selector)) continue;
        const value = rule.value;
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        if (!rule.type || rule.type === "untyped") {
          untyped += value;
          continue;
        }
        const slot = best.get(rule.type) ?? { high: 0, low: 0 };
        if (value > 0) slot.high = Math.max(slot.high, value);
        else slot.low = Math.min(slot.low, value);
        best.set(rule.type, slot);
      }
    }
    return [...best.values()].reduce((sum, s) => sum + s.high + s.low, untyped);
  } catch {
    return 0;
  }
}
