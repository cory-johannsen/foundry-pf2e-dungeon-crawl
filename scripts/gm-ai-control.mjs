/**
 * #2321: a GM marks a party member AI-controlled for the run, and back. This file holds the pure guards and owner lookup, and the
 * Foundry-facing wrapper (`setPartyMemberAiControlled`) and its two surfaces' helpers; it never imports the combat core (the agent turn
 * start is injected). The run list (`aiControlledActorIds`, written by `setActorAiControlled`) is what `isAgentEligible`,
 * `playerReactionOwners` and `effectiveMarchingOrder` already read, so reaction prompts skip a marked character and the marching order
 * follows it with no further code. The player's sheet and ownership are untouched.
 */

import { getRunState, setActorAiControlled } from "./dungeon-runner.mjs";
import { partyActorIds } from "./combat-primitives.mjs";
import { isModuleCombat, isPartyMarkedAi, PARTY_AI_FLAG } from "./combat-leaves.mjs";
import { isGmLessRunState } from "./npc-reactions.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const HUD_ACTION = "pf2edc-ai-control";

/** Combatant ids whose AI control was turned off during their own turn: the flag clears when that turn ends (`onAiControlTurnEnd`). */
const pendingClear = new Set();

/**
 * The first failing reason, in order: `not-gm`, `not-party`, `gm-less`, `no-combat`. `no-combat` (#2778) is when there is neither a run
 * nor a combatant of the actor in a module combat on the scene: nothing to mark the character in.
 */
export function aiControlGuard({ isGm, isParty, isGmLessRun, hasRun, hasCombatant = false }) {
  if (!isGm) return { ok: false, reason: "not-gm" };
  if (!isParty) return { ok: false, reason: "not-party" };
  if (isGmLessRun) return { ok: false, reason: "gm-less" };
  if (!hasRun && !hasCombatant) return { ok: false, reason: "no-combat" };
  return { ok: true, reason: null };
}

const OWNER = 3; // CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER

/** Ids of the non-GM users who own `actor` (`actor.ownership` is `{ userId: level, default: level }`). */
export function ownerUserIds(actor, users) {
  const ownership = actor?.ownership;
  if (!ownership || !users) return [];
  return Array.from(users)
    .filter((u) => u && !u.isGM && Number(ownership[u.id]) >= OWNER)
    .map((u) => u.id);
}

const sceneCombats = (sceneId) => Array.from(game.combats?.contents ?? game.combats ?? []).filter((c) => c.scene?.id === sceneId && isModuleCombat(c));

/** The actor's combatants in the module combats on `sceneId` (#2778). */
const actorCombatants = (actor, sceneId) =>
  sceneCombats(sceneId).flatMap((combat) => Array.from(combat.combatants ?? []).filter((c) => actor?.id && c.actor?.id === actor.id));

/** Whether the run on `sceneId` lists the party actor as AI-controlled, or (#2778) one of its module-combat combatants carries the mark. */
export function isPartyAiControlled(actor, sceneId) {
  if (!actor?.id) return false;
  const run = sceneId ? getRunState(sceneId) : null;
  if ((run?.aiControlledActorIds ?? []).includes(actor.id)) return true;
  return !!sceneId && actorCombatants(actor, sceneId).some(isPartyMarkedAi);
}

