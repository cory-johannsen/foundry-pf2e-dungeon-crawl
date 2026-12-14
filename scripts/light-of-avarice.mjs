/**
 * #2353: Light of Avarice (the Nalfeshnee, pf2e 8.7.2, 2 actions, once per hour). The rules half every other Light of Avarice
 * file shares: the constants the ability's own text states, the item and creature predicates, the glow flag and the two effect
 * sources (the module effect that grants Sickened and Slowed, and the 24-hour immunity). A leaf: it imports no combat code.
 *
 * "Beams of unholy light shoot from the nalfeshnee toward four items within 60 feet. If someone is holding or wearing a
 * targeted item, they can keep it from being affected with a successful Reflex DC 34 save. For 1 minute, the affected items
 * glow in nauseating colors. Any non-demon is Sickened 2 and Slowed 1 as long as it holds, wears, or touches a glowing item.
 * Recovering from the sickness requires a successful Will DC 29 save instead of a Fortitude save. Ending the sickness this way
 * ends the slowed condition and makes the creature temporarily immune to Light of Avarice for 24 hours. If the creature
 * removes or drops the item, both conditions end immediately but the creature doesn't become immune."
 *
 * Live shape (Foundry 14, pf2e 8.7.2, read-only live query): `item.system.equipped` is an object `{ carryType, handsHeld, ... }`
 * (a compendium item has none); `actor.items` is an EmbeddedCollection; `actor.traits` is a Set built from `system.traits.value`
 * (an Array). Every read here accepts either trait shape and a Collection or an Array of items.
 */
import { LIGHT_OF_AVARICE_FLAG } from "./stolen-items.mjs";
import { LOOTABLE_ITEM_TYPES } from "./treasure.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
/** The item flag that makes an item glow (`stolen-items.mjs` #1979 reads it): `{ sourceTokenId, expiresAtWorldTime, combatId?, expiresAtRound? }`. */
export const GLOW_FLAG = LIGHT_OF_AVARICE_FLAG;
/** The flag on the module effect (one per creature and glowing item): `{ itemId, sourceTokenId, sickenedValue, retchDc, touched? }`. */
export const EFFECT_FLAG = "lightOfAvariceEffect";
/** The flag on the 24-hour immunity effect. */
export const IMMUNE_FLAG = "lightOfAvariceImmune";
/** The pack hash of the reviewed Light of Avarice text (the table entry's `fixture.descriptionHash`; a test keeps them equal). */
export const LIGHT_OF_AVARICE_HASH = "185da1ff8a8ae6";

/**
 * The numbers the ability's own text states (and PF2e's round length): Sickened 2, Slowed 1, Will DC 29, a 24-hour immunity,
 * 6 seconds to a round. The Reflex DC 34, the 60 feet, the four items and the 1 minute live in the reviewed table step.
 */
export const LOA = Object.freeze({ sickened: 2, slowed: 1, retchDc: 29, immunityHours: 24, secondsPerRound: 6 });

/** A Foundry Collection (values), an Array or a Set, as an array. */
export const asArray = (c) => (c == null ? [] : Array.from(c?.contents ?? c));

/** This module's flag off a document: the live `getFlag`, else the plain `flags` object (never throws). */
export function readFlag(doc, key) {
  if (!doc) return undefined;
  try {
    if (typeof doc.getFlag === "function") {
      const v = doc.getFlag(MODULE_ID, key);
      if (v !== undefined) return v;
    }
  } catch {
    return undefined;
  }
  return doc.flags?.[MODULE_ID]?.[key];
}

/** Whether the item is a physical item the ability can target (`LOOTABLE_ITEM_TYPES`). */
export const isPhysical = (item) => LOOTABLE_ITEM_TYPES.includes(item?.type);

/**
 * Held (in at least one hand) or worn, the system's own `isHeld` / `isWorn` (pf2e 8.7.2: `handsHeld` is the equipped hands when
 * `carryType` is "held", defaulting to 1). A stowed, dropped or implanted item is not held. Never throws.
 */
export function isHolding(item) {
  const equipped = item?.system?.equipped;
  if (!equipped || typeof equipped !== "object") return false;
  if (equipped.carryType === "worn") return true;
  return equipped.carryType === "held" && (equipped.handsHeld ?? 1) > 0;
}

