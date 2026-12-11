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

const MODULE_ID = "pf2e-dungeon-crawl";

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
