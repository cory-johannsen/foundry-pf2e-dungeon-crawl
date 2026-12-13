/**
 * #2289: Grit and Tenacity (Gunslinger 8, reaction, fortune, once per hour): "You fail a Fortitude or Will save. Reroll the triggering
 * save with a +2 circumstance bonus; you must use the second result." The row, trigger clause and adjuster live with the other save
 * reactions (npc-reactions.mjs, npc-reactions-saves.mjs); this file holds the +2 circumstance Modifier both reroll paths put on the second
 * roll: `statistic.roll({ modifiers })` for a save the module rolls, and a modifier pushed onto the held `Check` for a save the system
 * rolls. The PF2e `Modifier` class is injected (`game.pf2e.Modifier` live), so this imports nothing.
 */

/** The bonus descriptor: a +2 circumstance modifier labelled for the chat card. */
export const GRIT_BONUS = Object.freeze({ slug: "grit-and-tenacity", label: "Grit and Tenacity", modifier: 2, type: "circumstance" });

/** The bonus for a row's `rerollBonus` (the modifier's value, 2 for Grit and Tenacity). */
export const gritBonus = (value = GRIT_BONUS.modifier) => (value === GRIT_BONUS.modifier ? GRIT_BONUS : { ...GRIT_BONUS, modifier: Number(value) });

/** The `statistic.roll` arguments carrying `bonus` as one Modifier; `{}` (a plain roll) without a bonus or a Modifier class. */
export function gritRerollArgs(bonus, ModifierClass = globalThis.game?.pf2e?.Modifier) {
  if (!bonus || typeof ModifierClass !== "function") return {};
  return { modifiers: [new ModifierClass({ ...bonus })] };
}

/**
 * Pushes `bonus` onto a held `Check` for its second roll. Returns the function that removes it again, or null when the check cannot take
 * a modifier (the second roll is then made plainly rather than failing the reroll).
 */
export function gritCheckPrep(check, bonus, ModifierClass = globalThis.game?.pf2e?.Modifier) {
  if (!bonus || typeof ModifierClass !== "function" || typeof check?.push !== "function") return null;
  const modifier = new ModifierClass({ ...bonus });
  check.push(modifier);
  return () => check.delete?.(modifier);
}
