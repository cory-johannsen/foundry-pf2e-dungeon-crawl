/**
 * #3446 (capability C): a hazard's "a creature finishes an action" free action -- the Poisoned Dart Gallery's Continuous Barrage. The reviewed entry
 * lives in data/hazard-reactions.json (trigger kind `actionFinished`, resolved by the `strike` kind: the hazard's own Strike at the triggering
 * creature, no multiple attack penalty, no reaction budget).
 *
 * The module sees an action boundary reliably for an AI creature only (combat-leaves-2.mjs `recordAgentAction`): `fireActionFinished` runs there.
 * A player character's actions are rolled by the player, so the module never fires on one by itself: `onActionMessage` whispers the GM a one-click
 * "Continuous Barrage" button for an action-use chat message (never a damage or save roll) and the click fires it (`bindBarrageButton`). The
 * count of a player's actions stays the GM's call.
 *
 * The hazard fires only while it is JOINED to the combat (a hazard combatant, #2664), enabled (no `trapDisabled` flag, above 0 HP) and the creature
 * stands in its room (`hazardAreaFor`, capability A). A hazard's own actions never trigger it, and a re-entrancy guard keyed on the hazard id stops
 * the dart's own consequences re-triggering it. The hit's attack effect (`flesset-poison`) starts its affliction through the reviewed afflictions
 * table: triggerTrap's strike branch rolls and applies the dart but starts no affliction, so `triggerHazardStrike` does (the routine's darts too).
 * Every entry point swallows its own errors. Never imports dungeon-combat.mjs (#2388): the afflictions deps come in through `setHazardAfflictionCore`.
 */
import { hazardReactionsFor, getHazardReactionTable } from "./hazard-reactions.mjs";
import { fireHazardStrike } from "./hazard-reaction-runtime.mjs";
import { hazardAreaFor } from "./hazard-area.mjs";
import { isStrideRefusal } from "./stride-refusal.mjs"; // #3710
import { isHazardCombatant, moduleCombatOn } from "./hazard-turn.mjs";
import { triggerTrap, isPartyActor } from "./trap-combat.mjs";
import { applyExposure } from "./afflictions.mjs";
import { findSceneTokenForSpeaker } from "./save-speaker-combatant.mjs";
import { whisperGmContent } from "./combat-primitives.mjs";
import { whyBarrageSkipped, reportSkips, traceTrigger, describeValue } from "./hazard-trigger-diagnosis.mjs"; // #3708

const MODULE_ID = "pf2e-dungeon-crawl";
const CARD_FLAG = "barrageCard";
const TRIGGER_KIND = "actionFinished";
const HIT = new Set(["success", "criticalSuccess"]);
/** `flags.pf2e.context.type` of a chat message that is a creature USING an action. A damage roll and a save are consequences, never an action. */
const ACTION_CONTEXTS = new Set(["attack-roll", "spell-attack-roll", "spell-cast", "skill-check", "perception-check", "action"]);
/** `flags.pf2e.origin.type` of a card posted for a spell cast or an action used (these cards carry no roll context). */
const ACTION_ORIGINS = new Set(["spell", "action"]);

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);
const isGM = (deps) => (deps.isGM ?? (() => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM))();
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];

const candidateText = (c) => (c ? `type=${c.type ?? "?"} kind=${c.kind ?? "?"} cost=${c.cost ?? "?"} id=${c.id ?? "?"}` : "none");

/**
 * #3708: trace of recordAgentAction (combat-leaves-2.mjs) on the way to `fireActionFinished`: `stage` is "record-enter", "record-describe-failed" or
 * "record-stored" (the record was appended; the card render and `fireActionFinished` follow). One console.info line, once per (stage, combatant, candidate) until reload; never throws, never changes what runs.
 */
export function traceRecordAgentAction(stage, combatant, candidate, executionResult, extra = "") {
  traceTrigger(stage, `${combatant?.id ?? ""}:${candidate?.id ?? ""}`, () => `combatant='${combatant?.name ?? "?"}' id=${combatant?.id ?? "?"} candidate ${candidateText(candidate)} result=${describeValue(executionResult)}${extra ? ` ${extra}` : ""}`);
}

