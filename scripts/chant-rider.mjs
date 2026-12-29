/**
 * #3271: Chant of Dominance (Orc Skullcrushers, pf2e 8.7.2): "Any creature damaged by the skullcrushers this turn also takes 1d6 persistent spirit damage."
 * The linked Effect: Chant of Dominance puts a persistent `DamageDice` on the selector `inline-damage`, which pf2e reads only for inline damage rolled from the
 * actor's own items; the module rolls its own damage, so the rule never fires. This is the rider instead: while the Chant effect is live on the attacking
 * segment (#3445 puts it on every segment), a creature that really loses Hit Points to the troop's damage takes 1d6 persistent spirit damage, once per
 * creature per turn (persistent damage of one type does not stack), whichever segment did the damage. Temporary Hit Points absorbing the damage do not count.
 *
 * The seam is `finishOwnDamage` (npc-own-event.mjs), which runs after every tracked damage application with the Hit Points lost; the effect's creation is the
 * own-state row (data/npc-own-state-abilities.json) through the #3272 funnel. Imports no combat module (#2388); the persistent applier is a dep with a default
 * that rolls the DamageRoll the way the module's other persistent riders do.
 */
import { effectIsLinked } from "./linked-effect.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const CHANT_EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.yZTpWRNrg2jZMZpM";
export const CHANT_EFFECT_NAME = "Effect: Chant of Dominance";
const RIDER = Object.freeze({ formula: "1d6", damageType: "spirit" });

/** Per combat: the turn stamp and the creatures already given the persistent damage this turn. */
const TURNS = new Map();
/** Test seam: forgets every recorded turn. */
export function resetChantTurns() {
  TURNS.clear();
}

/** True when the attacking segment's own actor carries the live Chant effect (by source uuid or by name). Fail closed. */
export function chantApplies(attacker) {
  try {
    const effects = attacker?.actor?.itemTypes?.effect ?? [];
    return Array.from(effects).some((e) => effectIsLinked(e, CHANT_EFFECT_UUID, CHANT_EFFECT_NAME));
  } catch {
    return false;
  }
}

/** The default applier: 1d6 persistent spirit through the target's own `applyDamage` (the path the module's other persistent riders use). */
async function applyPersistent(target, { formula, damageType }) {
  const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find?.((c) => c.name === "DamageRoll") ?? globalThis.CONFIG?.Dice?.rolls?.[0];
  if (!DamageRollClass || typeof target?.actor?.applyDamage !== "function") return false;
  const roll = new DamageRollClass(`${formula}[persistent,${damageType}]`);
  await roll.evaluate();
  await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" }); // dmg-reaction: persistent a persistent damage rider
  return true;
}

/**
 * After `attacker` damaged `target` for `lost` Hit Points: applies the Chant's persistent damage once per creature per turn. Returns whether it applied; a
 * failed or throwing applier is logged, does not use up the turn, and never escapes.
 */
export async function runChantRider(combat, attacker, target, lost, deps = {}) {
  try {
    if (!(Number.isFinite(lost) && lost > 0) || !combat || !target || target.isDefeated || !chantApplies(attacker)) return false;
    const stamp = `${combat.round ?? 0}:${combat.turn ?? 0}`;
    const key = combat.id ?? "combat";
    let seen = TURNS.get(key);
    if (!seen || seen.stamp !== stamp) {
      seen = { stamp, targets: new Set() };
      TURNS.set(key, seen);
    }
    const who = target.id ?? target.actor?.id;
    if (who == null || seen.targets.has(who)) return false;
    const applied = await (deps.applyPersistent ?? applyPersistent)(target, RIDER);
    if (!applied) return false;
    seen.targets.add(who);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3271: Chant of Dominance's persistent damage failed:`, err?.message ?? err);
    return false;
  }
}
