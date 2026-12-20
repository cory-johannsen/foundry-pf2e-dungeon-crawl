/**
 * #3041: Yurgak's Consume Flesh: "regains 7d6 Hit Points ... and also gains a +1 status bonus to all skill checks for 1 minute", plus the
 * narrative sentence about the memories absorbed "at the GM's discretion". The pure executor: the heal first (nothing is spent when it fails),
 * then the linked bestiary-effects item (+1 status to skill checks, 1 minute of world time: not combat-scoped). Every Foundry step is injected.
 * No Foundry and no combat imports.
 */

export const CORPSE_HEAL_EFFECT_FAMILY = "corpseHealEffect";

/**
 * `ctx`: { combatant, item, descriptor } (descriptor.params: { formula, effectUuid, cardNote? }). `deps`: heal() -> { performed, healed?, text?, tone? };
 * applyEffect() -> { performed }. Returns `{ performed, healed?, text?, tone?, gmNote? }`; `performed: false` means nothing was spent. Never throws.
 */
export async function applyCorpseHealEffect(ctx, deps) {
  const { item, descriptor } = ctx;
  const { cardNote } = descriptor?.params ?? {};
  let healed;
  try {
    healed = await deps.heal();
  } catch (err) {
    console.error("#3041: the Consume Flesh heal threw:", err?.message ?? err);
    return { performed: false };
  }
  if (!healed?.performed) return { performed: false };
  const notes = [];
  let effect = null;
  try {
    effect = await deps.applyEffect();
  } catch (err) {
    console.error("#3041: applying the Consume Flesh effect threw:", err?.message ?? err);
  }
  const parts = [healed.text ?? "heals"];
  if (effect?.performed) parts.push(effect.text ?? "gains the linked effect");
  else notes.push(`${item?.name ?? "Consume Flesh"}: the +1 status bonus to skill checks for 1 minute could not be applied; add it by hand.`);
  if (cardNote) {
    parts.push(cardNote);
    notes.push(cardNote);
  }
  return { ...healed, performed: true, text: parts.join("; "), ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
