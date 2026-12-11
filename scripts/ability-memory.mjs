// scripts/ability-memory.mjs
// #1672: a small per-combat memory of what a creature's abilities did, stored
// as a combat flag shaped like `abilityRecharge`: `{ [combatantId]: { [key]: value } }`.
// Flay records `flay: "succeeded"` on a hit; Stitch Skin's `abilityUsedSince`
// requirement reads it and the use clears it. Flags on the combat document go
// away with it; `clearAllAbilityMemory` is for a combat that is reused.

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "abilityMemory";

/** The value stored for `key` on `combatantId`, or `null` when unset. */
export function getAbilityMemory(combat, combatantId, key) {
  const stored = combat?.getFlag?.(MODULE_ID, FLAG) ?? {};
  return stored[combatantId]?.[key] ?? null;
}

export async function setAbilityMemory(combat, combatantId, key, value) {
  const stored = combat.getFlag(MODULE_ID, FLAG) ?? {};
  await combat.setFlag(MODULE_ID, FLAG, {
    ...stored,
    [combatantId]: { ...(stored[combatantId] ?? {}), [key]: value },
  });
}

export async function clearAbilityMemory(combat, combatantId, key) {
  const stored = combat?.getFlag?.(MODULE_ID, FLAG) ?? {};
  if (stored[combatantId]?.[key] === undefined) return;
  // setFlag merges objects, so a key left out is kept: send it as a `-=` marker to delete it.
  await combat.setFlag(MODULE_ID, FLAG, { [combatantId]: { [`-=${key}`]: null } });
}

export async function clearAllAbilityMemory(combat) {
  if (!combat?.getFlag?.(MODULE_ID, FLAG)) return;
  await combat.unsetFlag(MODULE_ID, FLAG);
}
