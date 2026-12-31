/**
 * #2590: Panic the Dead (cleric level 2, pf2e 8.7.2): "When you use a Heal spell to damage undead, any undead that fails its saving throw is also
 * Frightened 1. If it critically failed, the creature also gains the Fleeing condition until the start of your next turn. Mindless undead are not
 * immune to this effect due to being mindless." The system only attaches a chat Note to the damage roll; nothing applies the conditions.
 *
 * A rider on a Heal save result, called from two places that know the result: the chat-card hook (a player's sheet cast) and the AI's own save
 * seam. Fleeing rides the existing maneuver-rider expiry store (#911) with an `untilRoundTurn` at the Cleric's next turn start. Frightened has no
 * traits, so a mindless undead's `mental` immunity never matches it; a specific fear or condition immunity still does (blockedByFearImmunity).
 * Pure of Foundry globals: the hooks file injects every lookup, and nothing here imports the combat core.
 */
import { segmentStamp } from "./troop-area-fanout.mjs"; // #4431
import { findCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { troopConditionValue, troopHasCondition } from "./troop-segments.mjs"; // #3480

const MODULE_ID = "pf2e-dungeon-crawl";
export const PANIC_THE_DEAD = Object.freeze({ slug: "panic-the-dead", descriptionHash: "1182c62910557a" });
const HEAL_ORIGIN_OPTION = "origin:item:slug:heal";

/** True for the real Panic the Dead text; a drifted text is false. */
export function isPanicTheDead(item) {
  if (!item || (item.slug ?? item.system?.slug) !== PANIC_THE_DEAD.slug) return false;
  return descriptionHash(item.system?.description?.value) === PANIC_THE_DEAD.descriptionHash;
}

const panicItemOf = (actor) => (actor?.itemTypes?.feat ?? []).find((i) => (i.slug ?? i.system?.slug) === PANIC_THE_DEAD.slug) ?? null;

/** "ok" (the real feat), "drifted" (the slug with changed text) or "none". */
export function panicFeatState(actor) {
  const item = panicItemOf(actor);
  if (!item) return "none";
  return isPanicTheDead(item) ? "ok" : "drifted";
}

/** The live prepared `traits` Set, falling back to the source array. */
export function isUndeadActor(actor) {
  if (!actor) return false;
  if (actor.traits?.has?.("undead")) return true;
  return (actor.system?.traits?.value ?? []).includes?.("undead") === true;
}

/** The rider for one Heal save result, or null: `{ frightened: 1, fleeing }` for an undead that failed (fleeing on a critical failure). */
export function panicTheDeadRider({ outcome, spellSlug, casterActor, targetActor }) {
  if (spellSlug !== "heal") return null;
  if (outcome !== "failure" && outcome !== "criticalFailure") return null;
  if (panicFeatState(casterActor) !== "ok" || !isUndeadActor(targetActor)) return null;
  return { frightened: 1, fleeing: outcome === "criticalFailure" };
}

/**
 * Whether a specific immunity blocks the condition. The option set carries the condition's own roll options and the fear trait the feat's effect
 * has, but never `mental`: a mindless undead's mental immunity must not stop it ("not immune due to being mindless").
 */
export function blockedByFearImmunity(actor, slug) {
  const options = new Set(["item:type:condition", `item:slug:${slug}`, ...(slug === "frightened" ? ["item:trait:fear"] : [])]);
  try {
    return Array.from(actor?.attributes?.immunities ?? []).some((i) => i?.test?.(options) === true);
  } catch {
    return false;
  }
}

/** The (round, turn) at which the Cleric's next turn starts, or null when the Cleric is not in the turn order. */
export function startOfNextTurnOf(combat, combatantId) {
  const turns = Array.from(combat?.turns ?? []);
  const index = turns.findIndex((c) => c.id === combatantId);
  if (index < 0) return null;
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  return { round: index > turn ? round : round + 1, turn: index };
}

/**
 * Applies a rider to `target` (a combatant). `ctx`: `{ combat, target, caster }` (caster is the Cleric's combatant or null). `deps`:
 * `recordExpiry(combat, entry)` and `note(text)`. Frightened never lowers an existing higher value; Fleeing is tracked to the Cleric's next turn
 * start. Never throws; a failed write tells the GM to finish by hand.
 */
export async function applyPanicTheDead(rider, ctx, deps) {
  const { combat, target, caster } = ctx;
  const actor = target?.actor;
  const done = [];
  try {
    if (rider.frightened && !blockedByFearImmunity(actor, "frightened")) {
      const current = troopConditionValue(actor, "frightened");
      if (current < rider.frightened) {
        await actor.increaseCondition("frightened", { value: rider.frightened });
        done.push(`Frightened ${rider.frightened}`);
      }
    }
    if (rider.fleeing && !blockedByFearImmunity(actor, "fleeing")) {
      const until = caster ? startOfNextTurnOf(combat, caster.id) : null;
      const already = troopHasCondition(actor, "fleeing");
      if (!already && until) {
        await actor.increaseCondition("fleeing");
        await deps.recordExpiry(combat, { targetId: target.id, ...segmentStamp(target), conditionSlug: "fleeing", expiry: { untilRoundTurn: until }, source: "Panic the Dead" });
        done.push("Fleeing until the start of the Cleric's next turn");
      }
    }
    if (done.length) await deps.note(`${target.name} fails its save against ${caster?.name ?? "the Cleric"}'s Heal and is ${done.join(" and ")}.`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2590: applying Panic the Dead failed:`, err?.message ?? err);
    try {
      await deps.note(`could not apply Panic the Dead to ${target?.name ?? "the undead"} -- apply Frightened 1${rider.fleeing ? " and Fleeing until the Cleric's next turn" : ""} by hand.`);
    } catch { /* the note is best effort */ }
  }
}

const driftWarned = new Set();

/** The whole rider for one save result: feat state (a drift whispers once), the rider, then the application. Never throws. */
export async function applyPanicForSave({ combat, casterActor, casterCombatant, target, spellSlug, outcome }, deps) {
  try {
    const state = panicFeatState(casterActor);
    if (state === "none") return;
    if (state === "drifted") {
      const key = panicItemOf(casterActor)?.id ?? "drift";
      if (!driftWarned.has(key)) {
        driftWarned.add(key);
        await deps.driftNote?.("Panic the Dead's text no longer matches the reviewed text: its Frightened and Fleeing are not applied.");
      }
      return;
    }
    const rider = panicTheDeadRider({ outcome, spellSlug, casterActor, targetActor: target?.actor });
    if (rider) await deps.apply(rider, { combat, target, caster: casterCombatant ?? null });
  } catch (err) {
    console.error(`${MODULE_ID} | #2590: Panic the Dead failed:`, err?.message ?? err);
  }
}

/**
 * createChatMessage body for a player's sheet cast: a failed Fortitude save card whose origin is a Heal spell. Skips module-rolled saves (the AI
 * seam handles those) and handles a card once. `deps`: isActiveGm(), isModuleRolling(), findCombatant(tokenId) -> { combat, combatant } | null (the token lookup; a speaker with no token is found by its actor),
 * resolveActor(uuid), casterCombatant(combat, actor), apply, driftNote, handled (a Set of message ids). Never throws.
 */
export async function handlePanicSaveMessage(message, deps) {
  try {
    if (!deps.isActiveGm() || deps.isModuleRolling()) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "saving-throw") return;
    if (context.outcome !== "failure" && context.outcome !== "criticalFailure") return;
    if (!(context.domains ?? []).includes("fortitude")) return;
    const origin = message.flags.pf2e.origin;
    if (!(origin?.rollOptions ?? []).includes(HEAL_ORIGIN_OPTION)) return;
    if (message.id && deps.handled.has(message.id)) return;
    const found = findCombatantForSpeaker(message.speaker, undefined, deps.findCombatant); // #3154: an unlinked actor's save has no speaker.token
    if (!found) return;
    const casterActor = deps.resolveActor(origin.actor);
    if (!casterActor) return;
    if (message.id) deps.handled.add(message.id);
    await applyPanicForSave(
      { combat: found.combat, casterActor, casterCombatant: deps.casterCombatant(found.combat, casterActor), target: found.combatant, spellSlug: "heal", outcome: context.outcome },
      deps,
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #2590: Panic the Dead card handler failed:`, err?.message ?? err);
  }
}
