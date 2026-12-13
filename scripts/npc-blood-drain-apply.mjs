/**
 * #2367: executing a reviewed Blood Drain (the `bloodDrain` entries of the grab-save table, npc-grab-save.mjs): an optional basic
 * Fortitude save, the damage through the damage pipeline, Drained until healed for a creature that took damage, and the
 * temporary Hit Points the text gives the user. Pure: every Foundry-touching step is injected (`deps`). Imports only the
 * basic-save multiplier of the sibling executor (the dispatch lives in dungeon-combat.mjs, so there is no cycle).
 *
 * RAW (the pf2e 8.7.2 texts, see data/npc-grab-save-abilities.json): the Drained "lasts until it receives healing"; the pf2e
 * Drained condition's own rules (reduced by rest, the max-HP loss) are pf2e's and untouched here.
 */
import { basicSaveMultiplier } from "./npc-grab-save-apply.mjs";

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";

/**
 * Traits that make a creature not "living" for the Giant Leech's "a living creature" requirement.
 * OWNER APPROVAL NEEDED: the list is the module's reading of "living" (the rules glossary calls undead and constructs not
 * living); a creature whose traits cannot be read is excluded as well (fail closed).
 */
export const NON_LIVING_TRAITS = Object.freeze(["undead", "construct"]);

/**
 * The creature's traits, from the live shape (`actor.traits`, a Set) or the source shape (`system.traits.value`, an Array); null
 * when neither is readable.
 */
function traitSet(actor) {
  if (actor?.traits && typeof actor.traits.has === "function") return actor.traits;
  const arr = actor?.system?.traits?.value;
  return Array.isArray(arr) ? new Set(arr) : null;
}

/**
 * Whether `actor` counts as having `trait`. "sorcerer" is also a character's class: `actor.class?.slug === "sorcerer"` (live: the
 * class item). A creature with nothing readable has no trait (the temp HP are then not given).
 */
export function targetHasTrait(actor, trait) {
  const traits = traitSet(actor);
  if (traits?.has(trait)) return true;
  return trait === "sorcerer" && actor?.class?.slug === "sorcerer";
}

/** True when the creature's traits are readable and include none of NON_LIVING_TRAITS. */
export function isLivingActor(actor) {
  const traits = traitSet(actor);
  return !!traits && !NON_LIVING_TRAITS.some((t) => traits.has(t));
}

/**
 * `ctx`: { combatant, item, entry, target }. `deps`:
 *  rollSave(dc) -> { outcome } | null (only for an entry with a save; null: nothing was rolled and nothing is spent);
 *  rollDamage(formula, type) -> roll; applyDamage(roll, target, { multiplier }) -> { dealt };
 *  applyUntilHealed(target, value) -> "applied" | "present" | "failed";
 *  targetHasTrait(actor, trait) -> boolean; heal(amount) -> { performed, healed }; grantTempHp(amount) (to the user).
 * Returns `{ performed, text?, tone?, target?, healed?, gmNote? }`; `performed: false` means nothing was spent. Never throws:
 * a failing step is a GM note and the earlier steps stand.
 */
export async function applyBloodDrain(ctx, deps) {
  const { combatant, item, entry, target } = ctx;
  const victim = nameOf(target);
  const user = nameOf(combatant);
  const notes = [];
  const parts = [];

  let multiplier = 1;
  if (entry.save) {
    const saved = await deps.rollSave(entry.dc);
    if (!saved) return { performed: false };
    multiplier = basicSaveMultiplier(saved.outcome);
  }

  let dealt = null;
  if (multiplier > 0) {
    try {
      const roll = await deps.rollDamage(entry.damage.formula, entry.damage.type);
      const res = await deps.applyDamage(roll, target, { multiplier });
      dealt = Number.isFinite(res?.dealt) ? res.dealt : null;
      parts.push(`${victim} takes ${entry.damage.formula} ${entry.damage.type} damage${multiplier === 2 ? " (doubled)" : multiplier === 0.5 ? " (halved)" : ""}`);
    } catch (err) {
      notes.push(`${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${entry.damage.formula} ${entry.damage.type} damage by hand, then Drained ${entry.untilHealed.value} until healed and any temporary Hit Points.`);
    }
  } else {
    dealt = 0;
    parts.push(`${victim} takes no damage`);
  }

  // Drained only for a creature that actually took damage ("a creature that takes any damage ... is Drained").
  const value = entry.untilHealed.value;
  if (dealt === null) {
    if (!notes.length) notes.push(`${victim}: the damage ${item.name} dealt could not be read; if it was above 0, make ${victim} Drained ${value} until healed by hand, and give ${user} any temporary Hit Points the text grants.`);
  } else if (dealt > 0) {
    let result = "failed";
    try {
      result = await deps.applyUntilHealed(target, value);
    } catch (err) {
      console.error("#2367: applying Drained until healed threw:", err?.message ?? err);
    }
    if (result === "applied") parts.push(`${victim} is Drained ${value} until it is healed`);
    else if (result === "present") parts.push(`${victim} is already Drained by ${user} (not raised)`);
    else notes.push(`${victim}: Drained ${value} until healed could not be applied; add it by hand (remove it when ${victim} receives any healing).`);
  }

  // The temporary Hit Points the text grants the user.
  const temp = entry.tempHp;
  let tempAmount = 0;
  let healed = null;
  if (temp?.when === "always" || temp?.when === "targetTraits") {
    const qualifies = temp.when === "always" || (typeof deps.targetHasTrait === "function" ? temp.traits.some((t) => deps.targetHasTrait(target.actor, t)) : null);
    if (qualifies === null) notes.push(`${victim}: its traits could not be read; if it is a ${temp.traits.join(", ")}, give ${user} temporary Hit Points equal to the damage by hand.`);
    else if (qualifies && dealt !== null && dealt > 0) tempAmount = dealt;
  } else if (temp?.when === "healExcess") {
    const hp = combatant.actor?.system?.attributes?.hp ?? {};
    if (!(typeof hp.value === "number" && typeof hp.max === "number")) {
      notes.push(`${user}: its HP could not be read; apply ${item.name}'s healing (${temp.heal} HP, the excess as temporary Hit Points) by hand.`);
    } else {
      const room = Math.max(0, hp.max - hp.value);
      const amount = Math.min(temp.heal, room);
      let ok = true;
      healed = 0;
      if (amount > 0) {
        try {
          const result = await deps.heal(amount);
          if (result?.performed) healed = result.healed ?? amount;
          else ok = false;
        } catch (err) {
          ok = false;
          console.error("#2367: the Bloodsiphon's heal threw:", err?.message ?? err);
        }
      }
      if (!ok) notes.push(`${user}: could not apply ${item.name}'s healing; apply ${amount} HP and ${temp.heal - amount} temporary Hit Points by hand.`);
      else {
        if (healed > 0) parts.push(`${user} regains ${healed} HP`);
        tempAmount = temp.heal - healed;
      }
    }
  }
  if (tempAmount > 0) {
    try {
      await deps.grantTempHp(tempAmount);
      parts.push(`${user} gains ${tempAmount} temporary Hit Points`);
    } catch (err) {
      notes.push(`${user}: could not apply ${tempAmount} temporary Hit Points (${err?.message ?? err}); apply them by hand.`);
    }
  }

  return {
    performed: true,
    tone: dealt !== null && dealt > 0 ? "success" : "failure",
    target: { id: target.id, name: victim },
    ...(healed ? { healed } : {}),
    text: parts.join("; "),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
