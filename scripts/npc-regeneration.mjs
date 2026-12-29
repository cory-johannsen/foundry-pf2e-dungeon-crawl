/**
 * #1671: the NPC fast healing / regeneration model.
 *
 * The PF2e `FastHealing` rule element posts a turn-start chat card for the creature but
 * applies nothing. This file recognizes that card for an NPC and applies it once,
 * tracks regeneration's deactivation (listed damage turns it off until the end of the
 * creature's next turn) and caps Dying at 3 while regeneration is active.
 *
 * Pure helpers plus thin handlers with injected deps. No imports, so reaction-intercept.mjs,
 * dungeon-combat.mjs and module.mjs can all import it without a cycle.
 */

import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopConditionValue } from "./troop-segments.mjs"; // #3480

/** Actor flag `flags.pf2e-dungeon-crawl.regeneration`: `{ phase: "pending" | "turn" }`, absent when active. */
export const FLAG = "regeneration";
/** Message flag set once a card has been applied (or skipped), so it is never applied twice. */
export const APPLIED_FLAG = "regenApplied";
/** The card types the system posts. */
export const CARD_TYPES = ["fast-healing", "regeneration"];
/** Regeneration's Dying limit while active. */
export const REGENERATION_DYING_CAP = 3;

const localizeKey = (type) => `PF2E.Encounter.Broadcast.FastHealing.${type}.ReceivedMessage`;
const markOf = (actor) => actor?.flags?.[MODULE_ID]?.[FLAG] ?? null;

/** The actor's non-ignored `FastHealing` rule elements. */
export function fastHealingRules(actor) {
  try {
    return Array.from(actor?.rules ?? []).filter((r) => r?.key === "FastHealing" && !r.ignored);
  } catch {
    return [];
  }
}

/** The first non-ignored regeneration rule, or null. */
export function regenerationRule(actor) {
  return fastHealingRules(actor).find((r) => r.type === "regeneration") ?? null;
}

/** Regeneration is active: a live regeneration rule and no deactivation mark. */
export function isRegenerationActive(actor) {
  return !!regenerationRule(actor) && !markOf(actor);
}

/**
 * True when `damage` carries a type (or material, such as cold iron or silver) listed in
 * the rule's `deactivatedBy`. A bare number, a healing instance and a rule without
 * `deactivatedBy` never match.
 */
