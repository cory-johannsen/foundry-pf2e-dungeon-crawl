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
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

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
    const heldAir = air.some((e) => e.flags?.[MODULE_ID]?.saveOutcome?.whileGrabbed === true); // #2371: air that lasts while grabbed
    const markersBefore = new Set(findSaveOutcomeEffects(actor, "suffocating").map((e) => e.id));
    await deps.startSuffocating(subject);
    if (heldAir) await flagHeldSuffocation(actor, markersBefore);
    const name = esc(subject.name ?? actor.name ?? "The creature");
    await deps.announce(`<p><strong>${name}</strong> runs out of air, falls unconscious and begins suffocating.</p>`);
    return true;
  } finally {
    dropping.delete(actor);
  }
}

/** #2371: the suffocation marker `dropToZero` just started (one that was not there before) inherits `whileGrabbed`, so releasing the creature ends it
 * with the rest of the hold (while-grabbed.mjs). A marker that already existed, from any other source, is never touched. Never throws. */
async function flagHeldSuffocation(actor, before) {
  try {
    for (const marker of findSaveOutcomeEffects(actor, "suffocating")) {
      if (!before.has(marker.id)) await marker.update({ [`flags.${MODULE_ID}.saveOutcome.whileGrabbed`]: true });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2371: flagging the suffocation marker failed:`, err?.message);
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

/** The GM's confirmation card for a player character's suffocation save. */
export function buildSuffocationCard({ name, dc, checks }) {
  return (
    `<div class="pf2edc-suffocation-card" data-checks="${checks}">` +
    `<p>Roll <strong>${name}</strong>'s DC ${dc} Fortitude save vs suffocation.</p>` +
    `<button type="button" data-action="roll">Roll</button> <button type="button" data-action="skip">Skip</button></div>`
  );
}

/**
 * GM clicked a card button. deps: { findCombatant(flags), resolveSuffocationRoll,
 * resolveCard(message, text), announce(html), rollSave, ... }. Returns
 * "rolled" | "skipped" | "stale" | "retry". Never throws.
 */
export async function onSuffocationCardClick({ action, message, deps }) {
  try {
    const card = message?.getFlag?.(MODULE_ID, "suffocationCard");
    if (!card || card.resolved) return "stale";
    const combatant = deps.findCombatant(card);
    const effect = combatant?.actor ? findSaveOutcomeEffects(combatant.actor, "suffocating")[0] : null;
    if (!effect || (effect.flags?.[MODULE_ID]?.saveOutcome?.checks ?? 0) !== card.checks) return "stale";
    const name = esc(combatant.name ?? combatant.actor.name ?? "The creature");
    if (action === "skip") {
      await deps.resolveCard(message, "Skipped");
      await deps.announce(`<p><strong>${name}</strong>'s suffocation save was skipped (GM to resolve).</p>`);
      return "skipped";
    }
    let resolved = false;
    try {
      resolved = await deps.resolveSuffocationRoll(combatant, effect, deps, name, { fromCard: true });
    } catch (err) {
      console.error(`${MODULE_ID} | #1095: suffocation roll failed:`, err?.message ?? err);
    }
    if (!resolved) return "retry";
    await deps.resolveCard(message, "Rolled");
    return "rolled";
  } catch (err) {
    console.error(`${MODULE_ID} | #1095: suffocation card click failed:`, err?.message ?? err);
    return "retry";
  }
}

/** renderChatMessageHTML (GM client): binds the card's buttons. */
export function bindSuffocationCard(message, html, { isGm, makeDeps }) {
  try {
    if (!isGm() || !message?.getFlag?.(MODULE_ID, "suffocationCard")) return;
    const root = html?.querySelector?.(".pf2edc-suffocation-card");
    if (!root) return;
    for (const button of root.querySelectorAll("button[data-action]")) {
      button.addEventListener("click", async () => {
        button.disabled = true;
        const result = await onSuffocationCardClick({ action: button.dataset.action, message, deps: makeDeps() });
        if (result === "retry") {
          button.disabled = false;
          button.textContent = "Roll again";
        }
      });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1095: suffocation card binding failed:`, err?.message ?? err);
  }
}

const AIR_KINDS = new Set(["remainingAir", "suffocating"]);

/**
 * Ends holding-the-breath / suffocation: deletes the air and suffocating
 * markers and, when the creature is Unconscious with HP above 0, removes
 * Unconscious (a 0-HP creature stays down). Idempotent; never throws.
 */
export async function restoreAir(actor, _deps = {}) {
  const none = { restored: false, unconsciousRemoved: false };
  try {
    const markers = [...findSaveOutcomeEffects(actor, "remainingAir"), ...findSaveOutcomeEffects(actor, "suffocating")];
    if (!markers.length) return none;
    const ids = markers.map((e) => e.id).filter(Boolean);
    markModuleDeletion(ids);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    let unconsciousRemoved = false;
    const hp = actor.system?.attributes?.hp?.value ?? 0;
    if (hp > 0 && troopHasCondition(actor, "unconscious")) {
      if (actor.decreaseCondition) await actor.decreaseCondition("unconscious", { forceRemove: true });
      else await actor.toggleStatusEffect?.("unconscious", { active: false });
      unconsciousRemoved = true;
    }
    return { restored: true, unconsciousRemoved };
  } catch (err) {
    console.error(`${MODULE_ID} | #1095: restoring air failed:`, err?.message ?? err);
    return none;
  }
}

/** deleteItem listener: an air/suffocation effect that expired on its own
 * (not deleted by this module) restores the creature. GM only. */
export async function handleAirEffectDeleted(item, deps) {
  try {
    const kind = item?.flags?.[MODULE_ID]?.saveOutcome?.kind;
    if (!AIR_KINDS.has(kind)) return;
    if (consumeModuleDeletion(item.id)) return;
    if (!deps.isActiveGm() || !item.parent) return;
    await restoreAir(item.parent, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #1095: air expiry handler failed:`, err?.message ?? err);
  }
}

/** The GM's air-action card (the v14 effect sheet exposes no context-menu
 * hook we can rely on, so the actions live on a whispered card). */
export function buildAirCard({ name }) {
  return (
    `<div class="pf2edc-air-card"><p><strong>${name}</strong>: air</p>` +
    `<button type="button" data-action="spoke">Spoke (lose all air)</button> ` +
    `<button type="button" data-action="breathe">Breathes again</button></div>`
  );
}

/**
 * GM clicked an air-card action. deps: { isGm(), findSubject(card),
 * startSuffocating, announce }. Returns "spoke" | "restored" | "none".
 */
export async function onAirCardClick({ action, message, deps }) {
  try {
    if (!deps.isGm()) return "none";
    const card = message?.getFlag?.(MODULE_ID, "airCard");
    const subject = card ? deps.findSubject(card) : null;
    if (!subject?.actor) return "none";
    const name = esc(subject.name ?? subject.actor.name ?? "The creature");
    if (action === "spoke") return (await dropToZero(subject, deps)) ? "spoke" : "none";
    if (action === "breathe") {
      const r = await restoreAir(subject.actor, deps);
      if (!r.restored) return "none";
      await deps.announce(`<p><strong>${name}</strong> breathes again.</p>`);
      return "restored";
    }
    return "none";
  } catch (err) {
    console.error(`${MODULE_ID} | #1095: air action failed:`, err?.message ?? err);
    return "none";
  }
}

/**
 * Installs the GM air actions and the expiry listener. deps: { isActiveGm(),
 * isGm(), findSubject(card), startSuffocating, announce, whisperAirCard(html,
 * card) }.
 */
export function registerAirActions(deps, hooks = globalThis.Hooks) {
  hooks.on("createItem", async (item) => {
    try {
      if (!AIR_KINDS.has(item?.flags?.[MODULE_ID]?.saveOutcome?.kind) || !deps.isActiveGm()) return;
      const actor = item.parent;
      if (!actor) return;
      const token = actor.getActiveTokens?.()?.[0];
      await deps.whisperAirCard(buildAirCard({ name: esc(token?.name ?? actor.name) }), { actorId: actor.id, tokenId: token?.id ?? null });
    } catch (err) {
      console.error(`${MODULE_ID} | #1095: air card post failed:`, err?.message ?? err);
    }
  });
  hooks.on("deleteItem", (item) => handleAirEffectDeleted(item, deps));
  hooks.on("renderChatMessageHTML", (message, html) => {
    try {
      if (!deps.isGm() || !message?.getFlag?.(MODULE_ID, "airCard")) return;
      for (const button of html?.querySelectorAll?.(".pf2edc-air-card button[data-action]") ?? []) {
        button.addEventListener("click", () => onAirCardClick({ action: button.dataset.action, message, deps }));
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1095: air card binding failed:`, err?.message ?? err);
    }
  });
}
