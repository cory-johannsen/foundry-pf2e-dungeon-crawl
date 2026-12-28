/**
 * #2827: Share Life in the RAW order. Pack text (pf2e 8.7.2): "The target takes half damage from all effects that deal Hit Point damage, and you take the
 * remainder of the damage. When you take damage through this link, you don't apply any resistances, weaknesses, or other abilities you have to that damage;
 * you simply take that amount of damage. ... If either you or the target is reduced to 0 Hit Points, any damage from this spell is resolved and then the spell ends."
 * The system's own half-damage button halves the `DamageRoll` (`roll.alter(0.5, 0)`) and THEN `applyDamage` runs the host's IWR; this seam does the same for a host with
 * a live bonded guardian: the host's half goes into the original `applyDamage` (its IWR applies as the system does), the guardian takes the remainder (the damage
 * before IWR minus the host's half) as a plain HP loss through share-life.mjs's marked write. A number, `skipIWR` or `final: true` call has no IWR and halves with
 * floor(n / 2). Called from the `applyDamage` wrapper in reaction-intercept.mjs, outside the IWR adjust window, once per call. share-life.mjs's HP-diff pair stands
 * down while the call is in flight and remains the fallback for direct HP writes.
 *
 * NAMED LIMITS: only the active GM's client splits here (a guardian write needs the GM); another client's `applyDamage` falls to the HP-diff pair (the old D1 order).
 * The rounding of `DamageRoll#alter(0.5, 0)` is the system's own (the remainder is `roll.total - half.total`, so the two shares always sum to the damage). A host
 * immune to the damage takes 0 and the guardian still takes the unreduced other half (the specifier's reading of "the remainder of the damage").
 * NAMED LIMIT (#4071): pf2e's own `DamageRoll#alter` logs 'Failed to parse damage formula ""' (once per instance) and '"{}"' (once) to the console while it builds the halved roll
 * (Roll.fromTerms constructs with an empty formula); its own half-damage button (chat-message/helpers.ts `roll.alter`) logs the same. The module calls alter ONCE per bonded
 * application, only for a host with a live guardian and a roll with terms, and does not suppress the system's logging.
 * Imports no combat module (#2388).
 */
import { guardiansBondedTo } from "./bond.mjs";
import { whisperGmContent } from "./combat-primitives.mjs";
import { findGuardian, isActiveGm, markSeamInFlight, isSeamInFlight, writeGuardianShare } from "./share-life.mjs";

export { isSeamInFlight };
const MODULE_ID = "pf2e-dungeon-crawl";
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const hpTotal = (actor) => {
  const hp = actor?.system?.attributes?.hp;
  return (isNum(hp?.value) ? hp.value : 0) + (isNum(hp?.temp) ? hp.temp : 0);
};

/** #4071: false for a roll whose formula is empty (`""`, `{}`) or that lists no instances; a double with neither field is taken as having terms. */
const hasDamageTerms = (damage) => {
  if (typeof damage.formula === "string" && ["", "{}"].includes(damage.formula.trim())) return false;
  return !(Array.isArray(damage.instances) && damage.instances.length === 0);
};

/** `{ args, remainder, total }` for a positive damage call the seam halves, or null (healing, zero, an unreadable shape). Pure. */
export function planHalving(args) {
  const damage = args?.damage;
  if (typeof damage === "number") {
    if (!isNum(damage)) return null;
    const total = Math.trunc(damage);
    if (total <= 0) return null;
    const half = Math.floor(total / 2);
    return { args: { ...args, damage: half }, remainder: total - half, total };
  }
  if (!damage || typeof damage !== "object" || !isNum(damage.total) || damage.total <= 0) return null;
  const total = damage.total;
  if (args.skipIWR || args.final) {
    const half = Math.floor(total / 2);
    return { args: { ...args, damage: half }, remainder: Math.trunc(total) - half, total };
  }
  if (typeof damage.alter !== "function") return null;
  // #4071: a roll with no formula or no instances is never altered (alter() rebuilds it and pf2e's DamageRoll.parse logs 'Failed to parse damage formula')
  if (!hasDamageTerms(damage)) return null;
  const halved = damage.alter(0.5, 0);
  if (!halved || !isNum(halved.total)) return null;
  return { args: { ...args, damage: halved }, remainder: Math.max(0, Math.trunc(total - halved.total)), total };
}

const note = (deps, html) => Promise.resolve((deps.whisper ?? whisperGmContent)(html)).catch(() => {});

/**
 * Runs `callOriginal(args)` (the wrapper's IWR-adjusted original `applyDamage`) with the host's half, then writes the guardian's remainder. `deps`: `isActiveGm()`,
 * `guardiansBondedTo(scene, hostTokenId)`, `whisper(html)`. Anything that is not a damaging hit on a host with a live bonded guardian goes to `callOriginal(args)` unchanged.
 * A failing guardian write is a GM note, never a lost hit. Returns the original's result.
 */
export async function shareLifeApplyDamage(actor, args, callOriginal, deps = {}) {
  let plan = null;
  let found = null;
  try {
    if (actor && (deps.isActiveGm ?? (() => isActiveGm(deps)))()) {
      // #4071: the bond is looked up FIRST; the roll is only read and altered for a host with a live guardian (every other applyDamage is passed straight through)
      found = findGuardian(actor, { guardiansBondedTo, ...deps });
      plan = found ? planHalving(args) : null;
      if (!plan || plan.remainder <= 0) found = null;
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2827: reading the Share Life bond failed, applying the damage as is:`, err?.message ?? err);
    found = null;
  }
  if (!found) return callOriginal(args);
  const hostBefore = hpTotal(actor);
  const clear = markSeamInFlight(actor);
  let result;
  try {
    result = await callOriginal(plan.args);
  } finally {
    clear();
  }
  const ga = found.guardian.actor;
  const hostName = esc(found.hostToken.name ?? actor.name);
  const guardianName = esc(found.guardian.name ?? ga.name);
  const hostLost = Math.max(0, hostBefore - hpTotal(actor));
  try {
    const share = await writeGuardianShare(ga, plan.remainder);
    const hostZero = (actor.system?.attributes?.hp?.value ?? 1) <= 0;
    const ends = hostZero || share.guardianZero ? ` ${hostZero ? hostName : guardianName} is at 0 Hit Points: Share Life ends.` : "";
    await note(deps, `<p><strong>Share Life:</strong> ${plan.total} damage to ${hostName}: ${hostName} takes half and then its own resistances and weaknesses (${hostLost} lost), ${guardianName} takes ${plan.remainder} (no resistances).${ends}</p>`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #2827: writing ${guardianName}'s share failed:`, err?.message ?? err);
    await note(deps, `<p><strong>Share Life:</strong> ${guardianName}'s ${plan.remainder} damage could not be applied: take it off its Hit Points by hand.</p>`);
  }
  return result;
}