export function deactivatesOn(rule, damage) {
  try {
    const listed = Array.isArray(rule?.deactivatedBy) ? rule.deactivatedBy : [];
    if (!listed.length || !damage || typeof damage !== "object") return false;
    for (const inst of Array.from(damage.instances ?? [])) {
      if (inst?.kinds instanceof Set && !inst.kinds.has("damage")) continue;
      if (listed.includes(inst?.type)) return true;
      if (Array.from(inst?.materials ?? []).some((m) => listed.includes(m))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * `{ type }` when `message` is the system's turn-start fast-healing / regeneration card
 * (flavor starts with `<div>${localize(key)}</div>`, one healing roll), else null.
 */
export function isFastHealingCard(message, { localize }) {
  try {
    const flavor = message?.flavor;
    if (typeof flavor !== "string") return null;
    const rolls = Array.from(message.rolls ?? []);
    if (rolls.length !== 1) return null;
    const kinds = rolls[0]?.kinds;
    if (kinds instanceof Set && !kinds.has("healing")) return null;
    for (const type of CARD_TYPES) {
      if (flavor.startsWith(`<div>${localize(localizeKey(type))}</div>`)) return { type };
    }
    return null;
  } catch {
    return null;
  }
}

/** Dying's cap: 3 while regeneration is active, else null. */
export function dyingCap(actor) {
  return isRegenerationActive(actor) ? REGENERATION_DYING_CAP : null;
}

// --- the turn-start card -------------------------------------------------------

/** Message ids being applied or already applied this session (the flag write can be lost). */
const handled = new Set();

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

const SUPPRESS_AND_MARK = { "flags.pf2e.suppressDamageButtons": true, [`flags.${MODULE_ID}.${APPLIED_FLAG}`]: true };

/**
 * Heals `actor` by the card's roll the way the system's own "Healing" button does: a
 * negative number (a healing roll's total, negated) with IWR skipped. A DamageRoll passed
 * as is would be applied as damage.
 */
export async function applyHealing(actor, token, roll) {
  return actor.applyDamage({ damage: -Math.abs(Math.trunc(Number(roll?.total) || 0)), token, skipIWR: true }); // dmg-reaction: heal regeneration
}

/**
 * Applies the system's turn-start fast healing / regeneration card for an NPC, once.
 * `deps = { isActiveGm(), localize(key), heal(actor, token, roll), note(html) }`.
 * "ignored": not ours (not the active GM, not a card, not an NPC, already applied, or the heal
 * failed -- logged, flag left unset); "skipped": regeneration is deactivated (a note says why);
 * "applied": healed. Never throws.
 */
export async function onFastHealingCard(message, deps) {
  let claimed = false;
  let healed = false;
  try {
    if (!deps.isActiveGm()) return "ignored";
    const card = isFastHealingCard(message, { localize: deps.localize });
    if (!card) return "ignored";
    if (message.flags?.[MODULE_ID]?.[APPLIED_FLAG] || handled.has(message.id)) return "ignored";
    const actor = message.actor ?? null;
    if (actor?.type !== "npc") return "ignored";
    if (!fastHealingRules(actor).some((r) => (r.type ?? "fast-healing") === card.type)) return "ignored";
    handled.add(message.id);
    claimed = true;
    if (card.type === "regeneration" && markOf(actor)) {
      try {
        deps.note(`<p>${esc(actor.name)}'s regeneration is deactivated, so it does not regain Hit Points this turn.</p>`);
      } catch (err) {
        console.warn(`${MODULE_ID} | #1671: regeneration note failed:`, err?.message ?? err);
      }
      await message.update(SUPPRESS_AND_MARK);
      return "skipped";
    }
    await deps.heal(actor, message.token ?? null, message.rolls[0]);
    healed = true;
    await message.update(SUPPRESS_AND_MARK);
    return "applied";
  } catch (err) {
    // A failed heal is not flagged and the id is released (createChatMessage fires once per message, so nothing retries it by itself). A heal that
    // landed (only the flag write failed) keeps the id so it can never heal twice.
    if (claimed && !healed) handled.delete(message?.id);
    console.error(`${MODULE_ID} | #1671: applying a fast healing card failed:`, err?.message ?? err);
    return "ignored";
  }
}

// --- deactivation ----------------------------------------------------------------

/**
 * Marks regeneration deactivated (`{ phase: "pending" }`) when an active NPC regeneration is
 * about to take damage of a listed type. Returns whether it marked. Never throws; called BEFORE
 * the damage is applied (a `pending` mark is left alone; a hit during the `turn` phase restarts it as `pending`).
 */
export async function markDeactivated(actor, damage) {
  try {
    if (actor?.type !== "npc") return false;
    // A listed hit while the mark is in its `turn` phase (the creature's own deactivated turn, e.g. persistent
    // fire at the end of it) is a fresh hit: regeneration stays off until the end of its NEXT turn.
    const marked = markOf(actor)?.phase === "turn";
    if (!marked && !isRegenerationActive(actor)) return false;
    const rule = regenerationRule(actor);
    if (!rule || !deactivatesOn(rule, damage)) return false;
    await actor.setFlag(MODULE_ID, FLAG, { phase: "pending" });
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1671: marking regeneration deactivated failed:`, err?.message ?? err);
    return false;
  }
}

/** `markDeactivated` for one `applyDamage` argument object: a negated (Repent / ally-protected) hit deals no damage. */
export async function markDeactivatedFor(actor, args) {
  if (args?.__allyProtection?.negate) return false;
  return markDeactivated(actor, args?.damage);
}

/**
 * Walks the mark along the creature's turns: `startTurn` moves `pending` to `turn`, `endTurn`
 * clears `turn` (so damage taken on one turn lasts until the end of the following turn).
 * Never throws.
 */
export async function advanceDeactivation(actor, event) {
  try {
    if (actor?.type !== "npc") return;
    const phase = markOf(actor)?.phase;
    if (event === "startTurn" && phase === "pending") await actor.setFlag(MODULE_ID, FLAG, { phase: "turn" });
    else if (event === "endTurn" && phase === "turn") await clearFlag(actor, MODULE_ID, FLAG);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1671: advancing regeneration deactivation failed:`, err?.message ?? err);
  }
}

/**
 * A combat ending clears any mark still on its NPCs (a lingering mark on a linked actor would
 * keep regeneration off in the next fight, and a defeated creature never reaches its turn end).
 */
export async function clearRegenerationAtCombatEnd(combat) {
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const actor = combatant?.actor;
    try {
      if (actor?.type === "npc" && markOf(actor)) await clearFlag(actor, MODULE_ID, FLAG);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1671: clearing regeneration deactivation failed:`, err?.message ?? err);
    }
  }
}

// --- dying ----------------------------------------------------------------------

const dyingValueOf = (actor) => {
  const v = actor?.system?.attributes?.dying?.value ?? troopConditionValue(actor, "dying");
  return typeof v === "number" ? v : null;
};

/**
 * `actor.increaseCondition("dying")`, except that a creature whose regeneration is active is
 * never raised beyond Dying 3. An unreadable Dying value raises as before. Never changes
 * anything for an actor without an active regeneration rule.
 */
export async function raiseDyingCapped(actor) {
  let capped = false;
  try {
    const cap = dyingCap(actor);
    const current = cap == null ? null : dyingValueOf(actor);
    capped = cap != null && current != null && current >= cap;
  } catch {
    capped = false;
  }
  if (capped) return;
  await actor.increaseCondition("dying");
}
