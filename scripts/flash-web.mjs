/**
 * #1663: Flash Web (Shriezyx). A creature that fails the Reflex save is Immobilized,
 * exposed to numbing toxin and "Sickened 1 and can't reduce its sickened condition
 * until it Escapes (DC 20)". The condition and the exposure are the ability's
 * ordinary outcome; this file owns the rest: the module marker effect "Flash Web"
 * (flag `flashWeb`, `lockedCondition: "sickened"`) that unveil-secret.mjs's
 * generalized condition lock reads to cancel every reduction of Sickened, and the
 * Escape that ends it.
 *
 * Pure rules plus thin handlers; the marker is created through an injected
 * `createEffect` (so save-outcome-effects.mjs can import this file) and the Escape
 * roll itself is injected too.
 *
 * #2382: the Escape side is generalised to any effect whose ended-by record (npc-ended-by.mjs) carries an Escape DC (Hair Snare, Ravenous
 * Earthunholy, Amber Strikes' Crystallize, Web Burst, the Fork's critical failure). The web's own marker is handled exactly as before and always
 * first; the ended-by effect is only looked at when the creature carries no web marker.
 */

import { executeEscapeMist } from "./area-move.mjs";
import { endedByOf, escapeEffectOf, freeEndedBy } from "./npc-ended-by.mjs"; // #2382: an effect carrying an Escape DC is escaped the way the web is

const MODULE_ID = "pf2e-dungeon-crawl";

/** The module flag on the marker effect. */
export const FLASH_WEB_FLAG = "flashWeb";

const markerFlag = (effect) => effect?.flags?.[MODULE_ID]?.[FLASH_WEB_FLAG] ?? null;

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/** A live (not expired) Flash Web marker on `actor`, or null. */
export function flashWebMarkerOf(actor) {
  for (const e of actor?.itemTypes?.effect ?? []) {
    if (markerFlag(e) && !e.isExpired) return e;
  }
  return null;
}

/**
 * Creates the "Flash Web" marker on `ctx.target`, replacing an earlier one from the
 * same source token (a repeat Flash Web by the same creature) and keeping one from a
 * different source. There is no timer: only an Escape or the GM removes it.
 * `deps.createEffect` is createTimedEffectFromRules. Returns the created marker.
 */
export async function applyFlashWeb(ctx, effect, { createEffect }) {
  const targetActor = ctx.target?.actor;
  const sourceTokenId = ctx.combatant?.token?.id ?? null;
  const stale = (targetActor?.itemTypes?.effect ?? []).filter((e) => {
    const flag = markerFlag(e);
    return flag && flag.sourceTokenId === sourceTokenId;
  });
  if (stale.length) await targetActor.deleteEmbeddedDocuments("Item", stale.map((e) => e.id));
  const source = ctx.combatant?.name ?? "the web's source";
  const dc = effect?.escapeDc ?? 20;
  return createEffect(ctx.combatant, ctx.item, ctx.target, [], null, {
    name: "Flash Web",
    description: `<p>Caught in ${esc(source)}'s fleshy web. Sickened can't be reduced until you Escape (DC ${esc(dc)}). Use the Escape action; on a success the web is cleared and you are no longer Immobilized by it. Until then the GM can also delete this effect.</p>`,
    flags: {
      [MODULE_ID]: {
        agentSelfEffect: true,
        saveOutcome: { kind: "flashWeb" },
        [FLASH_WEB_FLAG]: {
          sourceTokenId,
          sourceActorUuid: ctx.combatant?.actor?.uuid ?? null,
          sourceCombatantId: ctx.combatant?.id ?? null,
          lockedCondition: "sickened",
          escapeDc: dc,
        },
      },
    },
  });
}

// --- Escape --------------------------------------------------------------------

/**
 * The AI's Escape candidate for a creature held by a Flash Web marker (1 action).
 * `deps.markerOf(combatant)` returns `{ escapeDC }` (the field executeEscapeMist
 * reads) or null. No marker, no candidate.
 */
export function escapeWebCandidates(combatant, deps) {
  const marker = deps.markerOf(combatant);
  if (!marker) return [];
  // #2382: an ended-by effect names itself (`label`); the web's marker has none and reads as before.
  const what = marker.label ?? "the web";
  return [{
    type: "escapeWeb",
    slug: "escape-the-web",
    name: marker.label ? `Escape ${what}` : "Escape the web",
    cost: 1,
    dc: marker.escapeDC,
    summary: `Escape ${what} (Athletics or Acrobatics vs DC ${marker.escapeDC})`,
  }];
}

/** Escape from the web: the mist's Escape roll, reported as the web (or, #2382, as the ended-by effect that holds the creature). */
export async function executeEscapeWeb(combatant, deps, { mapIncrement = 0 } = {}) {
  const label = deps.markerOf(combatant)?.label ?? null;
  const result = await executeEscapeMist(combatant, deps, { subject: label ?? "the web", mapIncrement });
  // a held creature that is not Immobilized (Hair Snare's speed penalty) must not be told it still is
  return label && typeof result?.text === "string" ? { ...result, text: result.text.replace("; still Immobilized.", "; still held.") } : result;
}

