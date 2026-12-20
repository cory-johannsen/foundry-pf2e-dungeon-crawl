/**
 * #3041: runs a reviewed There, There (npc-held-heal.mjs): the held creature regains the entry's amount of Hit Points, capped at its maximum by the
 * system's own healing, and nothing else changes (no condition, no damage, no immunity window). The heal is injected. No Foundry and no dungeon-combat imports.
 *
 * #3122: the target is re-checked here, so an offer made before it turned immune to the ability's emotion / mental traits, or before it was
 * healed to full, cannot heal it: nothing is spent and the reason is a GM note.
 */
import { heldHealBlock } from "./npc-held-heal.mjs"; // #3122
import { effectTraitsToCheck } from "./effect-trait-immunity.mjs"; // #3122

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/**
 * `ctx`: { combatant, item, entry, target }. `deps`: healTarget(target, amount) -> { performed, healed }.
 * Returns `{ performed, text, tone, target, healed }`; `performed: false` means nothing was spent. Never throws.
 */
export async function applyHeldHeal(ctx, deps) {
  const { entry, target } = ctx;
  const victim = nameOf(target);
  const block = heldHealBlock(target, effectTraitsToCheck(ctx.item));
  if (block) {
    const why = block === "immune" ? `is immune to this ability's emotion and mental effects (or its immunities cannot be read)` : "is at full Hit Points (or its Hit Points cannot be read)";
    return { performed: false, gmNote: `${victim} ${why}: ${ctx.item?.name ?? "There, There"} was not used.` };
  }
  let result;
  try {
    result = typeof deps?.healTarget === "function" ? await deps.healTarget(target, entry.heal.amount) : null;
  } catch (err) {
    console.error("#3041: There, There's healing failed:", err?.message ?? err);
    return { performed: false };
  }
  if (!result?.performed) return { performed: false };
  const healed = Number.isFinite(result.healed) ? result.healed : entry.heal.amount;
  return {
    performed: true,
    tone: healed > 0 ? "success" : "neutral",
    target: { id: target?.id, name: victim },
    healed,
    text: healed > 0 ? `${victim} regains ${healed} HP` : `${victim} is already at full HP`,
  };
}
