// #2543: maps a chat message a player rolled from the PF2e sheet to the combat sound slot the module's own
// (AI-controlled) path plays for the same event. Pure: no Foundry globals, no playing. The hook that plays the
// slot is human-combat-sound-hook.mjs.
//
// Live shapes (read-only from chat history, pf2e 8.7.2):
//  - flags.pf2e.context.options is an Array of strings (a Set on an in-memory context; both are read);
//  - a Strike attack is context.type "attack-roll" with `item:type:weapon` or `item:type:melee`, a `ranged`
//    option for a ranged Strike, `item:group:<group>` and `item:damage:type:<type>`;
//  - a SPELL attack is also context.type "attack-roll" (never "spell-attack-roll") with `item:type:spell` and
//    flags.pf2e.origin.type "spell";
//  - a spell's save is context.type "saving-throw" with flags.pf2e.origin.type "spell" (the same origin shape a
//    save against an action or feat has, with type "action" / "feat");
//  - a heal is a "damage-roll" whose rolls[0].kinds is a Set holding "healing" (and also "damage" for a spell like
//    Heal, whose effect depends on the target: decided by the target actors, see below).
//
// Heal-like spells (kinds hold "damage" AND "healing", system.damage[0].type "vitality") act by TARGET: pf2e's
// vitality damage affects a creature whose DERIVED `system.attributes.hp.negativeHealing` is true (undead / void
// healing) and heals the rest. The sheet roll carries no target (context.target is null), so the caller passes the
// resolved `targetActors`. Any affected target -> the spell-hit slot of the damage type (spellSlotKey("hit", type));
// every target readable and unaffected -> "heal"; no target, or an unreadable one (the compendium/source shape has
// only hp.details "void healing", no negativeHealing) -> null. One sound per message, so a mixed emanation plays the
// damage slot (owner-review point). The undead's own save against the spell is a separate message that also plays
// the spell-save slot, so two sounds can follow one cast (owner-review point; neither is suppressed).
// `message.item` can be null for a message from another actor, so the options are read first and the item second.
//
// #2974: a spell CAST CARD (flags.pf2e.origin.type "spell", no context) for a spell that rolls nothing plays its cast
// category slot (spell-cast-sounds.mjs); a spell with damage, a save or an attack leaves the sound to its own rolls.
import { strikeSlotKey, spellAttackSlotKey, spellSaveSlotKey } from "./dungeon-sound.mjs";
import { spellDamageType, spellSlotKey } from "./sound-slots.mjs";
import { attackIsSneakAttack } from "./npc-own-event.mjs";
import { castSlotForMessage } from "./spell-cast-sounds.mjs";

const OUTCOMES = new Set(["criticalSuccess", "success", "failure", "criticalFailure"]);

const asList = (v) => (Array.isArray(v) ? v : v instanceof Set ? [...v] : []);
const optionValue = (options, prefix) => {
  const hit = options.find((o) => typeof o === "string" && o.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
};
const lower = (v) => (typeof v === "string" && v ? v.toLowerCase() : null);

/** Weapon damage type: the roll options (live) first, then a real weapon's `system.damage.damageType`, then a monster strike's `system.damageRolls`. */
function weaponDamageType(options, item) {
  return (
    lower(optionValue(options, "item:damage:type:")) ??
    lower(item?.system?.damage?.damageType) ??
    lower(Object.values(item?.system?.damageRolls ?? {})[0]?.damageType) ??
    null
  );
}

/** true = damaged by vitality (negativeHealing), false = healed, null = unknown (unreadable; fail closed). */
function vitalityAffects(actor) {
  const flag = actor?.system?.attributes?.hp?.negativeHealing;
  return typeof flag === "boolean" ? flag : null;
}

/** Heal-like spell: the slot for the target outcome, or null when no target can be read. */
function healLikeSlot(damageType, targetActors) {
  const outcomes = asList(targetActors).map(vitalityAffects);
  if (outcomes.includes(true)) return spellSlotKey("hit", damageType);
  if (outcomes.length > 0 && outcomes.every((o) => o === false)) return "heal";
  return null;
}

/**
 * The slot key to play for a player's chat message, or null (nothing to play).
 * `originSpellDamageType` (optional) is the damage type read from the origin spell by the caller, used for a spell
 * save whose options carry none. `targetActors` (optional) are the actors the spell targets, for a Heal-like roll.
 */
export function soundSlotForMessage(message, { originSpellDamageType = null, targetActors = null } = {}) {
  try {
    const context = message?.flags?.pf2e?.context;
    if (!context) return castSlotForMessage(message); // #2974: a spell cast card has no context; every message with one is handled below
    if (typeof context.type !== "string") return null;
    if (message.actor?.type === "hazard") return null; // a trap has its own sound
    const options = asList(context.options);
    const originType = message.flags.pf2e.origin?.type ?? null;
    const isSpell = options.includes("item:type:spell") || originType === "spell";
    const outcome = OUTCOMES.has(context.outcome) ? context.outcome : null;

    if (context.type === "attack-roll") {
      if (!outcome) return null;
      if (isSpell) {
        const damageType = lower(optionValue(options, "item:damage:type:")) ?? spellDamageType(message.item);
        return spellAttackSlotKey(outcome, { damageType });
      }
      if (!options.includes("item:type:weapon") && !options.includes("item:type:melee")) return null;
      return strikeSlotKey(outcome, {
        isRanged: options.includes("ranged"),
        weaponGroup: optionValue(options, "item:group:") ?? message.item?.system?.group ?? null,
        damageType: weaponDamageType(options, message.item),
        sneakAttack: attackIsSneakAttack(message, message.item),
      });
    }

    if (context.type === "saving-throw") {
      if (!outcome || !isSpell) return null;
      const damageType = lower(optionValue(options, "item:damage:type:")) ?? lower(originSpellDamageType);
      return spellSaveSlotKey(outcome, { damageType });
    }

    if (context.type === "damage-roll") {
      if (!isSpell) return null; // a fast-healing card or a consumable stays off
      const total = message.rolls?.[0]?.total;
      if (!(total > 0)) return null;
      const kinds = message.rolls?.[0]?.kinds;
      const kindList = kinds instanceof Set || Array.isArray(kinds) ? asList(kinds) : null;
      const hasHealing = kindList ? kindList.includes("healing") : options.includes("healing");
      const hasDamage = kindList ? kindList.includes("damage") : options.includes("damaging-effect");
      if (hasHealing && !hasDamage) return "heal";
      if (hasHealing && hasDamage) {
        const damageType = lower(optionValue(options, "item:damage:type:")) ?? lower(originSpellDamageType) ?? spellDamageType(message.item);
        return healLikeSlot(damageType, targetActors);
      }
      return null;
    }
    return null;
  } catch {
    return null;
  }
}