async function whisper(content, whisperTo) {
  if (!whisperTo.length) return;
  try {
    await ChatMessage.create({ content, whisper: whisperTo });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2321: posting the AI-control notice failed:`, err?.message ?? err);
  }
}

/**
 * Marks a party member AI-controlled for the run (`on`) or returns it to its player. `autoPlay(combat)` starts the agent turn when it is
 * that character's turn now (injected: this file never imports the combat core). Turning off during the character's own turn defers
 * the flag clear to the end of that turn, so the agent is never cut off mid-turn. Resolves `{ ok: true }` or `{ ok: false, reason }`
 * (a refusal writes nothing and tells the GM).
 */
export async function setPartyMemberAiControlled(actor, on, { sceneId, autoPlay = null } = {}) {
  const run = sceneId ? getRunState(sceneId) : null;
  const guard = aiControlGuard({
    isGm: !!game.user?.isGM,
    isParty: !!actor?.id && partyActorIds().has(actor.id),
    isGmLessRun: isGmLessRunState(run),
    hasRun: !!run,
    hasCombatant: !run && actorCombatants(actor, sceneId).length > 0,
  });
  if (!guard.ok) {
    ui.notifications?.warn(game.i18n.localize(`PF2EDC.AiControl.Refused.${guard.reason}`));
    return { ok: false, reason: guard.reason };
  }
  const changed = isPartyAiControlled(actor, sceneId) !== !!on;
  if (run) await setActorAiControlled(sceneId, actor.id, !!on);
  // #2778: with no run the mark lives on the combatant (`partyAiControlled`), beside the operational `agentControlled`.
  for (const combat of sceneCombats(sceneId)) {
    for (const combatant of Array.from(combat.combatants ?? [])) {
      if (combatant.actor?.id !== actor.id) continue;
      const flagged = combatant.getFlag(MODULE_ID, "agentControlled") === true;
      const marked = isPartyMarkedAi(combatant);
      const itsTurn = combat.combatant?.id === combatant.id;
      if (on) {
        pendingClear.delete(combatant.id);
        if (!run && !marked) await combatant.setFlag(MODULE_ID, PARTY_AI_FLAG, true);
        if (!flagged) await combatant.setFlag(MODULE_ID, "agentControlled", true);
        if (!flagged && itsTurn && !combatant.isDefeated) autoPlay?.(combat);
      } else if (flagged || marked) {
        if (itsTurn) pendingClear.add(combatant.id);
        else {
          if (flagged) await combatant.setFlag(MODULE_ID, "agentControlled", false);
          if (marked) await combatant.setFlag(MODULE_ID, PARTY_AI_FLAG, false);
        }
      }
    }
  }
  if (changed) {
    const key = on ? "PF2EDC.AiControl.NowAi" : "PF2EDC.AiControl.BackToPlayer";
    const content = `<p>${game.i18n.format(key, { name: actor.name })}</p>`;
    await whisper(content, ownerUserIds(actor, game.users));
    await whisper(content, Array.from(game.users ?? []).filter((u) => u.isGM).map((u) => u.id));
  }
  return { ok: true };
}

/** `pf2e.endTurn`: a character returned to its player during its own turn gets its flag cleared now that the turn is over. */
export async function onAiControlTurnEnd(combatant) {
  if (!combatant || !pendingClear.delete(combatant.id)) return;
  try {
    await combatant.setFlag(MODULE_ID, "agentControlled", false);
    if (isPartyMarkedAi(combatant)) await combatant.setFlag(MODULE_ID, PARTY_AI_FLAG, false);
  } catch (err) {
    console.error(`${MODULE_ID} | #2321: clearing the AI-control flag failed:`, err?.message ?? err);
  }
}

/** The tracker's context entries: Mark for a party combatant not under AI control, Return for one that is (GM only). */
export function aiControlMenuItems({ autoPlay = null } = {}) {
  const lookup = (li) => {
    const combat = game.combat;
    const combatant = combat?.combatants?.get?.(li?.dataset?.combatantId);
    const actor = combatant?.actor;
    const sceneId = combat?.scene?.id;
    const party = !!game.user?.isGM && !!actor?.id && partyActorIds().has(actor.id);
    return { actor, sceneId, party };
  };
  const entry = (name, icon, wantOn) => ({
    name,
    icon,
    condition: (li) => {
      const { actor, sceneId, party } = lookup(li);
      return party && isPartyAiControlled(actor, sceneId) === !wantOn;
    },
    callback: (li) => {
      const { actor, sceneId, party } = lookup(li);
      if (party) return setPartyMemberAiControlled(actor, wantOn, { sceneId, autoPlay });
      return undefined;
    },
  });
  return [
    entry("PF2EDC.AiControl.Mark", '<i class="fa-solid fa-robot"></i>', true),
    entry("PF2EDC.AiControl.Return", '<i class="fa-solid fa-user"></i>', false),
  ];
}

/** `renderTokenHUD`: the GM-only button on a party token, labelled by the run's current state. `app.object.document` is the token document. */
export function handleAiControlHud(app, element, { autoPlay = null } = {}) {
  try {
    const root = typeof element?.querySelector === "function" ? element : element?.[0];
    if (!root) return;
    root.querySelector(`[data-action="${HUD_ACTION}"]`)?.remove();
    if (!game.user?.isGM) return;
    const doc = app?.object?.document;
    const actor = doc?.actor;
    const sceneId = doc?.parent?.id;
    if (!actor?.id || !sceneId || !partyActorIds().has(actor.id)) return;
    // #2778: the control shows with a run, or with no run when the actor has a combatant in a module combat on the scene (what the guard accepts).
    if (!getRunState(sceneId) && !actorCombatants(actor, sceneId).length) return;
    const on = isPartyAiControlled(actor, sceneId);
    const label = game.i18n.localize(on ? "PF2EDC.AiControl.Return" : "PF2EDC.AiControl.Mark");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-icon";
    button.dataset.action = HUD_ACTION;
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.innerHTML = `<i class="fa-solid ${on ? "fa-user" : "fa-robot"}"></i>`;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void setPartyMemberAiControlled(actor, !on, { sceneId, autoPlay });
    });
    (root.querySelector(".col.right") ?? root).append(button);
  } catch (err) {
    console.error(`${MODULE_ID} | #2321: AI-control HUD button failed:`, err?.message ?? err);
  }
}
