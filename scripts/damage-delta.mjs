// #2020: the one place that reads "did this actor update deal damage, and how much", counting damage absorbed by temp HP.
// pf2e 8.7.2 `applyDamage` writes the update with `options.damageTaken = totalApplied`: positive for damage to HP and/or temp HP
// (a hit fully absorbed by temp HP leaves `hp.value` unchanged, so the diff holds only `system.attributes.hp.temp`), negative for
// healing or an undo (scripts/damage-taken-record.mjs, #2833). A direct sheet edit of temp HP carries no `damageTaken` and stays
// "not damage" (the #2833 named limit). Pure; never imports dungeon-combat.mjs (#2388).
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** Whether an update is a damage signal: an HP-value diff, or a positive finite `options.damageTaken`. */
export function hasDamageSignal(changes, options) {
  return typeof changes?.system?.attributes?.hp?.value === "number" || (isNum(options?.damageTaken) && options.damageTaken > 0);
}

/**
 * The damage an update dealt: a positive finite `options.damageTaken` first; else `before - after` when both are finite and positive
 * difference (the HP baseline and the current HP the caller holds); else 0. Healing and a temp-HP raise are 0.
 */
export function damageTakenIn({ options, before, after } = {}) {
  if (isNum(options?.damageTaken) && options.damageTaken > 0) return options.damageTaken;
  if (isNum(before) && isNum(after) && before > after) return before - after;
  return 0;
}
