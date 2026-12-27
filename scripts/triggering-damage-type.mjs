// #3336: Energy Ward (the Facetbound Cascader's monster reaction, pf2e 8.7.2): "Trigger: The facetbound cascader would take acid, cold,
// electricity, fire, or poison damage. Effect: The cascader gains resistance 15 to the triggering damage, replacing any other resistance
// gained from this ability. Most facetbound cascaders begin combat with resistance 15 to cold." The effect (`bestiary-effects/effect-energy-ward`)
// has one ChoiceSet (flag `energy`) the Resistance and the 4d10 DamageDice read; the pick is baked into its `selection` (the #991 mechanism).
// This leaf holds the derived choice (the triggering type), the pinned item lookup and the effect swap; the Foundry glue (the pack read) is
// injected by combat-leaves-2.mjs. The monster ability only: the sorcerer feat of the same name is #3337, a different source.
import { descriptionHash } from "./npc-prose-table.mjs";
import { linkedEffectSourceOf } from "./linked-effect.mjs";

export const ENERGY_WARD_TYPES = Object.freeze(["acid", "cold", "electricity", "fire", "poison"]);
export const ENERGY_WARD_RESISTANCE = 15;
/** The ward a Cascader starts combat with ("most facetbound cascaders begin combat with resistance 15 to cold"). */
export const ENERGY_WARD_START_TYPE = "cold";
/** `descriptionHash` of the Cascader's own Energy Ward text (computed from the pack text by a throwaway script, never typed): a changed text disables the row. */
export const ENERGY_WARD_HASH = "06778fd39a81f4";
export const ENERGY_WARD_EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.No817gKxdliCVQ9K";

/**
 * The allowed type the incoming roll carries, or null (the reaction is not offered). With several, the larger damage amount; ties by the
 * order of `allowed` (the text's order). An allowed type plus a non-listed one (fire plus slashing) is the allowed one. The specifier's call,
 * flagged for the owner: RAW says only "the triggering damage". Pure.
 */
export function triggeringEnergyType(damageTypes, allowed, amounts) {
  const present = Array.from(new Set(Array.from(damageTypes ?? []).map(String))).filter((t) => (allowed ?? []).includes(t));
  if (!present.length) return null;
  const amount = (t) => (Number.isFinite(Number(amounts?.[t])) ? Number(amounts[t]) : 0);
  return present.sort((a, b) => amount(b) - amount(a) || allowed.indexOf(a) - allowed.indexOf(b))[0];
}

/** `{ [type]: total }` summed over a damage roll's instances (live: `roll.instances`, a getter returning DamageInstances with `.type` and `.total`). Never throws. */
export function damageAmountsOf(roll) {
  try {
    const out = {};
    for (const i of roll?.instances ?? []) {
      const total = Number(i?.total);
      if (!i?.type || !Number.isFinite(total)) continue;
      out[i.type] = (out[i.type] ?? 0) + total;
    }
    return out;
  } catch {
    return {};
  }
}

/** The actor's hash-pinned monster Energy Ward item, or null. */
export function energyWardItemOf(actor) {
  return Array.from(actor?.items ?? []).find((i) => i?.name === "Energy Ward" && descriptionHash(i?.system?.description?.value) === ENERGY_WARD_HASH) ?? null;
}

const isWardEffect = (e) => linkedEffectSourceOf(e) === ENERGY_WARD_EFFECT_UUID;

/**
 * Puts the ward of `type` on `combatant`, replacing any earlier one ("replacing any other resistance gained from this ability"). The new effect
 * is created FIRST and the earlier ones deleted after, so the actor is never left without a ward. `deps`: `effectsOf(actor)` (its effect items),
 * `createEffect(combatant, item, type)` -> boolean, `deleteEffects(actor, ids)`. Returns whether the new effect was created.
 */
export async function setEnergyWard(combatant, item, type, deps) {
  const stale = (deps.effectsOf(combatant.actor) ?? []).filter(isWardEffect).map((e) => e.id);
  const created = await deps.createEffect(combatant, item, type);
  if (created && stale.length) await deps.deleteEffects(combatant.actor, stale);
  return created === true;
}

/** Combat start: each Cascader begins with the ward set to cold. Never throws (a failure leaves that creature without the opening ward). */
export async function applyEnergyWardsWith(combatants, deps) {
  for (const combatant of combatants ?? []) {
    try {
      const item = energyWardItemOf(combatant?.actor);
      if (item) await setEnergyWard(combatant, item, ENERGY_WARD_START_TYPE, deps);
    } catch (err) {
      console.error(`pf2e-dungeon-crawl | #3336: ${combatant?.name}'s opening Energy Ward failed:`, err?.message ?? err);
    }
  }
}
