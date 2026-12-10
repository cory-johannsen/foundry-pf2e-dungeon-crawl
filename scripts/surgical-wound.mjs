/**
 * #1763: pure helpers for Surgical Rend's wound (Interlocutor). A wounded
 * creature takes an extra 1d6 precision damage from every Strike until it is
 * restored to maximum Hit Points. No Foundry globals here; the hooks that use
 * these live in dungeon-combat.mjs.
 */

/**
 * The target token id, outcome and damage types of a PF2e damage-roll chat
 * message, or null when it is not a damage card or names no target token.
 */
export function parseDamageCard(message) {
  const context = message?.flags?.pf2e?.context;
  if (context?.type !== "damage-roll") return null;
  const tokenUuid = context.target?.token;
  if (typeof tokenUuid !== "string" || !tokenUuid) return null;
  const targetTokenId = tokenUuid.split(".").pop();
  const roll = message.rolls?.[0];
  const types = [];
  const instances = Array.isArray(roll?.instances) ? roll.instances : [];
  for (const i of instances) if (typeof i?.type === "string" && !types.includes(i.type)) types.push(i.type);
  if (!types.length) {
    const base = roll?.options?.damage?.damage?.base;
    if (Array.isArray(base)) {
      for (const b of base) if (typeof b?.damageType === "string" && !types.includes(b.damageType)) types.push(b.damageType);
    }
  }
  return { targetTokenId, outcome: context.outcome ?? null, damageTypes: types };
}
