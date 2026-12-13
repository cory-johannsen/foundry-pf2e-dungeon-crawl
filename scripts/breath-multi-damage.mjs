// #2096: the damage roll formula of a breath weapon that deals more than one damage type (the Magma Dragons'
// Pyroclastic Breath: fire and bludgeoning). Pure: no Foundry globals, so it sits below the combat core.

/**
 * The pf2e `DamageRoll` formula for a breath's damage. With more than one parsed term it is one typed instance per
 * term, comma-joined (`(10d6)[fire],(5d12)[bludgeoning]`): pf2e wraps the string in a pool, so one roll keeps a
 * fire and a bludgeoning instance, and `.alter(0.5, 0)` / `.alter(2, 0)` scale each (checked on the live world).
 * A `+`-joined formula would collapse to one `untyped` instance and lose the per-type resistance. A one-type
 * breath (or a call with no list) is the single `(F)[type]` it has always been.
 *
 * @param {Array<{formula: string, type: string}>|null|undefined} damage the parsed terms
 * @param {string} damageFormula the first term's dice (the single-type fallback)
 * @param {string} damageType the first term's type (the single-type fallback)
 */
export function breathDamageRollFormula(damage, damageFormula, damageType) {
  if (Array.isArray(damage) && damage.length > 1) return damage.map(({ formula, type }) => `(${formula})[${type}]`).join(",");
  return `(${damageFormula})[${damageType}]`;
}
