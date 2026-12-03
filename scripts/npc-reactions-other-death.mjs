/**
 * #1019: executors for NPC reactions to ANOTHER creature dropping or dying
 * (Soul Feast, Responsive Recovery, Preserve Prey, Reawaken!, Material
 * Leap). The Foundry-facing machinery (Stride, spell cast, self-heal,
 * conditions, GM whisper) is injected through `deps` by dungeon-combat.mjs,
 * so this file imports only the pure helpers and stays free of the
 * dungeon-combat import cycle.
 *
 * Every executor returns a small result the damage seam reads back:
 * `cancelDefeat` (Responsive Recovery: the ally stays standing),
 * `preserved` (Preserve Prey applied its own downed state), `resurrected`.
 */

import { parseHealingFormula } from "./npc-reactions-death.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const hpOf = (combatant) => combatant?.actor?.system?.attributes?.hp?.value ?? 0;
const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);

/** Soul Feast: the reactor regains the item's own `@Damage[2d8[healing]]`
 * through the same self-heal path as other NPC self-heals (#934), clamped
 * at max HP by the system. */
export async function executeSoulFeast({ reactor, item }, deps) {
  const formula = parseHealingFormula(item);
  if (!formula) return { performed: false };
  return deps.applyNpcSelfHeal(reactor, item, { params: { formula } });
}

/**
 * Responsive Recovery: the lawbringer Strides toward the ally and casts the
 * 2-action Heal on them before they fall (the ally "remains standing").
 * `heal` is `{ spellId, entryId, bonus }` from the collector. Reports
 * `cancelDefeat` only when the ally ended above 0 HP.
 */
export async function executeResponsiveRecovery({ combat, reactor, subject, heal }, deps) {
  if (hpOf(subject) > 0) return { performed: false, stale: true };
  try {
    await deps.strideTowards(combat, reactor, subject);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1019: Responsive Recovery's Stride failed:`, err?.message ?? err);
  }
  let total = null;
  try {
    total = await deps.castHeal(reactor, subject, heal.spellId, heal.entryId, heal.bonus ?? 0);
  } catch (err) {
    console.error(`${MODULE_ID} | #1019: Responsive Recovery's Heal failed:`, err?.message ?? err);
  }
  const saved = total != null && hpOf(subject) > 0;
  return { performed: total != null, healed: total, cancelDefeat: saved };
}

/**
 * Preserve Prey: the creature still goes unconscious but gains no dying
 * condition, and its residual energy counteracts vitality healing it gets
 * (+15). The counteract itself is not automated (no counteract helper
 * exists): the marker is stored on the actor and the GM is told.
 */
export async function executePreservePrey({ combat, reactor, subject }, deps) {
  const actor = subject.actor;
  if (hpOf(subject) > 0 || actor?.getFlag?.(MODULE_ID, "preservePrey")?.round === combat.round) {
    return { performed: false, stale: true };
  }
  await actor.setFlag(MODULE_ID, "preservePrey", { reactorId: reactor.id, counteractModifier: 15, round: combat.round });
  await deps.applyCondition(actor, { slug: "unconscious", value: null });
  // An NPC at 0 HP leaves the fight (the module's own defeat bookkeeping)
  // WITHOUT the Dead condition; a party character stays on the board as a
  // downed, non-dying creature.
  if (actor.type !== "character" && !subject.isDefeated) await subject.update({ defeated: true });
  await deps.whisperGm(
    `<p>${esc(reactor.name)}'s Preserve Prey keeps ${esc(subject.name)} unconscious without dying. While unconscious, it attempts to counteract any vitality healing ${esc(subject.name)} receives (1d20+15) -- resolve that by hand.</p>`,
  );
  return { performed: true, preserved: true };
}

/** Whether `subject` may be returned to life by `reactor`: the creature is
 * willing (a party character always; an NPC only as the reactor's ally) and
 * has not been resurrected this way before. */
export function reawakenEligible({ subject, sameSide }) {
  if (subject?.token?.getFlag?.(MODULE_ID, "resurrected")) return false;
  return subject?.actor?.type === "character" || Boolean(sameSide);
}

/**
 * Reawaken!: the willing creature is returned to life with Dying 1 at the
 * start of its next turn (once per creature, per the item's text). It is
 * un-defeated now (no longer dead, no corpse to feed on) and the Dying 1 is
 * queued on the combat for applyDuePendingReawakens.
 */
export async function executeReawaken({ combat, reactor, subject }, deps) {
  if (subject.token?.getFlag?.(MODULE_ID, "resurrected")) return { performed: false, stale: true };
  await subject.token.setFlag(MODULE_ID, "resurrected", reactor.id);
  if (subject.isDefeated) await subject.toggleDefeated();
  await subject.token.unsetFlag?.(MODULE_ID, "corpse");
  const pending = combat.getFlag(MODULE_ID, "pendingReawakens") ?? [];
  await combat.setFlag(MODULE_ID, "pendingReawakens", [
    ...pending,
    { combatantId: subject.id, reactorName: reactor.name, dueAt: deps.nextTurnStart(combat, subject.id) },
  ]);
  return { performed: true, resurrected: true };
}

/** Pending Reawaken! entries whose (round, turn) has been reached. */
export function dueReawakens(pending, round, turn) {
  return (pending ?? []).filter((p) => round > p.dueAt.round || (round === p.dueAt.round && turn >= p.dueAt.turn));
}

/**
 * Material Leap: the namorrodor leaps between planes. This module has no
 * plane pairing or cross-scene token transfer, so the leap is announced to
 * the GM to resolve by hand and the token never moves.
 */
export async function executeMaterialLeap({ reactor, subject }, deps) {
  await deps.whisperGm(
    `<p>${esc(reactor.name)} uses Material Leap (${esc(subject.name)} died): it appears on the Material Plane within 100 feet of them for 24 hours, then is recalled. No scene pairing exists in this module -- resolve the leap by hand.</p>`,
  );
  return { performed: true, moved: false };
}

/**
 * #1156 Scuttle Away: the ostovite Steps or Strides once its bone chariot is
 * destroyed. The Foundry side is injected: `planScuttle(combat, reactor)`
 * returns the chosen `{ cell, mode, steps, score }` or null (no legal cell),
 * `walk(combat, reactor, plan)` moves it with no move-triggered reactions,
 * `announce(reactor, "moved" | "blocked")` tells the table. With no legal
 * cell the reaction is still spent, and announced (the rule's "can move").
 * Never throws: a planning or walking failure is logged.
 */
export async function executeScuttleAway({ combat, reactor }, deps) {
  let plan = null;
  try {
    plan = await deps.planScuttle(combat, reactor);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1156: planning Scuttle Away failed:`, err?.message ?? err);
    return { performed: true, moved: false, error: true };
  }
  if (!plan) {
    await deps.announce(reactor, "blocked");
    return { performed: true, moved: false };
  }
  try {
    await deps.walk(combat, reactor, plan);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1156: Scuttle Away's move failed:`, err?.message ?? err);
    return { performed: true, moved: false, error: true };
  }
  await deps.announce(reactor, "moved");
  return { performed: true, moved: true, cell: plan.cell, mode: plan.mode };
}