/** #3708: tells the active GM (once per session per cause) why a joined gallery cannot fire. Never changes what fires and never throws. */
async function diagnose(combat, combatant, deps) {
  try {
    await reportSkips(whyBarrageSkipped(combat, combatant, deps), { whisper: deps.whisper ?? whisperGmContent, table: deps.table });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3708: the trigger diagnosis failed:`, err?.message ?? err);
  }
}

// ---- the afflictions seam (module.mjs hands the combat core's `afflictionDeps` over once at load) ----

let afflictionCore = null;
/** `(combat) => Promise<afflictions deps>` from the combat core (module.mjs); null clears it. */
export function setHazardAfflictionCore(fn) {
  afflictionCore = typeof fn === "function" ? fn : null;
}

/**
 * Every status string the AI Stride executor returns (strideByPosture, stepToward and the planners in combat-leaves-4.mjs). Live the executors return
 * BARE values, not objects. #3710: the plain Stride branch of applyAgentDecision hands applyCandidateToTurnState a cost-0 candidate for the nine
 * refusals (stride-refusal.mjs's STRIDE_REFUSALS), so only "moved" and "disrupted" are charged, and only those finish an action for the Barrage
 * (it fires iff the action was deducted). recordAgentAction still passes this gate the ORIGINAL candidate (cost 1), so a refusal string is checked here.
 */
export const STRIDE_RESULT_STRINGS = Object.freeze([
  "moved", "disrupted", "carry-blocked", "no-speed", "no-clear-square", "blocked-by-forbidden-zone", "blocked-by-terrain", "already-there", "no-route", "blocked", "no-closer",
]);

/**
 * Whether what an AI executor returned (`executionResult`) is an action that was taken. Live shapes: an object (`{ skipped }` / `{ performed: false }`
 * is not taken, any other is), an array or a number (taken), a bare string ("moved"/"disrupted" or a Strike outcome: taken; a Stride refusal: not, #3710), null/undefined (a Strike with
 * no usable Strike, or no target: not taken). With `candidate`, an `endTurn` or a cost-0 candidate is never a finished action.
 */
export function actionWasPerformed(executionResult, candidate) {
  if (candidate && (candidate.type === "endTurn" || (typeof candidate.cost === "number" && candidate.cost <= 0))) return false;
  if (executionResult === null || executionResult === undefined) return false;
  if (isStrideRefusal(executionResult)) return false; // #3710: a Stride that did not happen is not an action taken
  if (typeof executionResult === "object" && !Array.isArray(executionResult)) {
    if (executionResult.skipped) return false;
    return executionResult.performed !== false;
  }
  return typeof executionResult === "string" || typeof executionResult === "number" || Array.isArray(executionResult);
}

const strikeOf = (hazardActor) => listOf(hazardActor?.system?.actions).find((a) => a?.type === "strike" && a.ready !== false) ?? null;
const attackEffectSlugs = (hazardActor) => {
  const item = strikeOf(hazardActor)?.item ?? listOf(hazardActor?.items).find((i) => i?.type === "melee");
  return Array.from(item?.system?.attackEffects?.value ?? []);
};

/**
 * triggerTrap, then (on a hit) the affliction the hazard's Strike names in `attackEffects` -- a slug with a reviewed row in the afflictions table
 * and an item of that slug on the hazard. Anything it cannot start is whispered to the GM to apply by hand. Returns the strike's outcome.
 * `host = { triggerTrap?, afflictions?, whisper? }` are test seams.
 */
export async function triggerHazardStrike(hazardActor, target, deps = {}, host = {}) {
  const outcome = await (host.triggerTrap ?? triggerTrap)(hazardActor, target, deps);
  if (!HIT.has(outcome)) return outcome;
  const whisper = host.whisper ?? whisperGmContent;
  try {
    const slugs = attackEffectSlugs(hazardActor);
    if (!slugs.length) return outcome;
    const source = host.afflictions ?? afflictionCore;
    const afflictions = typeof source === "function" ? await source(deps.combat ?? globalThis.game?.combat ?? null) : null;
    const victim = listOf(deps.combat?.combatants).find((c) => c.tokenId === (target.token?.id ?? target.token?.document?.id) || (!c.tokenId && c.actorId === target.actor?.id)) ?? null;
    for (const slug of slugs) {
      const def = afflictions?.table?.entries?.get?.(slug);
      const item = listOf(hazardActor.items).find((i) => (i.system?.slug ?? i.slug) === slug);
      if (!def || !item || !victim) {
        await whisper(`<p>${esc(hazardActor.name)}: the dart's ${esc(slug)} effect could not be started for ${esc(target.actor?.name ?? "the target")}; apply it by hand.</p>`);
        continue;
      }
      await applyExposure({ combatant: { actor: hazardActor, token: deps.hazardToken, name: hazardActor.name }, item, target: victim, afflictions }, { affliction: def.name });
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #3446: starting the dart's affliction failed:`, err?.message ?? err);
    try { await whisper(`<p>${esc(hazardActor.name)}: the dart's attack effect could not be started; apply it by hand.</p>`); } catch { /* the strike already resolved */ }
  }
  return outcome;
}