/** Whether the creature has the demon trait: the live Set, or the `system.traits.value` Array. */
export function isDemon(actor) {
  try {
    if (typeof actor?.traits?.has === "function" && actor.traits.has("demon")) return true;
  } catch {
    // fall through to the Array
  }
  const list = actor?.system?.traits?.value;
  return Array.isArray(list) && list.includes("demon");
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The glow flag on an item, or null. */
export function glowOf(item) {
  const flag = readFlag(item, GLOW_FLAG);
  return isObject(flag) ? flag : null;
}

/** Whether the item glows right now: a flag whose world-time expiry is still ahead (whoever lit it). */
export function isGlowing(item, now) {
  const flag = glowOf(item);
  return !!flag && Number.isFinite(flag.expiresAtWorldTime) && Number.isFinite(now) && flag.expiresAtWorldTime > now;
}

/**
 * The glow flag: the first two keys are the ones Claim Wealth (#1979) reads; the extras are for the clocks. "For 1 minute" is
 * `seconds` of world time, and the same span in rounds (a round is 6 seconds, PF2e RAW) for the combat clock.
 */
export function glowFlag({ tokenId, now, round, combatId, seconds }) {
  const flag = { sourceTokenId: tokenId, expiresAtWorldTime: now + seconds };
  if (combatId != null && Number.isFinite(round)) {
    flag.combatId = combatId;
    flag.expiresAtRound = round + Math.ceil(seconds / LOA.secondsPerRound);
  }
  return flag;
}

/** The module's Light of Avarice effects on an actor (one per glowing item), live items. */
export function lightEffectsOn(actor) {
  return asArray(actor?.items).filter((i) => i?.type === "effect" && isObject(readFlag(i, EFFECT_FLAG)));
}

/** Whether the creature carries a live (not expired) immunity effect. */
export function immunityOn(actor) {
  return asArray(actor?.items).some((i) => i?.type === "effect" && !!readFlag(i, IMMUNE_FLAG) && i.isExpired !== true);
}

const grant = (slug, value) => ({ key: "GrantItem", uuid: conditionItemUuid(slug), inMemoryOnly: true, alterations: [{ mode: "override", property: "badge-value", value }] });

/**
 * The effect that makes one holder Sickened and Slowed for one glowing item: the `GrantItem` + `badge-value` pattern of the other
 * module effects (until-healed.mjs), unlimited (the glow, not the effect, runs the clock). `touched` marks a creature that was only
 * handed the item (the touch ends when the item's equipped state changes).
 */
export function conditionEffectSource({ item, sourceTokenId, sickenedValue = LOA.sickened, retchDc = LOA.retchDc, holderName = null, touched = false }) {
  const flag = { itemId: item?.id ?? null, sourceTokenId: sourceTokenId ?? null, sickenedValue, retchDc, ...(touched ? { touched: true } : {}) };
  return {
    name: `Effect: Light of Avarice (${item?.name ?? "an item"})`,
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: "effect-light-of-avarice",
      description: { value: `<p>${holderName ?? "This creature"} holds, wears or touches ${item?.name ?? "an item"} glowing with Light of Avarice: Sickened ${sickenedValue} and Slowed ${LOA.slowed} as long as it does. Recovering from the sickness takes a Will DC ${retchDc} save instead of a Fortitude save.</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      rules: [grant("sickened", sickenedValue), grant("slowed", LOA.slowed)],
    },
    flags: { [MODULE_ID]: { [EFFECT_FLAG]: flag } },
  };
}

/** The 24-hour immunity effect ("temporarily immune to Light of Avarice for 24 hours"), started at `worldTime`. */
export function immunityEffectSource({ worldTime }) {
  return {
    name: "Effect: Immune to Light of Avarice",
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: "effect-light-of-avarice-immunity",
      description: { value: `<p>Temporarily immune to Light of Avarice for ${LOA.immunityHours} hours.</p>` },
      duration: { value: LOA.immunityHours, unit: "hours", sustained: false, expiry: null },
      start: { value: worldTime, initiative: null },
      rules: [],
    },
    flags: { [MODULE_ID]: { [IMMUNE_FLAG]: { grantedAt: worldTime } } },
  };
}

/** Whether `item` is the reviewed Light of Avarice action (by name and the hash of its text). Used to keep it out of the report-only save list. */
export function isLightOfAvariceAction(item) {
  return item?.name === "Light of Avarice" && descriptionHash(item?.system?.description?.value) === LIGHT_OF_AVARICE_HASH;
}
