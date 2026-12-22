import { healApplyArgs } from "./heal-args.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";

// #3452 capability I: a hazard that heals itself, deactivates and resets (Aethusa's Prison). A leaf: the `heal` routine step (validation and the
// heal itself), the module-owned immunity effects ("gains immunity to that damage type until the hazard resets") and the reset. It never imports
// hazard-turn.mjs (which imports this file): `resetHazard` takes the combatant remover (`leaveHazard`) in its deps. Never imports dungeon-combat.mjs (#2388).
const MODULE_ID = "pf2e-dungeon-crawl";
export const HAZARD_IMMUNITY_FLAG = "hazardImmunity";
/** The damage types a hazard can gain an immunity to here: the four energy types the Prison's Energy Immunity text lists. */
export const IMMUNITY_TYPES = Object.freeze(["acid", "cold", "electricity", "fire"]);

const HEAL_FIELDS = new Set(["action", "amount", "thenResetAtMax", "ability"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);

/** The problems with a `{ action: "heal", amount, thenResetAtMax?, ability? }` step (empty when valid); `ability` pins the hazard's own action item the heal comes from, `{ name, descriptionHash }` (its traits ride on the heal, tests/heal-args-guard.test.mjs; a changed text is not run). */
export function validateHealStep(step) {
  if (!isObj(step)) return ["step must be an object"];
  const p = [];
  if (!(Number.isInteger(step.amount) && step.amount > 0)) p.push("amount must be a positive whole number");
  if (step.thenResetAtMax !== undefined && typeof step.thenResetAtMax !== "boolean") p.push("thenResetAtMax must be true or false");
  if (step.ability !== undefined && !(isObj(step.ability) && typeof step.ability.name === "string" && step.ability.name.trim() && /^[0-9a-f]{14}$/.test(String(step.ability.descriptionHash)) && Object.keys(step.ability).length === 2)) p.push("ability must be { name, descriptionHash } with a 14 hex digit hash");
  for (const k of Object.keys(step)) if (!HEAL_FIELDS.has(k)) p.push(`${k} is not a field of a heal step`);
  return p;
}

/** `{ value, max }` of the hazard's HP (`system.attributes.hp`, the same shape live and in the pack), or null when unreadable. */
export function hazardHp(actor) {
  const hp = actor?.system?.attributes?.hp;
  return Number.isFinite(hp?.value) && Number.isFinite(hp?.max) && hp.max > 0 ? { value: hp.value, max: hp.max } : null;
}

/** True only when the hazard's HP is readable and below its maximum (an unreadable HP is not below maximum: fail closed). */
export const isBelowMaxHp = (actor) => {
  const hp = hazardHp(actor);
  return hp !== null && hp.value < hp.max;
};

/**
 * Self-Repair: the hazard regains `amount` HP, capped at its maximum; hardness never applies to a heal (pf2e's applyDamage reduces only damage).
 * `item` is the hazard's own action item the heal comes from (its traits ride on the heal like every module heal).
 * Resolves to `{ healed, atMax }`: the HP regained and whether the hazard is at maximum afterwards. `atMax` is false when the HP cannot be read or the
 * heal failed while below maximum (nothing then resets). Never throws.
 */
export async function healHazard(actor, token, amount, item = undefined) {
  try {
    const hp = hazardHp(actor);
    if (!hp) return { healed: 0, atMax: false };
    const healed = Math.min(amount, Math.max(0, hp.max - hp.value));
    if (healed > 0) await actor.applyDamage(healApplyArgs({ amount: healed, token, item }));
    return { healed, atMax: hp.value + healed >= hp.max };
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: the hazard's heal failed:`, err?.message ?? err);
    return { healed: 0, atMax: false };
  }
}

/** The effect source for an immunity to `damageType`: an Immunity rule pf2e's IWR reads, marked with the module flag the reset looks for. */
export function immunityEffectSource(damageType) {
  return {
    name: `Immunity: ${damageType}`,
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: `hazard-immunity-${damageType}`,
      description: { value: `<p>The hazard is immune to ${damageType} damage until it resets.</p>` },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules: [{ key: "Immunity", type: [damageType] }],
    },
    flags: { [MODULE_ID]: { [HAZARD_IMMUNITY_FLAG]: damageType } },
  };
}

/** #3452: the hazard's own action item a step's `ability` pin names, only while its text still hashes to the pin; undefined otherwise (live `items` is a Collection, in the pack an array). */
export function pinnedAbilityItem(actor, ability) {
  const items = listOf(typeof actor?.items?.values === "function" ? actor.items.values() : actor?.items);
  const item = items.find((i) => i?.type === "action" && i.name === ability?.name);
  return item && descriptionHash(item.system?.description?.value) === ability.descriptionHash ? item : undefined;
}

const effectsOf = (actor) => listOf(typeof actor?.items?.values === "function" ? actor.items.values() : actor?.items).filter((i) => i?.type === "effect");
const immunityOf = (item) => item?.getFlag?.(MODULE_ID, HAZARD_IMMUNITY_FLAG) ?? item?.flags?.[MODULE_ID]?.[HAZARD_IMMUNITY_FLAG];
const immunityEffects = (actor) => effectsOf(actor).filter((e) => typeof immunityOf(e) === "string");

/** Whether `actor` carries the module's immunity effect for `damageType`. */
export function hasHazardImmunity(actor, damageType) {
  return immunityEffects(actor).some((e) => immunityOf(e) === damageType);
}

/** Adds the immunity effect for `damageType` (one of IMMUNITY_TYPES); false when it exists already or the type is not one of them. Never throws. */
export async function addHazardImmunity(actor, damageType) {
  try {
    if (!IMMUNITY_TYPES.includes(damageType) || hasHazardImmunity(actor, damageType)) return false;
    await actor.createEmbeddedDocuments("Item", [immunityEffectSource(damageType)]);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: adding the ${damageType} immunity failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * The reset: deletes every module immunity effect of the hazard (an unrelated effect stays), then the hazard leaves the combat through
 * `deps.leave(combat, hazardToken)` (hazard-turn.mjs leaveHazard); its maximum HP is untouched. Resolves to `{ left, cleared }`. Never throws.
 */
export async function resetHazard(combat, hazardToken, deps = {}) {
  let cleared = 0;
  let left = false;
  try {
    const ids = immunityEffects(hazardToken?.actor).map((e) => e.id);
    if (ids.length) {
      await hazardToken.actor.deleteEmbeddedDocuments("Item", ids);
      cleared = ids.length;
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: clearing the hazard's immunities failed:`, err?.message ?? err);
  }
  try {
    left = (await deps.leave?.(combat, hazardToken)) === true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: the reset could not remove the hazard from the combat:`, err?.message ?? err);
  }
  return { left, cleared };
}
