/**
 * #1095: the rest of PF2e "Drowning and Suffocating" on top of #987's
 * Remaining Air tracking (save-outcome-hooks.mjs).
 *
 * Message shapes (offline discovery, tests/fixtures/breath-message-shapes.json;
 * confirm against live cards):
 *  - critical hit: `flags.pf2e.context.type === "attack-roll"`, `.outcome ===
 *    "criticalSuccess"`, the victim is `.context.target.token` (a token UUID),
 *    as reaction-intercept.mjs reads it.
 *  - critical save failure: `.context.type === "saving-throw"`, `.outcome ===
 *    "criticalFailure"`, the saver is `message.speaker`; "damaging" is the
 *    `damaging-effect` roll option (or `.context.damaging`, or a damaging
 *    `message.item`).
 *  - spell cast: `flags.pf2e.origin.type === "spell"` with a `spell-cast`
 *    context type or none; the caster is `message.speaker`.
 *
 * Everything that touches the rest of the module is injected (deps), so this
 * file imports only the effect finder.
 */

import { findSaveOutcomeEffects } from "./save-outcome-effects.mjs";
import { subtractAir } from "./breath-math.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

const handledMessages = new Set();
/** Actors currently being dropped to 0 (synchronous guard against two sources
 * racing in one turn). */
const dropping = new Set();
/** Item ids this module is deleting itself (so the expiry listener can tell a
 * natural expiry from a module-initiated deletion). */
const moduleDeletions = new Set();

/** Test seam. */
export function resetBreathState() {
  handledMessages.clear();
  dropping.clear();
  moduleDeletions.clear();
}

/** Records that these item ids are being deleted by the module. */
export function markModuleDeletion(ids) {
  for (const id of ids) if (id) moduleDeletions.add(id);
}

/** True once (and consumes the mark) when `id` was a module-initiated deletion. */
export function consumeModuleDeletion(id) {
  return moduleDeletions.delete(id);
}

const lastSegment = (uuid) => (typeof uuid === "string" ? uuid.split(".").pop() : null);

function isDamagingSave(message, context) {
  if (context.damaging === true) return true;
  if ((context.options ?? []).includes?.("damaging-effect")) return true;
  const item = message.item;
  const damage = item?.system?.damage;
  if (damage && typeof damage === "object" && Object.keys(damage).length) return true;
  return Array.isArray(item?.damageRolls) ? item.damageRolls.length > 0 : !!item?.damageRolls && Object.keys(item.damageRolls).length > 0;
}

/**
 * Pure; never throws. `{ kind: "criticalHit" | "criticalSaveFailure" |
 * "spellCast" | null, tokenId?, tokenUuid?, actorId? }` -- the victim (hit) or
 * the speaker (save, cast).
 */
export function classifyBreathMessage(message) {
  const none = { kind: null };
  try {
    const flags = message?.flags?.pf2e;
    if (!flags) return none;
    const context = flags.context ?? {};
    const speaker = message.speaker ?? {};
    if (context.type === "attack-roll") {
      if (context.outcome !== "criticalSuccess") return none;
      const tokenUuid = context.target?.token;
      if (!tokenUuid) return none;
      return { kind: "criticalHit", tokenUuid, tokenId: lastSegment(tokenUuid), actorUuid: context.target?.actor ?? null };
    }
    if (context.type === "saving-throw") {
      if (context.outcome !== "criticalFailure" || !isDamagingSave(message, context)) return none;
      return { kind: "criticalSaveFailure", tokenId: speaker.token ?? null, actorId: speaker.actor ?? null };
    }
    if (flags.origin?.type === "spell" && (!context.type || context.type === "spell-cast")) {
      return { kind: "spellCast", tokenId: speaker.token ?? null, actorId: speaker.actor ?? null };
    }
    return none;
  } catch {
    return none;
  }
}

/**
 * Deletes the air effect, starts suffocating and announces it -- the one
 * transition for running out of air. Idempotent: a creature with no air effect
 * (or one already being dropped) is a no-op. deps: { startSuffocating(subject),
 * announce(html) }. Returns whether it dropped.
 */
export async function dropToZero(subject, deps) {
  const actor = subject?.actor;
  if (!actor || dropping.has(actor)) return false;
  const air = findSaveOutcomeEffects(actor, "remainingAir");
  if (!air.length) return false;
  dropping.add(actor);
  try {
    const ids = air.map((e) => e.id).filter(Boolean);
    markModuleDeletion(ids);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    await deps.startSuffocating(subject);
    const name = esc(subject.name ?? actor.name ?? "The creature");
    await deps.announce(`<p><strong>${name}</strong> runs out of air, falls unconscious and begins suffocating.</p>`);
    return true;
  } finally {
    dropping.delete(actor);
  }
}

/** Subtracts one round of air (a critical hit / critical save failure). */
export async function loseAirRound(subject, deps) {
  const air = findSaveOutcomeEffects(subject?.actor, "remainingAir")[0];
  if (!air) return "none";
  const next = subtractAir(air.system?.badge?.value ?? 0, 1);
  if (next > 0) {
    await air.update({ "system.badge.value": next });
    return "decremented";
  }
  return (await dropToZero(subject, deps)) ? "dropped" : "none";
}

/**
 * createChatMessage listener body. Active GM only; one effect per message id;
 * never throws. deps: { isActiveGm(), resolveSubject(classification) ->
 * subject|null (combatant or { actor, name }), startSuffocating, announce }.
 */
export async function handleBreathMessage(message, deps) {
  try {
    if (!deps.isActiveGm()) return;
    const c = classifyBreathMessage(message);
    if (!c.kind) return;
    const id = message.id;
    if (id) {
      if (handledMessages.has(id)) return;
      handledMessages.add(id);
    }
    const subject = deps.resolveSubject(c);
    if (!subject?.actor) return;
    if (c.kind === "spellCast") await dropToZero(subject, deps);
    else await loseAirRound(subject, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #1095: breath message handler failed:`, err?.message ?? err);
  }
}
