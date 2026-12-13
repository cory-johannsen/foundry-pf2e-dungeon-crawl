/**
 * #2369: the Anophilex's passive Drain Blood, run after its jaws Strike HITS a creature taking persistent bleed damage. Not a candidate (it
 * has no action of its own): the entry (`anophilexDrain` in data/npc-grab-save-abilities.json) is found by the item the Strike's user
 * holds, pinned by name and description hash. Every Foundry-touching step is injected (`deps`); the two Strike call sites in
 * dungeon-combat.mjs build them (`drainBloodRiderDeps`). Imports only pure modules (never dungeon-strike-riders, which imports this).
 *
 * Dispatcher decision (the text says "uses a jaws strike", with no "hit"): the module reads it as an attack effect, so it runs on a HIT of
 * the jaws Strike only; a miss does nothing. Only against a creature with persistent bleed damage; anything else is not modeled.
 */
import { getGrabSaveTable } from "./npc-grab-save.mjs";
import { variantMatches } from "./npc-drain-variants.mjs";
import { restrictedQuickenedSource } from "./hear-and-understand.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const ABILITY = "anophilexDrain";
const HITS = new Set(["success", "criticalSuccess"]);

/** True when `actor` is taking persistent `damageType` damage: a `persistent-damage` condition item with that `system.persistent.damageType`. Unreadable: false. */
export function hasPersistentDamage(actor, damageType) {
  const list = actor?.conditions;
  if (!list || typeof list[Symbol.iterator] !== "function") return false;
  for (const c of list) if (c?.slug === "persistent-damage" && c.system?.persistent?.damageType === damageType) return true;
  return false;
}

const entryIn = (table) => (Array.isArray(table) ? table.find((e) => e.ability === ABILITY) ?? null : null);
const slugOf = (strike) => strike?.slug ?? strike?.item?.slug ?? null;

/**
 * Whether `item` (an actor item, or a `{ name, system.description.value }` stand-in) is the Anophilex Drain Blood the module automates: the
 * GM reminder for the `drain-blood` rider is not posted for it. With `strike`, also only for the jaws Strike (a Strike of another limb
 * carrying the effect is not automated, so its reminder stays).
 */
export function drainBloodRiderHandled(item, table = getGrabSaveTable(), strike = null) {
  const entry = entryIn(table);
  if (!entry || !item || !variantMatches(item, entry)) return false;
  return strike === null || slugOf(strike) === entry.variant.limb;
}

/** The user's Drain Blood item that the entry pins, or null (the actor's items may be an Array or a Collection). */
function ownItem(actor, entry) {
  const items = actor?.items;
  if (!items || typeof items[Symbol.iterator] !== "function") return null;
  for (const item of items) if (item?.name === entry.name && variantMatches(item, entry)) return item;
  return null;
}

/**
 * `deps`: `rollSave(target, dc) -> "success" | ... | null` (the target's Fortitude), `applyCondition(target, slug, value)`,
 * `createEffect(actor, source)`, `whisper(html)`, and optionally `table` (default the loaded grab-save table).
 * Returns null when the rider does not apply (nothing was rolled or created), else `{ applied }`: false when the save could not be rolled.
 * Never throws: a failing step is a GM whisper and the earlier steps stand.
 */
export async function resolveDrainBloodRider(combat, combatant, target, strike, outcome, deps) {
  if (!HITS.has(outcome)) return null;
  const entry = entryIn(deps.table ?? getGrabSaveTable());
  if (!entry) return null;
  const v = entry.variant;
  const effects = strike?.item?.system?.attackEffects?.value;
  if (!Array.isArray(effects) || !effects.includes(v.attackEffect) || slugOf(strike) !== v.limb) return null;
  if (!ownItem(combatant?.actor, entry)) return null;
  if (!hasPersistentDamage(target?.actor, v.targetHasPersistent)) return null;

  const user = combatant?.name ?? combatant?.actor?.name ?? "The creature";
  const victim = target?.name ?? target?.actor?.name ?? "the target";
  const notes = [];
  const parts = [];
  let saved = null;
  try {
    saved = await deps.rollSave(target, entry.dc);
  } catch (err) {
    console.error(`${MODULE_ID} | #2369: the ${entry.name} save threw:`, err?.message ?? err);
  }
  if (!saved) {
    await whisper(deps, `<p><strong>${user}'s ${entry.name}:</strong> ${victim}'s Fortitude save (DC ${entry.dc}) could not be rolled; resolve the drink by hand (Enfeebled ${v.onFail.value}, or ${v.onCritFail.value} on a critical failure; ${user} is Quickened on the following round, Strike or Stride only).</p>`);
    return { applied: false };
  }
  const spec = saved === "criticalFailure" ? v.onCritFail : saved === "failure" ? v.onFail : null;
  if (spec) {
    try {
      const r = await deps.applyCondition(target, spec.conditionSlug, spec.value);
      if (r === true) parts.push(`${victim} becomes Enfeebled ${spec.value}`);
      else if (r === "negated") parts.push(`${victim} resists the Enfeebled`);
      else parts.push(`${victim} is already Enfeebled ${spec.value} or more`);
    } catch (err) {
      notes.push(`Enfeebled ${spec.value} could not be applied to ${victim} (${err?.message ?? err}); add it by hand.`);
    }
  } else parts.push(`${victim} resists the drink`);
  try {
    const source = restrictedQuickenedSource({ name: user, abilityName: entry.name, restrictTo: v.quickened.restrictTo, round: (combat?.round ?? 0) + 1 });
    await deps.createEffect(combatant.actor, source);
    parts.push(`${user} is Quickened on the following round (${v.quickened.restrictTo.join(" or ")} only)`);
  } catch (err) {
    notes.push(`Quickened could not be applied to ${user} (${err?.message ?? err}); add it by hand for the following round (Strike or Stride only).`);
  }
  await whisper(deps, `<p><strong>${user}'s ${entry.name}</strong> (Fortitude DC ${entry.dc}, ${saved}): ${parts.join("; ")}.</p>${notes.map((n) => `<p>${n}</p>`).join("")}`);
  return { applied: true };
}

async function whisper(deps, html) {
  try {
    await deps.whisper(html);
  } catch (err) {
    console.error(`${MODULE_ID} | #2369: the Drain Blood rider's GM note failed:`, err?.message ?? err);
  }
}