// ---- the trigger ----

const firing = new Set();

/** A hazard is active when it is not disabled, not destroyed and its hit points (when it has any) are above 0. */
function hazardActive(actor) {
  if (!actor || actor.getFlag?.(MODULE_ID, "trapDisabled") || flagOf(actor, "trapDisabled")) return false;
  const hp = actor.system?.attributes?.hp;
  if (actor.system?.attributes?.hasHealth && Number.isFinite(hp?.value) && hp.value <= 0) return false;
  return true;
}

/**
 * Every `{ entry, hazardCombatant }` that would fire at `combatant`: a joined, active hazard whose `actionFinished` entry is on and whose room holds
 * the creature. Empty for a hazard combatant (a hazard's own actions never trigger it) or a combatant without a token.
 */
export function barrageSources(combat, combatant, deps = {}) {
  if (!combat || !combatant?.token || isHazardCombatant(combatant) || combatant.actor?.type === "hazard") {
    traceTrigger("src-skip-combatant", combatant?.id, () => `combat=${combat?.id ?? "?"} combatant='${combatant?.name ?? "?"}' hasToken=${Boolean(combatant?.token)} isHazardCombatant=${Boolean(combatant && isHazardCombatant(combatant))} actorType=${combatant?.actor?.type ?? "?"}`);
    return [];
  }
  const out = [];
  const live = listOf(combat.combatants).filter((c) => !isHazardCombatant(c));
  for (const h of listOf(combat.combatants).filter(isHazardCombatant)) {
    const hid = h.actor?.id ?? h.id;
    if (!h.token || !hazardActive(h.actor)) {
      traceTrigger("src-no-token-or-inactive", hid, () => `hazard='${h.actor?.name ?? h.name}' hasToken=${Boolean(h.token)} active=${hazardActive(h.actor)} hp=${h.actor?.system?.attributes?.hp?.value ?? "?"}`);
      continue;
    }
    const table = deps.table ?? getHazardReactionTable();
    const entries = hazardReactionsFor(h.actor, table, { onDrift: deps.onDrift }).filter((e) => e.trigger.kind === TRIGGER_KIND);
    if (!entries.length) {
      traceTrigger("src-no-entries", hid, () => `hazard='${h.actor?.name}' items=${listOf(h.actor?.items).length} tableRows=${table.length} actionFinishedHazards=[${table.filter((e) => e.trigger?.kind === TRIGGER_KIND).map((e) => e.hazard).join("|")}]: no on actionFinished row matches this actor by NAME and item text`);
      continue;
    }
    const area = hazardAreaFor(combat.scene, h.token, { combatants: live });
    if (!area?.some((c) => c.id === combatant.id)) {
      traceTrigger("src-not-in-room", hid, () => `hazard='${h.actor?.name}' area=${area === null ? "null (no room under its token)" : `${area.length} creature(s)`} mover='${combatant.name}' at ${combatant.token.x},${combatant.token.y}`);
      continue;
    }
    for (const entry of entries) out.push({ entry, hazardCombatant: h });
  }
  return out;
}

