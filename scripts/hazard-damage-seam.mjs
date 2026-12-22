import { IMMUNITY_TYPES, hasHazardImmunity } from "./hazard-reset.mjs";

// #3452: the one seam between the applyDamage wrapper (reaction-intercept.mjs) and the hazard reactions that trigger on "the hazard takes damage"
// (Aethusa's Prison: Lockdown Protocol, Energy Immunity). A leaf: the wrapper imports only this file, and installHazardReactions registers the real
// handler (hazard-reaction-runtime.mjs onHazardDamaged) at ready, so the wrapper never pulls the trap and combat modules in (#2388).
// The damage is read from the applyDamage ARGS, never from an update diff (v14: a flag write in a diff is a ForcedDeletion object).
const MODULE_ID = "pf2e-dungeon-crawl";
let handler = null;

/** Registers (or, with null, clears) the handler `(actor, { types, amount }) => Promise`. */
export function setHazardDamageHandler(fn) {
  handler = typeof fn === "function" ? fn : null;
}

/**
 * What the hazard takes from one applyDamage call: `{ types, amount }`, or null when it takes nothing this seam models. `args.damage` is a DamageRoll
 * live: `instances` an ARRAY of DamageInstance, each with a string `type` and a numeric `total` (a plain number is a heal or an HP-bar edit: no type, no trigger).
 * Only an instance of one of the four energy types the Prison's text names counts, and not one the hazard is already immune to; `amount` is their total less the
 * hazard's hardness (`system.attributes.hardness`, a number live and in the pack), so damage the hardness absorbs entirely triggers nothing (the HP change itself
 * is not readable at this seam, so this is the reading of what pf2e will take).
 */
export function hazardDamageOf(actor, args) {
  const roll = args?.damage;
  if (!roll || typeof roll !== "object") return null;
  const hit = Array.from(roll.instances ?? []).filter((i) => IMMUNITY_TYPES.includes(i?.type) && Number(i.total) > 0 && !hasHazardImmunity(actor, i.type));
  if (!hit.length) return null;
  const hardness = Math.abs(Number(actor?.system?.attributes?.hardness)) || 0;
  const amount = hit.reduce((sum, i) => sum + Number(i.total), 0) - hardness;
  return amount > 0 ? { types: [...new Set(hit.map((i) => i.type))], amount } : null;
}

/** Called by the applyDamage wrapper after the damage landed, for any actor: only a hazard with a registered handler goes on. Never throws. */
export async function forwardHazardDamage(actor, args) {
  try {
    if (actor?.type !== "hazard" || !handler) return;
    const taken = hazardDamageOf(actor, args);
    if (taken) await handler(actor, taken);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: the hazard damage seam failed:`, err?.message ?? err);
  }
}
