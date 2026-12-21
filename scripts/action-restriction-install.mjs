/**
 * #1094: Foundry wiring for the restriction gate (action-restriction.mjs).
 * `createRestrictionHandlers(deps)` holds the logic against injected
 * dependencies (unit-testable); `installActionRestriction()` binds it to the
 * real hooks, using the same `preCreateChatMessage` family as
 * reaction-intercept.mjs. Every handler is fail-open: an exception allows the
 * message. `preCreateChatMessage` returns `false` only for a definite block.
 */
import { classifyRoll, decideRoll, decideSpeech } from "./action-restriction.mjs";
import { speechMarkerOf } from "./steal-breath.mjs";
import { restrictionFor } from "./save-outcome-hooks.mjs";
import { isExcludedFromAutoPlay, isModuleCombat, partyActorIds, isActiveGmClient } from "./dungeon-combat.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG_PATH = `flags.${MODULE_ID}.saveOutcome.allowOnce`;
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/**
 * #1198: the `restrictionEnforcement` world setting. Only the exact string
 * "warn" is advisory; anything else (unreadable, missing, unknown) is strict,
 * so a bad value never loosens enforcement by accident.
 */
export function readEnforcementMode(raw) {
  return raw === "warn" ? "warn" : "block";
}

export function createRestrictionHandlers(deps) {
  const { game, ChatMessage, log = console, restrictionFor: restrictionOf, isModuleCombat: moduleCombat, isExcludedFromAutoPlay: excluded, partyActorIds: partyIds } = deps;

  /** #1198: read live on every roll; a missing or throwing dep is strict. */
  const modeNow = () => {
    try {
      return readEnforcementMode(deps.enforcementMode?.());
    } catch {
      return "block";
    }
  };

  /** The live human-driven module-combat combatant that sent `message`, or null. */
  function humanSender(message) {
    const sceneId = message.speaker?.scene;
    const tokenId = message.speaker?.token;
    const actorId = message.speaker?.actor;
    if (!sceneId || (!tokenId && !actorId)) return null;
    const combat = game.combats?.contents?.find((c) => c.scene?.id === sceneId && moduleCombat(c));
    if (!combat) return null;
    const combatant = (tokenId ? combatantForTokenId(combat, tokenId) : combat.combatants.find((c) => c.actor?.id === actorId));
    if (!combatant || combatant.isDefeated || !combatant.actor) return null;
    if (!excluded(combatant, partyIds())) return null;
    return { combat, combatant };
  }

  /** The restricted human-driven combatant that sent `message`, or null. */
  function restrictedSender(message) {
    const sender = humanSender(message);
    if (!sender) return null;
    const restriction = restrictionOf(sender.combatant.actor);
    return restriction ? { ...sender, restriction } : null;
  }

  const gmIds = () => ChatMessage.getWhisperRecipients("GM").map((u) => u.id);

  /**
   * #1199: one GM-only whisper per restriction-gate decision, flagged so the
   * lines can be found and cleared. Write-only and fail-open: it never throws
   * and never touches a roll's decision.
   */
  function postRestrictionLog(kind, d) {
    try {
      const n = esc(d.actorName);
      const a = esc(d.ability);
      const l = esc(d.label);
      const text = {
        blocked: `${n}'s ${l} was blocked (${a}).`,
        granted: `GM ${esc(d.gmName ?? "GM")} allowed one ${esc(d.kindLabel ?? d.label)} roll for ${n}.`,
        spent: `${n}'s overridden ${l} went through.`,
        kept: `GM ${esc(d.gmName ?? "GM")} kept ${n}'s ${l} blocked.`,
        advisory: `${n}'s ${l} was allowed (advisory) (${a}).`,
      }[kind];
      if (!text) return;
      const flags = { [MODULE_ID]: { restrictionLog: { kind, actorId: d.actorId, ability: d.ability, label: d.label, userId: game.user?.id ?? null } } };
      Promise.resolve()
        .then(() => ChatMessage.create({ content: `<p>${text}</p>`, whisper: gmIds(), flags }))
        .catch((err) => log.error?.(`${MODULE_ID} | #1199: could not post the restriction log:`, err?.message));
    } catch (err) {
      log.error?.(`${MODULE_ID} | #1199: could not build the restriction log:`, err?.message);
    }
  }

  /** preCreateChatMessage. Returns false to cancel, otherwise undefined. The #987 restriction gate and
   * the #1664 speech gate are independent: either may cancel. */
  function onPreCreate(message) {
    if (onPreCreateRestriction(message) === false) return false;
    return onPreCreateSpeech(message);
  }

  /**
   * #1664: a creature under a live Steal Breath marker can't speak, so its auditory roll is blocked
   * (advisory mode lets it through with a notice). A GM is never blocked; the marker's deletion is the
   * escape hatch. Unclassifiable rolls and a sender with no marker are never touched.
   */
  function onPreCreateSpeech(message) {
    try {
      if (!deps.speechMarkerFor) return;
      const sender = humanSender(message);
      if (!sender) return;
      const { combatant } = sender;
      if (!deps.speechMarkerFor(combatant.actor)) return;
      const { label, speech } = classifyRoll(message);
      const decision = decideSpeech({ speech, markerLive: true, isGm: !!game.user?.isGM, label });
      if (!decision.block) return;
      const logBase = { actorId: combatant.actor.id, actorName: combatant.name ?? combatant.actor.name, ability: "Steal Breath", label };
      const user = game.user?.id;
      if (modeNow() === "warn") {
        Promise.resolve()
          .then(async () => {
            await ChatMessage.create({
              content: `<p>Steal Breath: ${esc(decision.reason)}; this roll was allowed because the table is set to advisory.</p>`,
              whisper: user ? [user] : [],
            });
            postRestrictionLog("advisory", logBase);
          })
          .catch((err) => log.error?.(`${MODULE_ID} | #1664: could not post the advisory notices:`, err?.message));
        return;
      }
      Promise.resolve()
        .then(async () => {
          await ChatMessage.create({
            content: `<p>Your roll was blocked: ${esc(decision.reason)}. Ask the GM if you think this is wrong.</p>`,
            whisper: user ? [user] : [],
          });
          postRestrictionLog("blocked", logBase);
        })
        .catch((err) => log.error?.(`${MODULE_ID} | #1664: could not post the block notices:`, err?.message));
      return false;
    } catch (err) {
      log.error?.(`${MODULE_ID} | #1664: speech gate failed (roll allowed):`, err?.message);
    }
  }

  /** The #987 restriction half of preCreateChatMessage. Returns false to cancel, otherwise undefined. */
  function onPreCreateRestriction(message) {
    try {
      const sender = restrictedSender(message);
      if (!sender) return;
      const { combat, combatant, restriction } = sender;
      const { kind, label, save } = classifyRoll(message);
      const isOwnTurn = combat.started !== false && combat.combatant?.id === combatant.id;
      const decision = decideRoll({ restriction, kind, label, save, isOwnTurn, allowOnce: restriction.allowOnce });
      const logBase = { actorId: combatant.actor.id, actorName: combatant.name ?? combatant.actor.name, ability: restriction.abilityName, label };
      if (decision.consumeAllowOnce) {
        postRestrictionLog("spent", logBase);
        const effect = (combatant.actor.itemTypes?.effect ?? []).find((e) => e.id === restriction.effectId);
        Promise.resolve(effect?.update?.({ [FLAG_PATH]: null })).catch((err) => log.error?.(`${MODULE_ID} | #1094: could not consume allow-once:`, err?.message));
        return;
      }
      if (!decision.block) return;
      const name = esc(combatant.name ?? combatant.actor.name);
      const ability = esc(restriction.abilityName);
      const user = game.user?.id;
      if (modeNow() === "warn") {
        // #1198: advisory -- the roll goes through; the player and the GM are told.
        Promise.resolve()
          .then(async () => {
            await ChatMessage.create({
              content: `<p>${ability} restricts you: ${esc(decision.reason)}; this roll was allowed because the table is set to advisory.</p>`,
              whisper: user ? [user] : [],
            });
            postRestrictionLog("advisory", logBase);
          })
          .catch((err) => log.error?.(`${MODULE_ID} | #1198: could not post the advisory notices:`, err?.message));
        return;
      }
      Promise.resolve()
        .then(async () => {
          await ChatMessage.create({
            content: `<p>Your roll was blocked: ${esc(decision.reason)} (${ability}). Ask the GM if you think this is wrong.</p>`,
            whisper: user ? [user] : [],
          });
          await ChatMessage.create({
            content:
              `<div class="pf2edc-restrict-override" data-actor-id="${esc(combatant.actor.id)}" data-effect-id="${esc(restriction.effectId)}" data-kind="${esc(kind)}" data-ability="${ability}" data-label="${esc(label)}" data-actor-name="${name}">` +
              `<p><strong>${name}</strong> tried <em>${esc(label)}</em> while restricted by ${ability}.</p>` +
              `<button type="button" data-restrict-allow>Allow once</button> <button type="button" data-restrict-keep>Keep blocked</button></div>`,
            whisper: gmIds(),
          });
          postRestrictionLog("blocked", logBase);
        })
        .catch((err) => log.error?.(`${MODULE_ID} | #1094: could not post the block notices:`, err?.message));
      return false;
    } catch (err) {
      log.error?.(`${MODULE_ID} | #1094: restriction gate failed (roll allowed):`, err?.message);
    }
  }

  /** createChatMessage (active GM client): a successful escape save ends the restriction. */
  async function onCreate(message) {
    try {
      if (!deps.isActiveGmClient()) return;
      const sender = restrictedSender(message);
      if (!sender) return;
      const { kind, save } = classifyRoll(message);
      if (kind !== "escapeSave" || save !== sender.restriction.save) return;
      const outcome = message.flags?.pf2e?.context?.outcome;
      if (outcome !== "success" && outcome !== "criticalSuccess") return;
      const actor = sender.combatant.actor;
      await actor.deleteEmbeddedDocuments("Item", [sender.restriction.effectId]);
      const owners = (game.users?.filter?.((u) => !u.isGM && actor.testUserPermission?.(u, "OWNER")) ?? []).map((u) => u.id);
      await ChatMessage.create({
        content: `<p>${esc(sender.restriction.abilityName)} -- you succeeded at the ${esc(save)} save and are no longer restricted.</p>`,
        whisper: owners.length ? owners : gmIds(),
      });
    } catch (err) {
      log.error?.(`${MODULE_ID} | #1094: escape-save handling failed:`, err?.message);
    }
  }

  /** renderChatMessageHTML (GM client): binds the override card's buttons. */
  function bindOverrideCard(message, html) {
    try {
      if (!game.user?.isGM) return;
      const root = html?.querySelector?.(".pf2edc-restrict-override");
      if (!root) return;
      const done = () => root.querySelectorAll("button").forEach((b) => (b.disabled = true));
      let handled = false;
      const detail = () => ({
        actorId: root.dataset.actorId, actorName: root.dataset.actorName, ability: root.dataset.ability, label: root.dataset.label,
        kindLabel: root.dataset.kind, gmName: game.user?.name,
      });
      root.querySelector("[data-restrict-allow]")?.addEventListener("click", async () => {
        if (handled) return;
        handled = true;
        done();
        const actor = game.actors?.get(root.dataset.actorId);
        const effect = (actor?.itemTypes?.effect ?? []).find((e) => e.id === root.dataset.effectId);
        await effect?.update?.({ [FLAG_PATH]: { kind: root.dataset.kind } });
        postRestrictionLog("granted", detail());
      });
      root.querySelector("[data-restrict-keep]")?.addEventListener("click", () => {
        if (handled) return;
        handled = true;
        done();
        postRestrictionLog("kept", detail());
      });
    } catch (err) {
      log.error?.(`${MODULE_ID} | #1094: override card binding failed:`, err?.message);
    }
  }

  return { onPreCreate, onCreate, bindOverrideCard, postRestrictionLog };
}

export function installActionRestriction() {
  const h = createRestrictionHandlers({
    game, ChatMessage, restrictionFor, isModuleCombat, isExcludedFromAutoPlay, partyActorIds, isActiveGmClient,
    speechMarkerFor: speechMarkerOf, // #1664
    enforcementMode: () => game.settings.get(MODULE_ID, "restrictionEnforcement"),
  });
  Hooks.on("preCreateChatMessage", (message) => h.onPreCreate(message));
  Hooks.on("createChatMessage", (message) => h.onCreate(message));
  Hooks.on("renderChatMessageHTML", (message, html) => h.bindOverrideCard(message, html));
}
