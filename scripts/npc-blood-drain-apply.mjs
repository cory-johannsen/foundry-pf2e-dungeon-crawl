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
import { hasQuickenedBy, quickenedMinuteSource } from "./quickened-minute.mjs"; // #2739: pure, no Foundry imports

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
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

  let landed = false; // something the text gives actually happened (the card's tone)
  const drainedText = entry.untilHealed ? `Drained ${entry.untilHealed.value} until healed` : `Drained ${entry.condition.value}`;
  let multiplier = 1;
  if (entry.save) {
    const saved = await deps.rollSave(entry.dc);
    if (!saved) return { performed: false };
    multiplier = basicSaveMultiplier(saved.outcome);
  }

  // #2368: a last-action drain says which Strike it follows.
  if (entry.lastStrike) parts.push(`following its successful ${entry.lastStrike.limb} Strike`);

  let dealt = null;
  if (!entry.damage) {
    dealt = null; // Feed on Blood deals no damage
  } else if (multiplier > 0) {
    try {
      const roll = await deps.rollDamage(entry.damage.formula, entry.damage.type);
      const res = await deps.applyDamage(roll, target, { multiplier }); // dmg-reaction: dep supplied by the NPC ability executors
      dealt = Number.isFinite(res?.dealt) ? res.dealt : null;
      parts.push(`${victim} takes ${entry.damage.formula} ${entry.damage.type} damage${multiplier === 2 ? " (doubled)" : multiplier === 0.5 ? " (halved)" : ""}`);
    } catch (err) {
      notes.push(`${victim}: ${item.name}'s damage could not be applied (${err?.message ?? err}); apply ${entry.damage.formula} ${entry.damage.type} damage by hand, then ${drainedText} and any temporary Hit Points.`);
    }
  } else {
    dealt = 0;
    parts.push(`${victim} takes no damage`);
  }

  if (dealt !== null && dealt > 0) landed = true;
  if (entry.damage && dealt === null && !entry.untilHealed && !notes.length) notes.push(`${victim}: the damage ${item.name} dealt could not be read; give ${user} any temporary Hit Points the text grants by hand.`);

  // Drained until healed: only for a creature that actually took damage ("a creature that takes any damage ... is Drained"), or
  // always when the text says so (#2368: Feed on Blood). `entry.condition` is the plain Drained, applied below.
  const value = entry.untilHealed?.value;
  const always = entry.untilHealed?.when === "always";
  if (entry.untilHealed && dealt === null && !always) {
    if (!notes.length) notes.push(`${victim}: the damage ${item.name} dealt could not be read; if it was above 0, make ${victim} Drained ${value} until healed by hand, and give ${user} any temporary Hit Points the text grants.`);
  } else if (entry.untilHealed && (always || dealt > 0)) {
    let result = "failed";
    try {
      result = await deps.applyUntilHealed(target, value);
    } catch (err) {
      console.error("#2367: applying Drained until healed threw:", err?.message ?? err);
    }
    if (result === "applied") { landed = true; parts.push(`${victim} is Drained ${value} until it is healed`); }
    else if (result === "present") parts.push(`${victim} is already Drained by ${user} (not raised)`);
    else notes.push(`${victim}: Drained ${value} until healed could not be applied; add it by hand (remove it when ${victim} receives any healing).`);
  }

  // #2368: the plain Drained ("The target becomes Drained 1"): the ordinary condition, raised to the value and never lowering a
  // higher one (applyCondition's own rule), not ending on healing. It does not depend on the damage dealt.
  if (entry.condition) {
    const { slug, value: level } = entry.condition;
    let took = false;
    try {
      took = await deps.applyCondition(target, slug, level);
    } catch (err) {
      console.error("#2368: applying the plain Drained threw:", err?.message ?? err);
      took = null;
    }
    if (took === true) { landed = true; parts.push(`${victim} becomes ${cap(slug)} ${level}`); }
    else if (took === false) parts.push(`${victim} is already ${cap(slug)} ${level} or more (not lowered)`);
    else if (took === "negated") parts.push(`${victim} resists the drain`);
    else notes.push(`${victim}: ${cap(slug)} ${level} could not be applied; add it by hand.`);
  }

  // #2368: the user's own healing (Feed on Blood's "regains 4 Hit Points"), capped by the room it has.
  let selfHealed = null;
  if (entry.selfHeal) {
    const hp = combatant.actor?.system?.attributes?.hp ?? {};
    if (!(typeof hp.value === "number" && typeof hp.max === "number")) {
      notes.push(`${user}: its HP could not be read; apply ${item.name}'s healing (${entry.selfHeal.amount} HP) by hand.`);
    } else {
      const amount = Math.min(entry.selfHeal.amount, Math.max(0, hp.max - hp.value));
      selfHealed = 0;
      if (amount <= 0) parts.push(`${user} is already at full HP`);
      else {
        try {
          const result = await deps.heal(amount);
          if (result?.performed) selfHealed = result.healed ?? amount;
          else notes.push(`${user}: could not apply ${item.name}'s healing; apply ${amount} HP by hand.`);
        } catch (err) {
          notes.push(`${user}: healing failed (${err?.message ?? err}); apply ${amount} HP by hand.`);
        }
        if (selfHealed > 0) { landed = true; parts.push(`${user} regains ${selfHealed} HP`); }
      }
    }
  }

  // #2739: Suck Blood / Chupar: "gains the Quickened condition for 1 minute and can use the extra action only for Strike and Stride". One recurring
  // restricted effect; another restricted Quickened merges into one extra action (#2960); only this ability's own effect blocks it (#3972: a real Quickened condition no longer does), and Drained above stands either way.
  if (entry.quickenedMinute) {
    const only = entry.quickenedMinute.restrictTo.map(cap).join(" or ");
    try {
      if (hasQuickenedBy(combatant.actor, entry.key)) parts.push(`${user} is already Quickened (not stacked)`);
      else {
        await deps.createEffect(combatant.actor, quickenedMinuteSource({ name: user, abilityName: item.name, abilityKey: entry.key, restrictTo: entry.quickenedMinute.restrictTo, minutes: entry.quickenedMinute.minutes }));
        landed = true;
        parts.push(`${user} is Quickened for ${entry.quickenedMinute.minutes} minute (${only} only)`);
      }
    } catch (err) {
      notes.push(`${user}: Quickened could not be applied (${err?.message ?? err}); add it by hand for 1 minute (${only} only).`);
    }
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
    tone: landed ? "success" : "failure",
    target: { id: target.id, name: victim },
    ...(healed || selfHealed ? { healed: (healed ?? 0) + (selfHealed ?? 0) } : {}),
    text: parts.join("; "),
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