/** #2382: whether an Escape roll against `dc` frees the creature: the card's own outcome when it has one, else the roll total against the DC
 * (#2062's reading, escapeDegreeFromRoll). A success or critical success ends it; an unreadable roll does not. */
export function escapeSucceeded(roll, dc, outcome = null) {
  const degree = outcome ?? escapeDegreeFromRoll(roll, dc);
  return degree === "success" || degree === "criticalSuccess";
}

/**
 * Frees `actor` from Flash Web: deletes the marker and removes Immobilized. Sickened
 * keeps its value and can be reduced again (the marker is what locked it). Idempotent
 * and never throws.
 */
export async function freeFromWeb(actor) {
  try {
    const marker = flashWebMarkerOf(actor);
    if (marker) await actor.deleteEmbeddedDocuments("Item", [marker.id]);
    await actor?.decreaseCondition?.("immobilized", { forceRemove: true });
  } catch (err) {
    console.error(`${MODULE_ID} | #1663: freeing from Flash Web failed:`, err?.message ?? err);
  }
}

/** The Escape DC a marker carries (the AI's Escape rolls against the same one). */
const webDcOf = (marker) => markerFlag(marker)?.escapeDc ?? 20;

/**
 * #2382: what an AI creature's Escape rolls against: the web marker's DC (no label: the web reads as before), else the first ended-by effect that
 * carries an Escape DC (`label` names it). Null when nothing holds the creature.
 */
export function escapeMarkerOf(actor) {
  const marker = flashWebMarkerOf(actor);
  if (marker) return { escapeDC: webDcOf(marker) };
  const effect = escapeEffectOf(actor);
  return effect ? { escapeDC: endedByOf(effect).escape.dc, label: endedByOf(effect).sourceAbility } : null;
}

/** #2382: frees `actor` after a successful Escape: the web when it carries one (exactly as before), else the first ended-by effect with an
 * Escape DC and only the conditions that effect applied. Idempotent and never throws. */
export async function freeFromEscape(actor) {
  if (flashWebMarkerOf(actor)) return freeFromWeb(actor);
  const effect = escapeEffectOf(actor);
  if (effect) await freeEndedBy(actor, effect);
}

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/**
 * #2062: the degree of an Escape roll against `dc`, for a card with no outcome of its
 * own (Escape is an attack roll, so the system only fills `outcome` when a target gives
 * it a DC). The total against the DC, then a natural 20 raises it one step and a natural
 * 1 lowers it one (PF2e's rule). `null` when the card carries no readable roll.
 */
export function escapeDegreeFromRoll(roll, dc) {
  const total = Number(roll?.total);
  if (!Number.isFinite(total) || !Number.isFinite(dc)) return null;
  let step = total >= dc + 10 ? 3 : total >= dc ? 2 : total > dc - 10 ? 1 : 0;
  const d20 = (roll?.dice ?? []).find((d) => d?.faces === 20);
  const natural = Number(d20?.results?.find((r) => r?.active !== false)?.result ?? d20?.total);
  if (natural === 20) step = Math.min(3, step + 1);
  else if (natural === 1) step = Math.max(0, step - 1);
  return DEGREES[step];
}

/**
 * `createChatMessage` on the active GM's client: a player character that succeeds at
 * the system Escape action (roll option `action:escape`, outcome success or critical
 * success) while it carries a Flash Web marker is freed. Any other message is ignored.
 * #2062: with no target the card has no `outcome`; the roll total is then compared to the
 * marker's own `escapeDc` (the same DC an AI creature's Escape rolls against).
 * AI creatures never reach this: their Escape is executeEscapeWeb.
 */
export async function onEscapeMessage(message, { isActiveGm, free = freeFromWeb, freeEnded = freeEndedBy } = {}) {
  try {
    if (!isActiveGm?.()) return;
    const context = message?.flags?.pf2e?.context;
    if (!Array.isArray(context?.options) || !context.options.includes("action:escape")) return;
    const actor = message.token?.actor ?? message.actor ?? null;
    const marker = flashWebMarkerOf(actor);
    const roll = message.rolls?.[0] ?? message.rolls?.find?.(Boolean);
    if (!marker) {
      // #2382: no web: an Escape ends the first effect that carries an Escape DC (the roll against that record's own DC), and only the
      // conditions that effect applied.
      const effect = escapeEffectOf(actor);
      if (!effect) return;
      if (!escapeSucceeded(roll, endedByOf(effect).escape.dc, context.outcome ?? null)) return;
      await freeEnded(actor, effect);
      return;
    }
    const outcome = context.outcome ?? escapeDegreeFromRoll(roll, webDcOf(marker));
    if (outcome !== "success" && outcome !== "criticalSuccess") return;
    await free(actor);
  } catch (err) {
    console.error(`${MODULE_ID} | #1663: handling an Escape roll failed:`, err?.message ?? err);
  }
}
