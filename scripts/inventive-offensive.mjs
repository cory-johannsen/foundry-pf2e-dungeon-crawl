/**
 * #3360: how Inventive Offensive ends (pf2e 8.7.2 leaves it as text). The effect adds one or two traits to a held weapon (two ItemAlterations
 * predicated on `item:hands-held > 0`, so an unwielded weapon loses them on its own for as long as the effect stays); the text says the
 * traits last "until you successfully hit and deal damage with the weapon", "only while you wield it", and "only one weapon modified in
 * this way at any time". The effect is `endsWithCombat` (allow-list flag, swept at combat end), so this leaf adds the other three endings:
 *
 * - the chosen weapon's damage card (a hit that deals damage) deletes the effect; another weapon's card, or an attack with no damage
 *   card (a miss), leaves it;
 * - the chosen weapon stops being held (`updateItem`: carryType leaves "held", or handsHeld falls to 0) deletes it, and a later re-hold does
 *   not bring it back;
 * - a new use deletes the older effect on the same actor (`createItem`).
 *
 * Never imports dungeon-combat.mjs (#2388). Active GM client only; each damage card once.
 */
import { isActiveGmClient, damageCardAttacker } from "./combat-primitives.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const EFFECT_SLUG = "effect-inventive-offensive";
const WEAPON_FLAG = "inventiveOffensiveWeapon";

const slugOf = (item) => item?.system?.slug ?? item?.slug ?? String(item?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const isInventive = (item) => item?.type === "effect" && slugOf(item) === EFFECT_SLUG; // the pack JSON has no system.slug: slugOf derives it from the name

/** The actor's Inventive Offensive effects (normally zero or one). Live: `itemTypes.effect` is an Array; a stub may only have `items`. */
export function inventiveEffectsOf(actor) {
  const effects = Array.isArray(actor?.itemTypes?.effect) ? actor.itemTypes.effect : Array.from(actor?.items ?? []).filter((i) => i?.type === "effect");
  return effects.filter(isInventive);
}

/** The chosen weapon's item id: `flags.pf2e.rulesSelections.inventiveOffensiveWeapon` (live), else the `flags.system` mirror the pack's own selectors read. */
export function chosenWeaponId(effect) {
  const read = (scope) => effect?.flags?.[scope]?.rulesSelections?.[WEAPON_FLAG];
  const id = read("pf2e") ?? read("system");
  return typeof id === "string" && id ? id : null;
}

/** The weapon item id a damage card was rolled with: `message.item`, else the last segment of `flags.pf2e.origin.item`'s UUID (`Actor.<a>.Item.<id>`). */
export function weaponIdOfCard(message) {
  if (typeof message?.item?.id === "string") return message.item.id;
  const uuid = message?.flags?.pf2e?.origin?.item ?? message?.flags?.pf2e?.origin?.uuid;
  return typeof uuid === "string" && uuid.includes("Item.") ? uuid.split("Item.").pop() : null;
}

const handled = new Set();

/** A damage card from the chosen weapon ends the effect. Returns the number of effects deleted. Never throws. */
export async function endOnDamage(message, deps = {}) {
  try {
    if (!(deps.isGm ?? isActiveGmClient)()) return 0;
    if (message?.flags?.pf2e?.context?.type !== "damage-roll") return 0;
    const weaponId = weaponIdOfCard(message);
    if (!weaponId) return 0;
    if (message.id && handled.has(message.id)) return 0;
    const attacker = (deps.attackerOf ?? damageCardAttacker)(message);
    const hit = inventiveEffectsOf(attacker).filter((e) => chosenWeaponId(e) === weaponId);
    if (message.id) {
      handled.add(message.id);
      if (handled.size > 200) handled.delete(handled.values().next().value);
    }
    for (const e of hit) await e.delete();
    return hit.length;
  } catch (err) {
    console.error(`${MODULE_ID} | #3360: ending Inventive Offensive on damage failed:`, err?.message ?? err);
    return 0;
  }
}

/** The update's new carry state, nested (`system.equipped.*`) or flattened (`"system.equipped.carryType"`): `{carryType, handsHeld}` with undefined for an untouched field. */
function equippedChange(changes) {
  const nested = changes?.system?.equipped;
  const pick = (key) => nested?.[key] ?? changes?.[`system.equipped.${key}`];
  return { carryType: pick("carryType"), handsHeld: pick("handsHeld") };
}

/** The chosen weapon stops being held (carryType leaves "held", or handsHeld becomes 0) ends the effect on its owner. Returns the number deleted. Never throws. */
export async function endOnUnwield(item, changes, deps = {}) {
  try {
    if (!(deps.isGm ?? isActiveGmClient)()) return 0;
    if (item?.type !== "weapon") return 0;
    const { carryType, handsHeld } = equippedChange(changes);
    const unheld = (typeof carryType === "string" && carryType !== "held") || handsHeld === 0;
    if (!unheld) return 0;
    const hit = inventiveEffectsOf(item.actor ?? item.parent).filter((e) => chosenWeaponId(e) === item.id);
    for (const e of hit) await e.delete();
    return hit.length;
  } catch (err) {
    console.error(`${MODULE_ID} | #3360: ending Inventive Offensive on unwield failed:`, err?.message ?? err);
    return 0;
  }
}

/** One weapon at a time: deletes every Inventive Offensive effect on `actor` except `keepId`. Returns the number deleted. Never throws. */
export async function replacePrevious(actor, keepId, deps = {}) {
  try {
    if (!(deps.isGm ?? isActiveGmClient)()) return 0;
    const older = inventiveEffectsOf(actor).filter((e) => e.id !== keepId);
    for (const e of older) await e.delete();
    return older.length;
  } catch (err) {
    console.error(`${MODULE_ID} | #3360: replacing the previous Inventive Offensive failed:`, err?.message ?? err);
    return 0;
  }
}

/** Combat end needs no hook here: the effect carries the allow-list's `endsWithCombat` flag, which the combat-end sweep already deletes. */
export function registerInventiveOffensiveHooks() {
  Hooks.on("createChatMessage", (message) => void endOnDamage(message));
  Hooks.on("updateItem", (item, changes) => void endOnUnwield(item, changes));
  Hooks.on("createItem", (item) => {
    if (isInventive(item)) void replacePrevious(item.actor ?? item.parent, item.id);
  });
}