/**
 * `combatant` finished an action: each hazard in `barrageSources` makes its dart Strike at it (the Strike resolves through the existing strike
 * service, so no multiple attack penalty and no reaction spent). `deps = { table?, isGM?, triggerTrap?, afflictions?, whisper?, announce?, executionResult?, candidate? }`.
 * Fires nothing when `deps.executionResult` is given and the action was not performed. Never throws. `{ fired }` lists the hazards that fired.
 */
export async function fireActionFinished(combat, combatant, deps = {}) {
  const fired = [];
  let diagnoseNow = false;
  try {
    traceTrigger("fire-enter", `${combatant?.id ?? ""}:${deps.candidate?.id ?? ""}`, () => `combatant='${combatant?.name ?? "?"}' id=${combatant?.id ?? "?"} hasResult=${"executionResult" in deps} result=${describeValue(deps.executionResult)} candidate ${candidateText(deps.candidate)} combatants=${listOf(combat?.combatants).length}`);
    if (!isGM(deps)) {
      traceTrigger("fire-not-gm", combatant?.id, () => `activeGM=${globalThis.game?.users?.activeGM?.name ?? "none"} activeGMisSelf=${globalThis.game?.users?.activeGM?.isSelf} userIsGM=${globalThis.game?.user?.isGM}`);
      return { fired };
    }
    if ("executionResult" in deps && !actionWasPerformed(deps.executionResult, deps.candidate)) {
      traceTrigger("fire-not-performed", `${combatant?.id ?? ""}:${deps.candidate?.id ?? ""}`, () => `result=${describeValue(deps.executionResult)} candidate ${candidateText(deps.candidate)}: the action was not deducted`);
      return { fired };
    }
    diagnoseNow = true;
    const whisper = deps.whisper ?? whisperGmContent;
    const sources = barrageSources(combat, combatant, { ...deps, onDrift: ({ hazard, reaction }) => whisper(`<p>${esc(hazard)}: the text of ${esc(reaction)} changed since it was reviewed, so it no longer fires by itself; run it by hand.</p>`) });
    traceTrigger("fire-sources", `${combatant?.id ?? ""}:${deps.candidate?.id ?? ""}`, () => `sources=${sources.length} combat=${combat?.id ?? "?"} combatants=${listOf(combat?.combatants).length} hazardCombatants=${listOf(combat?.combatants).filter(isHazardCombatant).length}`);
    for (const { entry, hazardCombatant } of sources) {
      const guard = hazardCombatant.actor?.id ?? hazardCombatant.id;
      if (firing.has(guard)) continue;
      firing.add(guard);
      try {
        await fireHazardStrike(
          entry,
          { hazardToken: hazardCombatant.token, hazardActor: hazardCombatant.actor, scene: combat.scene, mover: combatant.token, combat },
          { ...deps, triggerTrap: (a, t, d) => triggerHazardStrike(a, t, { ...d, combat }, { triggerTrap: deps.triggerTrap, afflictions: deps.afflictions, whisper: deps.whisper }) },
        );
        fired.push(hazardCombatant.actor.name);
      } catch (err) {
        console.warn(`${MODULE_ID} | #3446: ${hazardCombatant.actor?.name} Continuous Barrage failed:`, err?.message ?? err);
      } finally {
        firing.delete(guard);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3446: the action-finished trigger failed:`, err?.message ?? err);
  }
  if (diagnoseNow) await diagnose(combat, combatant, deps); // #3708: after the barrage, so a slow whisper never delays it
  return { fired };
}

// ---- a player character's action: a one-click GM button, never an automatic dart ----

/** Whether `message` is a creature using an action (an attack, a spell cast, a skill check, an action card), not a damage or save roll. */
export function isActionUseMessage(message) {
  const type = message?.flags?.pf2e?.context?.type;
  if (type) return ACTION_CONTEXTS.has(type);
  return ACTION_ORIGINS.has(message?.flags?.pf2e?.origin?.type);
}

/**
 * `createChatMessage` (active GM only): a player character's action-use message, in the room of an active gallery of a combat, whispers the GM one
 * button per message. It never fires by itself. Never throws.
 */
export async function onActionMessage(message, deps = {}) {
  try {
    if (!isGM(deps) || !isActionUseMessage(message)) return;
    const scene = (deps.getScene ?? ((id) => globalThis.game?.scenes?.get(id)))(message?.speaker?.scene);
    if (!scene) return;
    const { token } = findSceneTokenForSpeaker(message, scene);
    const actor = token?.actor;
    if (!actor || actor.type === "hazard" || !(deps.isPartyActor ?? isPartyActor)(actor)) return;
    const combat = (deps.moduleCombatOn ?? moduleCombatOn)(scene);
    const combatant = listOf(combat?.combatants).find((c) => c.tokenId === token.id);
    const sources = barrageSources(combat, combatant, deps);
    if (!sources.length) return await diagnose(combat, combatant, deps);
    const names = [...new Set(sources.map((s) => s.hazardCombatant.actor.name))].join(", ");
    const content = `<p><strong>${esc(actor.name)}</strong> finished an action in the ${esc(names)}.</p><button type="button" data-pf2edc-barrage="1">Continuous Barrage: ${esc(names)} fires at ${esc(actor.name)}</button>`;
    const flags = { [MODULE_ID]: { [CARD_FLAG]: { sceneId: scene.id, tokenId: token.id, used: false } } };
    if (deps.post) await deps.post(content, flags);
    else {
      const gmIds = globalThis.ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
      await globalThis.ChatMessage.create({ content, whisper: gmIds, flags });
    }
    await diagnose(combat, combatant, deps); // #3708: a sibling gallery that cannot fire
  } catch (err) {
    console.error(`${MODULE_ID} | #3446: whispering the Continuous Barrage button failed:`, err?.message ?? err);
  }
}

/** `renderChatMessageHTML`: wires the card's button (GM only); a click fires the barrage once and marks the card used. Never throws. */
export function bindBarrageButton(message, html, deps = {}) {
  try {
    const card = flagOf(message, CARD_FLAG);
    const root = html?.[0] ?? html;
    const button = root?.querySelector?.("[data-pf2edc-barrage]");
    if (!card || !button) return;
    if (card.used || !isGM(deps)) {
      button.disabled = true;
      return;
    }
    button.addEventListener("click", async (ev) => {
      ev.preventDefault();
      button.disabled = true;
      try {
        const scene = (deps.getScene ?? ((id) => globalThis.game?.scenes?.get(id)))(card.sceneId);
        const combat = (deps.moduleCombatOn ?? moduleCombatOn)(scene);
        const combatant = listOf(combat?.combatants).find((c) => c.tokenId === card.tokenId);
        await message.setFlag?.(MODULE_ID, CARD_FLAG, { ...card, used: true });
        await fireActionFinished(combat, combatant, deps);
      } catch (err) {
        console.error(`${MODULE_ID} | #3446: the Continuous Barrage button failed:`, err?.message ?? err);
      }
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #3446: binding the Continuous Barrage button failed:`, err?.message ?? err);
  }
}

/** Registers the two chat hooks (module.mjs, once at load). */
export function installHazardActionTrigger(deps = {}) {
  const Hooks = deps.Hooks ?? globalThis.Hooks;
  Hooks.on("createChatMessage", (message) => onActionMessage(message, deps.actionDeps));
  Hooks.on("renderChatMessageHTML", (message, html) => bindBarrageButton(message, html, deps.actionDeps));
}
