/**
 * #1022: executors for bespoke NPC reactions that carry their own mechanic.
 * Foundry-facing machinery (the Grapple check, damage application, chat) is
 * injected through `deps` by dungeon-combat.mjs, so this file has no import
 * of the combat code (same shape as npc-reactions-other-death.mjs).
 *
 * Electric Reflexes (flesh golem; Bestiary, pf2e 8.5.0): "Trigger: The golem
 * takes electricity damage and a creature is adjacent to it. Effect: The
 * golem lashes out and tries to grab a nearby creature. The golem attempts an
 * Athletics check to Grapple an adjacent creature. The creature also takes
 * 3d6 electricity damage on a success, or 6d6 electricity damage on a
 * critical success."
 */

/** The electricity damage Electric Reflexes deals for a Grapple outcome:
 * 3d6 on a success, 6d6 on a critical success, none otherwise. */
export function electricReflexesFormula(outcome) {
  if (outcome === "criticalSuccess") return "6d6[electricity]";
  if (outcome === "success") return "3d6[electricity]";
  return null;
}

/** Whether a damage roll's type list includes electricity. Accepts the
 * `instances[].type` strings of a PF2e DamageRoll; never throws. */
export function damageTypesInclude(types, wanted = "electricity") {
  return Array.isArray(types) && types.some((t) => String(t).toLowerCase() === wanted);
}

/**
 * The reactor Grapples `target` (Athletics vs Fortitude DC, no MAP -- a
 * reaction is not part of the turn's attack sequence), then the target takes
 * the degree's electricity damage. `deps`:
 *  - `grapple(reactor, target)` -> `{ outcome, text }` or null (no result):
 *    the module's own maneuver check + RAW Grapple consequence (Grabbed on a
 *    success, Restrained on a critical success).
 *  - `dealDamage(target, formula)` -> the damage dealt (number) or null.
 * Returns `{ performed, outcome, damage, text }`; `performed` is false when
 * the Grapple check never produced a result.
 */
export async function executeElectricReflexes({ reactor, target }, deps) {
  const result = await deps.grapple(reactor, target);
  if (!result?.outcome) return { performed: false, outcome: null, damage: 0, text: result?.text ?? null };
  const formula = electricReflexesFormula(result.outcome);
  let damage = 0;
  if (formula) damage = (await deps.dealDamage(target, formula)) ?? 0;
  return { performed: true, outcome: result.outcome, damage, text: result.text ?? null };
}
