/**
 * #1872: Sustaining Steel (Magus feat 10, a `feat` item with actionType `free`, Trigger "You Cast a Spell using a spell
 * slot"). The pure rules: whether a cast used a spell slot, whether the actor is in the Arcane Cascade stance, and the
 * plan (heal, persistent-damage handling) the executor in dungeon-combat.mjs carries out. No Foundry API surface.
 *
 * Shapes read (pf2e 8.7.2 bundle): SpellPF2e#rank is the cast rank (54452), `isCantrip` (54496) / `isFocusSpell` (54499)
 * and `system.traits.value` an Array; SpellcastingEntryPF2e `system.prepared.value` (55040-55060); `actor.itemTypes.effect`
 * and `.condition` Arrays; a persistent-damage condition's `system.persistent.damageType` (string) and `dc` (number).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { ARCANE_CASCADE_STANCE_SLUG } from "./spellstrike.mjs";

/** descriptionHash of the real 8.7.2 item text; a changed text disables the row. */
export const SUSTAINING_STEEL_HASH = "01a55d8c0ed2c7";

const traitsOf = (spell) => {
  const t = spell?.system?.traits?.value ?? (spell?.traits instanceof Set ? [...spell.traits] : spell?.traits);
  return Array.isArray(t) ? t : t instanceof Set ? [...t] : [];
};

/**
 * True when casting `spell` from `entry` spends a spell slot: only a prepared or spontaneous entry has slots; a cantrip,
 * a focus spell, a staff (charges), innate or focus entry and a ritual spend none. Missing data is never counted.
 */
export function isSlotCast(entry, spell) {
  if (!entry || !spell) return false;
  const type = entry.system?.prepared?.value;
  if (type !== "prepared" && type !== "spontaneous") return false;
  const traits = traitsOf(spell);
  if (spell.isCantrip === true || traits.includes("cantrip")) return false;
  if (spell.isFocusSpell === true || traits.includes("focus")) return false;
  if (spell.system?.ritual) return false;
  return true;
}

/**
 * Whether `actor` carries the `Stance: Arcane Cascade` effect: true, false (the effects are readable and none is the
 * stance), or null (the effects cannot be read). The item's slug is `system.slug`, absent in the pack JSON, so a name
 * match covers a source-shaped effect.
 */
export function inArcaneCascade(actor) {
  const effects = actor?.itemTypes?.effect;
  if (!effects || typeof effects[Symbol.iterator] !== "function") return null;
  return [...effects].some((i) => i?.slug === ARCANE_CASCADE_STANCE_SLUG || (!i?.slug && String(i?.name ?? "").trim().toLowerCase() === "stance: arcane cascade"));
}

/** The persistent-damage conditions on `actor` of the given damage types. */
export function persistentConditions(actor, types) {
  const list = actor?.itemTypes?.condition ?? actor?.conditions;
  if (!list || typeof list[Symbol.iterator] !== "function") return [];
  return [...list].filter((c) => (c?.slug ?? c?.system?.slug) === "persistent-damage" && types.includes(c?.system?.persistent?.damageType));
}

/**
 * The plan for `item` after a cast of `spell` at `rank`: null unless the item's text matches the pin, a slot paid for the
 * cast, the stance is readable, the rank is a positive integer and there is something to do (HP below maximum, persistent
 * void damage, or, for a vitality or void spell, persistent vitality damage). `heal` is the rank, doubled in the stance.
 */
export function sustainingSteelPlan({ actor, item, spell, rank, slotCast } = {}) {
  if (descriptionHash(item?.system?.description?.value) !== SUSTAINING_STEEL_HASH) return null;
  if (slotCast !== true) return null;
  const doubled = inArcaneCascade(actor);
  if (doubled === null) return null;
  if (!Number.isInteger(rank) || rank < 1) return null;
  const hp = actor?.system?.attributes?.hp;
  const hurt = typeof hp?.value === "number" && typeof hp?.max === "number" && hp.value < hp.max;
  const traits = traitsOf(spell);
  const auto = traits.includes("vitality") || traits.includes("void");
  const voidDamage = persistentConditions(actor, ["void"]).length > 0;
  const vitalityDamage = auto && persistentConditions(actor, ["vitality"]).length > 0;
  if (!hurt && !voidDamage && !vitalityDamage) return null;
  return { heal: doubled ? rank * 2 : rank, doubled, persistent: { rollTypes: ["void"], autoTypes: auto ? ["vitality", "void"] : [] } };
}
