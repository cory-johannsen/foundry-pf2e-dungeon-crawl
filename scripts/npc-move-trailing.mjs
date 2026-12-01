/**
 * #1038: the trailing effects of NPC movement abilities (#932/#972/#1037
 * model the movement itself). Grounded against the compendium text:
 *   - Impaling Charge (narwhal): "If it moved at least 20 feet from its
 *     starting position, the narwhal deals an extra 1d10 damage on this
 *     Strike." + "A target damaged by Impaling Charge is Grabbed until the
 *     start of the narwhal's next turn unless it Escapes before then (DC
 *     20). The narwhal can't Grapple to extend the duration of this grab."
 *   - Skittering Assault (gogiteth): "Strides three times. Once per Stride,
 *     it can attempt a leg Strike against a creature in its reach at any
 *     point during the Stride; it must make each attack against a different
 *     creature, but it doesn't apply its multiple attack penalty until after
 *     making all its Strikes. If any of the Strikes result in a critical
 *     failure, Skittering Assault ends."
 * Everything Foundry-facing is injected (`deps`) so the logic is testable
 * without a world. Deferred (no mechanism exists to extend): difficult
 * terrain left behind a move (Devour All) and transformation / hide-in-place
 * moves.
 */

import { recordGrab } from "./dungeon-strike-riders.mjs";

const HIT = new Set(["success", "criticalSuccess"]);

/**
 * Impaling Charge's grab: "A target damaged by <ability> is Grabbed" -- so
 * only on a hit (success or critical success; the text has no Restrained
 * clause, unlike the Grapple action), never on a miss or when the plan
 * carries no `grabOnHit` rider. The grab is recorded through the same
 * `recordGrab` the Grapple executor uses, marked to end at the start of the
 * grabber's next turn and carrying the stated Escape DC.
 * `deps.recordGrab` is injectable. Returns `{ grabbed, note }`.
 */
export async function applyGrabOnHit(combat, combatant, target, outcome, plan, deps = {}) {
  const grab = plan?.grabOnHit;
  if (!grab) return { grabbed: false, note: null };
  if (!HIT.has(outcome) || !target?.actor || target.isDefeated) return { grabbed: false, note: null };
  const record = deps.recordGrab ?? recordGrab;
  await target.actor.increaseCondition("grabbed");
  await record(combat, combatant, target, {
    expiresOnGrabberTurn: grab.untilNextTurn === true,
    escapeDc: grab.escapeDc ?? null,
  });
  const dc = grab.escapeDc ? ` (Escape DC ${grab.escapeDc})` : "";
  return { grabbed: true, note: `${target.name ?? "target"} is Grabbed until the start of its next turn${dc}` };
}

/**
 * The start of the grabber's turn ends a grab that was marked to expire
 * then (Impaling Charge): releases it (the Grabbed condition included).
 * Never throws. `deps.grabRecordOf` / `deps.releaseGrab` are required.
 */
export async function releaseExpiredGrab(combat, combatant, { grabRecordOf, releaseGrab }) {
  try {
    const record = grabRecordOf(combat, combatant?.id);
    if (!record?.expiresOnGrabberTurn) return false;
    if ((record.round ?? 0) >= (combat?.round ?? 0)) return false;
    return await releaseGrab(combat, combatant);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #1038: expiring a grab failed:", err?.message);
    return false;
  }
}

/**
 * A charge clause's "extra XdY damage on this Strike": rolled and applied
 * as one more damage roll against the target after the Strike, only on a
 * hit and doubled on a critical hit. `type`: the stated type, else the
 * Strike's own (`fallbackType`). `deps.DamageRoll` is injectable (default:
 * the system's own class). Returns the report line or null.
 */
export async function applyChargeExtraDamage(target, extra, outcome, fallbackType, deps = {}) {
  if (!extra || !HIT.has(outcome) || !target?.actor || target.isDefeated) return null;
  const DamageRollClass = deps.DamageRoll ?? globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
  if (!DamageRollClass) return null;
  const roll = new DamageRollClass(`(${extra.formula})[${extra.type ?? fallbackType ?? "untyped"}]`);
  await roll.evaluate();
  const final = outcome === "criticalSuccess" ? await roll.alter(2, 0) : roll;
  await target.actor.applyDamage({ damage: final, token: target.token, outcome });
  await deps.afterDamage?.(target);
  return `+${final.total ?? extra.formula} extra damage`;
}

