/**
 * #3326: the two Marshal stance riders pf2e leaves as text (pf2e 8.7.2, Marshal's Aura stances).
 *
 * Devrin's Cunning Stance: "... when you or an ally in your aura hits an off-guard creature with a Strike, that creature can't use
 * reactions until the start of its next turn." This module reads the attack card's own `target:condition:off-guard` roll option and
 * locks the victim's reaction for the round (`markReactionUsed`).
 *
 * Never imports dungeon-combat.mjs (#2388). Both riders run on the active GM client only, once per chat message id.
 */
import { isStrikeAttackContext, isActiveGmClient } from "./combat-primitives.mjs";
import { markReactionUsed, isModuleCombat } from "./combat-leaves.mjs";
import { findCombatantForSpeaker } from "./save-speaker-combatant.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";

export const DEVRINS = Object.freeze({ effectSlug: "effect-devrins-cunning-stance", effectName: "Effect: Devrin's Cunning Stance", stanceName: "Stance: Devrin's Cunning Stance" });

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const itemsOfType = (actor, type) => (Array.isArray(actor?.itemTypes?.[type]) ? actor.itemTypes[type] : Array.from(actor?.items ?? []).filter((i) => i?.type === type));
const slugOf = (item) => item?.system?.slug ?? item?.slug ?? String(item?.name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** True when `actor` carries the Devrin's Cunning Stance effect (an aura-granted copy) or holds the stance itself. Slug or name; the pack JSON has no `system.slug`. */
export function holdsDevrins(actor) {
  const effect = itemsOfType(actor, "effect").some((e) => slugOf(e) === DEVRINS.effectSlug || e?.name === DEVRINS.effectName);
  if (effect) return true;
  return Array.from(actor?.items ?? []).some((i) => i?.name === DEVRINS.stanceName);
}

/** `{ victimTokenId }` for a Strike that hit (success or critical success) a target the card saw Off-Guard, else null. The options are an Array on a created message. */
export function devrinsTrigger(message) {
  const context = message?.flags?.pf2e?.context;
  if (context?.type !== "attack-roll" || !isStrikeAttackContext(context)) return null;
  if (context.outcome !== "success" && context.outcome !== "criticalSuccess") return null;
  const options = context.options;
  const has = Array.isArray(options) ? options.includes("target:condition:off-guard") : options instanceof Set && options.has("target:condition:off-guard");
  if (!has) return null;
  const victimTokenId = String(context.target?.token ?? "").split(".").pop();
  return victimTokenId ? { victimTokenId } : null;
}

const processed = new Set();
/** Marks `id` processed; false when it already was (a message is handled once). */
const firstTime = (id) => {
  if (!id) return true;
  if (processed.has(id)) return false;
  processed.add(id);
  return true;
};

function defaultDeps() {
  return {
  isGm: () => isActiveGmClient(),
  markReactionUsed,
  post: (content) => globalThis.ChatMessage?.create?.({ content }),
  whisperGm: (content) => globalThis.ChatMessage?.create?.({ content, whisper: globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map((u) => u.id) }),
  combats: () => Array.from(globalThis.game?.combats?.contents ?? []),
  };
}

/** Devrin's rider. True when a reaction was locked. Never throws. */
export async function onDevrinsAttack(message, deps = {}) {
  try {
    const d = { ...defaultDeps(), ...deps };
    if (!d.isGm()) return false;
    const trigger = devrinsTrigger(message);
    if (!trigger) return false;
    const sceneId = message.speaker?.scene;
    const combat = d.combats().find((c) => c.scene?.id === sceneId && isModuleCombat(c));
    if (!combat) return false;
    const attacker = findCombatantForSpeaker(message.speaker, [combat])?.combatant ?? null; // #3154: no speaker.token for an unlinked NPC
    if (!attacker || !holdsDevrins(attacker.actor)) return false;
    if (!firstTime(message.id)) return false;
    const victim = combatantForTokenId(combat, trigger.victimTokenId);
    if (!victim || victim.isDefeated) return false;
    const name = esc(victim.name ?? victim.actor?.name ?? "The enemy");
    if (victim.actor?.type === "character") {
      await d.whisperGm(`<p>${name} was struck while Off-Guard (Devrin's Cunning Stance): it cannot use reactions until the start of its next turn.</p>`);
      return false;
    }
    await d.markReactionUsed(combat, victim.id, combat.round);
    await d.post(`<p>${name} struck while Off-Guard: no reactions until the start of its next turn (Devrin's Cunning Stance).</p>`);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #3326: Devrin's Cunning Stance rider failed:`, err?.message);
    return false;
  }
}

export function registerMarshalStanceHooks() {
  Hooks.on("createChatMessage", (message) => onDevrinsAttack(message));
}
