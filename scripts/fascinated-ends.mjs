/**
 * #3297: the native Fascinated condition ends when a creature makes a hostile act against the Fascinated creature or one of its allies.
 *
 * pf2e `conditions/fascinated.json` (8.7.2): "This condition ends if a creature uses hostile actions against you or any of your allies." The
 * condition item carries only a FlatModifier; pf2e automates none of the ending. "Hostile action" here is what the module can see: an attack roll
 * (a Strike or a spell attack) against the creature or an ally, run from the attack-roll chat-message seam (`handleAttackEndsCompulsion`, #1102,
 * whose inline removal moved here so nothing is processed twice). A damage origin is Task 2's. Anything else is the GM's call (`fascinatedCardLine`).
 *
 * Specific over general: Luring Cry (and any record that granted the Fascinated and carries its own `attacked` rule) governs its OWN source's
 * attacks ("if the leucrotta attacks, the fascinated condition ends only for the creature that is attacked"), so `isLuringCrySource` carriers are
 * left to `onAttacked`; every other creature's hostile acts use the general rule.
 *
 * Imports nothing from the combat core (#2388): `deps` is { alliesOf(combatant) -> combatant[], removeFascinated(actor), endRecord(combat,
 * carrier, effect, record, reason), entryByKey?(key) }. Never throws.
 */
import { recordsOf } from "./ongoing-schedule.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);

export const fascinatedCardLine = "Fascinated ends when a creature attacks it or an ally or damages it; other hostile acts are the GM's call.";

const grantsFascinated = (record, cond) => list(record?.grants).some((g) => g?.slug === "fascinated") || (cond?.id != null && list(record?.grantedItemIds).includes(cond.id));

/** True when `carrier` holds a module record that granted Fascinated, came from combatant `attackerId` and has its own `attacked` rule: that
 * rule (not the general one) answers `attackerId`'s attacks (Luring Cry, Beckoning Call, Worm Trill, Spray Pollen). */
export function isLuringCrySource(carrier, attackerId, deps) {
  if (attackerId == null) return false;
  const cond = carrier?.actor?.getCondition?.("fascinated");
  return recordsOf(carrier?.actor).some(({ record }) => record.sourceCombatantId === attackerId && grantsFascinated(record, cond) && !!(record.attacked ?? deps?.entryByKey?.(record.key)?.attacked));
}

/**
 * `attackerId` (a combatant id, or null when the attacker could not be matched: the attack signal alone counts) attacked `victim`. Every combatant
 * carrying the native Fascinated condition that is the victim or has the victim among its allies (read both ways, since a token-less troop is in no
 * `combatantAllies` list) loses it, unless it is the attacker itself or `isLuringCrySource`. A module record that granted it ends through
 * `deps.endRecord`. Returns `{ endedIds }` (combatant ids).
 */
export async function endFascinatedOnHostile(combat, victim, attackerId, deps) {
  const endedIds = [];
  try {
    if (!victim) return { endedIds };
    for (const carrier of list(combat?.combatants)) {
      try {
        const actor = carrier?.actor;
        if (!actor || carrier.id === attackerId) continue; // a creature never hostile-acts on itself
        let cond = actor.getCondition?.("fascinated");
        if (!cond) continue;
        const involved = carrier.id === victim.id || list(deps.alliesOf(carrier)).some((c) => c?.id === victim.id) || list(deps.alliesOf(victim)).some((c) => c?.id === carrier.id);
        if (!involved || isLuringCrySource(carrier, attackerId, deps)) continue;
        const reason = carrier.id === victim.id ? "the creature was attacked" : "its ally was attacked";
        for (const { effect, record } of recordsOf(actor)) if (grantsFascinated(record, cond)) await deps.endRecord(combat, carrier, effect, record, reason);
        cond = actor.getCondition?.("fascinated");
        if (cond) await deps.removeFascinated(actor);
        endedIds.push(carrier.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #3297: ending Fascinated on ${carrier?.id ?? "a creature"} failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3297: the Fascinated hostile-act rule failed:`, err?.message ?? err);
    return { endedIds: [] };
  }
  return { endedIds };
}
