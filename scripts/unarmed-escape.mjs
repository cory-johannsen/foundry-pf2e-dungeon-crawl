/**
 * #2968: Escape's default statistic. "Attempt a check using your unarmed attack modifier against the DC ... You can attempt an Acrobatics
 * or Athletics check instead" (pf2e 8.7.2 actions/basic/escape.json). The unarmed Strike is chosen as pf2e's own
 * `unarmedStrikeWithHighestModifier` does (pf2e.mjs, escapeCheckContext): over `actor.system.actions` -- a character's strikes whose
 * `weaponTraits` include `unarmed`, an npc's strikes whose `item.category` is `unarmed` (an npc's `melee` item has no `category`, so it is
 * not unarmed, as in the system) -- the one with the highest `totalModifier`. A strike is `{ type: "strike", totalModifier, modifiers[],
 * weaponTraits[{ name }], item, variants[] }`. Imports nothing, so area-move.mjs can use it.
 */
import { withDialogsSuppressed } from "./trap-combat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

const isUnarmed = (actor, action) => (actor?.type === "character"
  ? Array.from(action?.weaponTraits ?? []).some((t) => (typeof t === "string" ? t : t?.name) === "unarmed")
  : action?.item?.category === "unarmed");

function modifierOf(action) {
  const total = Number(action?.totalModifier);
  if (action?.totalModifier != null && Number.isFinite(total)) return total;
  const mods = Array.from(action?.modifiers ?? []).filter((m) => m && m.enabled !== false);
  if (!mods.length) return null;
  const sum = mods.reduce((n, m) => n + (Number(m.modifier) || 0), 0);
  return Number.isFinite(sum) ? sum : null;
}

/** `{ action, modifier }` for the creature's highest-modifier unarmed Strike, or null (no actions, a source document, none unarmed). Never throws. */
export function bestUnarmedStrike(actor) {
  try {
    let best = null;
    for (const action of Array.from(actor?.system?.actions ?? [])) {
      if (action?.type !== "strike" || !isUnarmed(actor, action)) continue;
      const modifier = modifierOf(action);
      if (modifier != null && (!best || modifier > best.modifier)) best = { action, modifier };
    }
    return best;
  } catch (err) {
    console.error(`${MODULE_ID} | #2968: reading the unarmed Strike failed:`, err?.message ?? err);
    return null;
  }
}

/** The degree of an attack roll `roll` against `dc` (a natural 20 raises it a step, a natural 1 lowers it), or null when unreadable. */
function degreeOf(roll, dc) {
  const total = Number(roll?.total);
  if (!Number.isFinite(total) || !Number.isFinite(dc)) return null;
  let step = total >= dc + 10 ? 3 : total >= dc ? 2 : total > dc - 10 ? 1 : 0;
  const d20 = (roll?.dice ?? []).find((d) => d?.faces === 20);
  const natural = Number(d20?.results?.find((r) => r?.active !== false)?.result ?? d20?.total);
  if (natural === 20) step = Math.min(3, step + 1);
  else if (natural === 1) step = Math.max(0, step - 1);
  return DEGREES[step];
}

/**
 * Rolls `combatant`'s best unarmed Strike (its first variant: the creature's own multiple attack penalty is `modifiers`' business) as
 * an Escape check and grades it against `dc`: the strike roll carries no DC of its own. A degree name, or null (no Strike, no roll, a throw).
 */
export async function rollUnarmedEscape(combatant, dc, modifiers = []) {
  try {
    const best = bestUnarmedStrike(combatant?.actor);
    const variant = best?.action?.variants?.[0];
    if (typeof variant?.roll !== "function") return null;
    // #3198: a strike variant's roll() does not reliably forward skipDialog (ITEM-8), so the user's dialog flags are also switched off for the roll.
    const rollIt = () => variant.roll({ createMessage: true, skipDialog: true, ...(modifiers.length ? { modifiers } : {}) });
    const roll = typeof globalThis.game?.user?.update === "function" ? await withDialogsSuppressed(rollIt) : await rollIt();
    return degreeOf(roll, dc);
  } catch (err) {
    console.error(`${MODULE_ID} | #2968: the unarmed Escape roll failed:`, err?.message ?? err);
    return null;
  }
}
