import { healApplyArgs } from "./heal-args.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";

// #3452 capability I: a hazard that heals itself, deactivates and resets (Aethusa's Prison). A leaf: the `heal` routine step (validation and the
// heal itself), the immunity ("gains immunity to that damage type until the hazard resets": the prison's own Energy Immunity toggles, #3700) and the reset. It never imports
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
    if (healed > 0) await actor.applyDamage(healApplyArgs({ amount: healed, token, item })); // dmg-reaction: heal hazard healing
    return { healed, atMax: hp.value + healed >= hp.max };
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: the hazard's heal failed:`, err?.message ?? err);
    return { healed: 0, atMax: false };
  }
}

/** #3452: the hazard's own action item a step's `ability` pin names, only while its text still hashes to the pin; undefined otherwise (live `items` is a Collection, in the pack an array). */
export function pinnedAbilityItem(actor, ability) {
  const items = listOf(typeof actor?.items?.values === "function" ? actor.items.values() : actor?.items);
  const item = items.find((i) => i?.type === "action" && i.name === ability?.name);
  return item && descriptionHash(item.system?.description?.value) === ability.descriptionHash ? item : undefined;
}

const itemsOf = (actor) => listOf(typeof actor?.items?.values === "function" ? actor.items.values() : actor?.items);
const optionOf = (damageType) => `energy-immunity-${damageType}`;
const ALL_OPTIONS = IMMUNITY_TYPES.map(optionOf);
const rulesOf = (item) => (Array.isArray(item?.system?.rules) ? item.system.rules : []);
const isToggle = (r, option) => r?.key === "RollOption" && r.option === option;

/** The actor's own item carrying the pack's toggleable RollOption rule `option` (the prison's Energy Immunity item), as `{ item, index }`, or null. */
function findToggle(actor, option) {
  for (const item of itemsOf(actor)) {
    const index = rulesOf(item).findIndex((r) => isToggle(r, option));
    if (index >= 0) return { item, index };
  }
  return null;
}

/** Whether the toggle is on: the rule's own `value` is true, or pf2e's prepared roll option says so (the live actor re-prepares after the item update). */
function toggleOn(actor, option) {
  const found = findToggle(actor, option);
  return (found !== null && rulesOf(found.item)[found.index].value === true) || actor?.rollOptions?.all?.[option] === true;
}

/** Old builds (before #3700) gave the immunity as a module effect item; pf2e dropped it silently (the prison's own Energy Immunity makes it immune to effects). Only used to sweep leftovers. */
const legacyEffects = (actor) => itemsOf(actor).filter((i) => i?.type === "effect" && typeof (i.getFlag?.(MODULE_ID, HAZARD_IMMUNITY_FLAG) ?? i.flags?.[MODULE_ID]?.[HAZARD_IMMUNITY_FLAG]) === "string");

/** Whether `actor` (the damaged actor: an unlinked token's synthetic actor) has the prison's own Energy Immunity toggle on for `damageType`. */
export function hasHazardImmunity(actor, damageType) {
  return IMMUNITY_TYPES.includes(damageType) && toggleOn(actor, optionOf(damageType));
}

/**
 * Turns on the hazard's own Energy Immunity toggle (a RollOption rule `energy-immunity-<type>` on its Energy Immunity item; its Immunity rule for the type is
 * predicated on it) through pf2e's `actor.toggleRollOption("all", option, true)`, which updates that item on the actor it is called on. An effect item cannot do
 * this: the prison's own custom Immunity makes it immune to effects, so pf2e drops the item silently. Then READS the state back.
 * Resolves to `{ ok: true }` or `{ ok: false, reason }`: "unknown-type", "no-toggle" (no such rule on the actor), "already", "not-applied" (it did not take), "error". Never throws.
 */
export async function addHazardImmunity(actor, damageType) {
  try {
    if (!IMMUNITY_TYPES.includes(damageType)) return { ok: false, reason: "unknown-type" };
    const option = optionOf(damageType);
    const found = findToggle(actor, option);
    if (!found) return { ok: false, reason: "no-toggle" };
    if (toggleOn(actor, option)) return { ok: false, reason: "already" };
    if (typeof actor.toggleRollOption === "function") await actor.toggleRollOption("all", option, true);
    else {
      const rules = rulesOf(found.item).map((r) => ({ ...r }));
      rules[found.index].value = true;
      await found.item.update({ "system.rules": rules });
    }
    return toggleOn(actor, option) ? { ok: true } : { ok: false, reason: "not-applied" };
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: adding the ${damageType} immunity failed:`, err?.message ?? err);
    return { ok: false, reason: "error" };
  }
}

/**
 * The reset: turns the four Energy Immunity toggles back off in one update of the item that carries them (no other rule is touched), deletes any module
 * immunity effect an earlier build left, then the hazard leaves the combat through `deps.leave(combat, hazardToken)` (hazard-turn.mjs leaveHazard); its
 * maximum HP is untouched. Resolves to `{ left, cleared }` (`cleared`: toggles turned off plus leftover effects deleted). Never throws.
 */
export async function resetHazard(combat, hazardToken, deps = {}) {
  let cleared = 0;
  let left = false;
  const actor = hazardToken?.actor;
  try {
    for (const item of itemsOf(actor)) {
      const rules = rulesOf(item).map((r) => ({ ...r }));
      const on = rules.filter((r) => r.key === "RollOption" && ALL_OPTIONS.includes(r.option) && r.value === true);
      if (!on.length) continue;
      for (const r of on) r.value = false;
      await item.update({ "system.rules": rules });
      cleared += on.length;
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: clearing the hazard's immunities failed:`, err?.message ?? err);
  }
  try {
    const ids = legacyEffects(actor).map((e) => e.id);
    if (ids.length) {
      await actor.deleteEmbeddedDocuments("Item", ids);
      cleared += ids.length;
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: clearing the hazard's old immunity effects failed:`, err?.message ?? err);
  }
  try {
    left = (await deps.leave?.(combat, hazardToken)) === true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3452: the reset could not remove the hazard from the combat:`, err?.message ?? err);
  }
  return { left, cleared };
}
