/**
 * #2311: the Foundry half of the hazard reactions (scripts/hazard-reactions.mjs is the reviewed table and the pure
 * resolvers). Each handler reads one event the module already sees -- a skill-check or attack card
 * (`createChatMessage`), a hazard's HP change (`updateActor`), the Apple Turnover's failed detection check and a
 * trip wire (hooks in trap-combat.mjs's handleTrapTokenMove) -- finds the hazards on the scene whose reaction
 * entry has that trigger kind, and resolves through the existing trap machinery (`triggerTrap`'s basic-save and
 * strike branches). Active GM only; every handler swallows its own errors (never throws into the chat pipeline);
 * a hazard flagged `trapDisabled` never fires; each entry fires at most once per (hazard, creature, event) through
 * the `hazardReactionLatch` actor flag.
 */
import { rollStatisticForActor } from "./roll-statistic-for-actor.mjs"; // #2863
import {
  getHazardReactionTable,
  hazardReactionsFor,
  hazardTriggerKinds,
  parseChoiceSaveAction,
  chooseBetterSave,
  crashRect,
  shelfChain,
  parseDegreeSaveAction,
  resolveDegreeSave,
  parseForcedActionsAction, // #3450
  feetBetween, // #3450
} from "./hazard-reactions.mjs";
import {
  triggerTrap,
  announceTrap,
  whisperGMEscaped,
  escapeText,
  markTrapSpent,
  setHazardReactionHooks,
  isAffectableCreature,
  isPartyActor,
  withDialogsSuppressed,
  rollHazardDamage,
  DEGREE_OUTCOMES,
} from "./trap-combat.mjs";
import { parseBasicSaveAction, classifyTrapMove } from "./trap-mechanics.mjs";
import { footprint, isPositionChange } from "./placement.mjs";
import { noteArrival, positionOf } from "./token-destination.mjs"; // #3581
import { createZone } from "./prose-zones.mjs";
import { getRunState } from "./dungeon-runner.mjs";
import { roomRect } from "./dungeon-layout.mjs";
import { avoidingNoticeActorIds } from "./stealth-detection.mjs";
import { joinHazard, moduleCombatOn, routineFor, routineTargets, getRoutineTable } from "./hazard-turn.mjs"; // #2664, #3452
import { startHazardCombat } from "./hazard-start-combat.mjs"; // #4308
import { runSaveStep } from "./hazard-routine-save.mjs"; // #3452
import { IMMUNITY_TYPES, addHazardImmunity, hasHazardImmunity, isBelowMaxHp } from "./hazard-reset.mjs"; // #3452
import { setHazardDamageHandler } from "./hazard-damage-seam.mjs"; // #3452
import { findSceneTokenForSpeaker } from "./save-speaker-combatant.mjs"; // #3186
import { clearFlag } from "./clear-flag.mjs"; // #3517
import { guidedBeforeHazardSave } from "./guided-hazard-save.mjs"; // #4112
import { setForcedActions, applyDancingEffect, clearAllForcedActions, lockReactions } from "./forced-actions.mjs"; // #3450
import { footprintGapSquares, postPublicChat, whisperGmContent } from "./combat-primitives.mjs"; // #3450, #3452
import { stampActivity, stampIfMissing, resetIfQuiet } from "./hazard-activity.mjs"; // #3683

const MODULE_ID = "pf2e-dungeon-crawl";
import { immuneToAny, preludeRollOptions } from "./hazard-immunity.mjs"; // #3682
import { troopConditions, actorIsDeafened } from "./troop-segments.mjs"; // #3480, #3450
const KEY = "PF2EDC.Dungeon.Trap.Reaction.";
const LATCH_FLAG = "hazardReactionLatch";
const PENDING_HIT_FLAG = "hazardPendingHit";
/** The module's terrain vocabulary has no bare "difficult" kind: a mode-scoped rubble zone is a pure cost zone for exactly the listed modes. */
const DIFFICULT_TERRAIN = Object.freeze({ kind: "rubble", appliesToModes: ["land", "fly", "swim", "burrow", "climb"] });
/** The shelf's own sentences that this file resolves itself, so triggerTrap does not whisper them as unhandled riders. */
const SHELF_RIDERS = [/difficult terrain/i, /\bchain reaction\b/i, /another toppling shelf/i];

const isGM = (deps) => (deps.isGM ?? (() => globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM))();
const tableOf = (deps) => deps.table ?? getHazardReactionTable();
const lastSegment = (uuid) => (typeof uuid === "string" ? uuid.split(".").pop() : null);
const isFailure = (outcome) => outcome === "failure" || outcome === "criticalFailure";

function services(deps) {
  const whisper = deps.whisperGM ?? whisperGMEscaped;
  return {
    whisper,
    announce: deps.announce ?? ((key, data) => announceTrap(key, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, escapeText(v)])))),
    trigger: deps.triggerTrap ?? triggerTrap,
    join: deps.joinHazard ?? ((hazardToken, scene) => joinHazard(moduleCombatOn(scene), hazardToken)), // #2664
    startCombat: deps.startCombat ?? ((scene, hazardToken, opts) => startHazardCombat(scene, hazardToken, opts)), // #4308
    suppress: deps.suppress ?? withDialogsSuppressed,
    onDrift: ({ hazard, reaction }) => whisper(`${KEY}DriftChat`, { trap: hazard, reaction }),
  };
}

const sceneFor = (message, deps) => (deps.getScene ?? ((id) => globalThis.game?.scenes?.get(id)))(message?.speaker?.scene);

/** A hazard token: placed by the module (`trapHazard` flag) or any token whose actor is a hazard (a hand-placed one). */
const isHazardToken = (t) => !!t?.actor && (!!t.getFlag?.(MODULE_ID, "trapHazard") || t.actor.type === "hazard");

/**
 * #2664: the hazard joins the module combat (the "rolls initiative" line); the GM note stays when it could not join (no combat, simple hazard), once per hazard.
 * #4187: only a join (or an existing combatant) takes the `|initiative` latch. A firing with no combat used to take it too, so the hazard never joined a combat that
 * started later; the "could not join" note has its own `|initiativeNote` latch (cleared with the approach latches on a reset) and the next firing tries the join again.
 */
async function joinOrNote(entry, { hazardToken, hazardActor, scene }, svc) {
  const key = `${entry.key}|initiative`;
  const mem = `${hazardActor.id}|${key}|join`;
  if (inFlight.has(mem) || (hazardActor.getFlag?.(MODULE_ID, LATCH_FLAG) ?? {})[key] === true) return;
  inFlight.add(mem);
  try {
    let joined = await svc.join(hazardToken, scene);
    if (joined?.reason === "noCombat") {
      // #4308: no combat and a complex hazard: start the party-plus-hazard combat once (the leaf's guards decide), then join it. Any other answer keeps the by-hand note.
      const startKey = `${entry.key}|start`;
      const claim = async () => {
        const latch = hazardActor.getFlag?.(MODULE_ID, LATCH_FLAG) ?? {};
        if (latch[startKey] === true) return false;
        await hazardActor.setFlag(MODULE_ID, LATCH_FLAG, { ...latch, [startKey]: true });
        return true;
      };
      const started = await svc.startCombat(scene, hazardToken, { claim });
      if (started?.started || started?.reason === "busy") joined = await svc.join(hazardToken, scene);
    }
    if (joined?.joined || joined?.reason === "already") {
      await hazardActor.setFlag(MODULE_ID, LATCH_FLAG, { ...(hazardActor.getFlag?.(MODULE_ID, LATCH_FLAG) ?? {}), [key]: true });
    } else {
      await latched(hazardActor, `${key}Note`, true, async () => { await svc.whisper(`${KEY}InitiativeNote`, { trap: hazardActor.name }); });
    }
  } finally {
    inFlight.delete(mem);
  }
}

/** The entries of `hazardActor` with this trigger kind (the pin check runs here: a drifted text matches none). */
function entriesFor(hazardActor, kind, deps, svc) {
  return hazardReactionsFor(hazardActor, tableOf(deps), { onDrift: svc.onDrift }).filter((e) => e.trigger.kind === kind);
}

const itemFor = (hazardActor, entry) => Array.from(hazardActor.items ?? []).find((i) => i?.type === "action" && i.name === entry.reaction);

const inFlight = new Set();

/**
 * Runs `fn` at most once per (hazard, key, value): the latch is a hazard actor flag (a Map of key -> value), taken
 * before `fn` runs (so a re-entrant event cannot fire twice) and guarded in memory while the flag write is in flight.
 * `value` true latches for good; a round key latches for that round only.
 */
async function latched(hazardActor, key, value, fn) {
  const mem = `${hazardActor.id}|${key}`;
  if (inFlight.has(mem)) return false;
  const latch = hazardActor.getFlag?.(MODULE_ID, LATCH_FLAG) ?? {};
  if (latch[key] === value) return false;
  inFlight.add(mem);
  try {
    await hazardActor.setFlag(MODULE_ID, LATCH_FLAG, { ...latch, [key]: value });
    await fn();
  } finally {
    inFlight.delete(mem);
  }
  return true;
}

/** A round (in combat) or a 6-second span of world time (outside combat) identifies "this round" for a repeatable field. */
function roundKey() {
  const combat = globalThis.game?.combat;
  if (combat?.started) return `${combat.id}:${combat.round}`;
  return `t${Math.floor((globalThis.game?.time?.worldTime ?? 0) / 6)}`;
}

async function postNotes(entry, hazardActor, who, svc) {
  for (const note of entry.notes) await svc.whisper(note, { trap: hazardActor.name, name: who });
}

async function announceFired(entry, hazardActor, who, svc) {
  await svc.announce(`${KEY}Fired`, { name: who, trap: hazardActor.name, reaction: entry.reaction });
}

// ---- Steam Jet: a failed skill check by a creature inside the hazard's footprint ----

async function fireSteamJet(entry, { hazardToken, hazardActor, scene, mover }, svc) {
  await announceFired(entry, hazardActor, mover.name, svc);
  await postNotes(entry, hazardActor, mover.name, svc);
  await svc.trigger(hazardActor, { actor: mover.actor, token: mover.object ?? mover }, { hazardToken, scene });
}

/** `createChatMessage`: a failed skill check by a creature inside a hazard's footprint fires its skillCheckFailed reaction. */
export async function handleHazardSkillCheck(message, deps = {}) {
  try {
    if (!isGM(deps)) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "skill-check") return;
    if (Array.from(context.options ?? []).includes("secret")) return;
    if (!isFailure(context.outcome)) return;
    const scene = sceneFor(message, deps);
    const svc = services(deps);
    const size = scene?.grid?.size ?? 100;
    // #3186: an unlinked creature's roll names its actor, not a token; several tokens of one actor are told apart by the hazard footprint.
    const hazardsHit = (token) => {
      const fp = footprint(token, size);
      return Array.from(scene.tokens).filter((hazardToken) => {
        if (!isHazardToken(hazardToken) || hazardToken.actor.getFlag?.(MODULE_ID, "trapDisabled")) return false;
        return entriesFor(hazardToken.actor, "skillCheckFailed", deps, svc).length > 0 && classifyTrapMove(footprint(hazardToken, size), fp) === "trigger";
      });
    };
    const { token: mover, ambiguous } = findSceneTokenForSpeaker(message, scene, { triggers: (t) => t.actor?.type !== "hazard" && hazardsHit(t).length > 0 });
    if (ambiguous.length > 1) {
      const names = [...new Set(ambiguous.flatMap((t) => hazardsHit(t).map((h) => h.actor.name)))].join(", ");
      return await svc.whisper(`${KEY}AmbiguousSpeakerChat`, { trap: names, name: ambiguous[0].actor?.name ?? ambiguous[0].name });
    }
    if (!mover?.actor || mover.actor.type === "hazard") return;
    const moverFp = footprint(mover, size);
    for (const hazardToken of Array.from(scene.tokens)) {
      const hazardActor = hazardToken.actor;
      if (!isHazardToken(hazardToken) || hazardActor.getFlag?.(MODULE_ID, "trapDisabled")) continue;
      for (const entry of entriesFor(hazardActor, "skillCheckFailed", deps, svc)) {
        if (classifyTrapMove(footprint(hazardToken, size), moverFp) !== "trigger") continue;
        await latched(hazardActor, `${entry.key}|${mover.id}`, roundKey(), () => fireSteamJet(entry, { hazardToken, hazardActor, scene, mover }, svc));
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2311: hazard skill-check reaction failed:`, err?.message ?? err);
  }
}

// ---- Apple Turnover: the creature's choice of Reflex or Fortitude, approximated by the better modifier ----

function clumsyValue(actor, slug) {
  const found = troopConditions(actor).find((c) => c.slug === slug && c.active !== false);
  return Number(found?.value ?? found?.system?.value?.value ?? 0);
}

async function fireChoiceSave(entry, { hazardToken, hazardActor, scene, mover }, svc) {
  const item = itemFor(hazardActor, entry);
  const spec = parseChoiceSaveAction(item?.system?.description?.value);
  const actor = mover.actor;
  const save = spec && chooseBetterSave(actor, spec.saves);
  const stat = save && actor.saves?.[save];
  if (!spec || !stat?.roll) {
    await svc.whisper("PF2EDC.Dungeon.Trap.SaveUnavailableChat", { trap: hazardActor.name, name: actor.name, save: save ?? spec?.saves?.join("/") ?? "?" });
    return;
  }
  await announceFired(entry, hazardActor, mover.name ?? actor.name, svc);
  await postNotes(entry, hazardActor, actor.name, svc);
  await guidedBeforeHazardSave(hazardActor, { actor, token: mover.object ?? mover }, save); // #4112
  const roll = await svc.suppress(() => rollStatisticForActor(actor, `save:${save}`, { dc: { value: spec.dc }, origin: hazardActor, item, token: mover.object ?? mover, createMessage: true })); // #2863
  const outcome = DEGREE_OUTCOMES[roll?.degreeOfSuccess] ?? null;
  if (outcome === null) {
    await svc.whisper("PF2EDC.Dungeon.Trap.SaveUnavailableChat", { trap: hazardActor.name, name: actor.name, save });
    return;
  }
  if (!isFailure(outcome)) return;
  const { slug, value } = spec.condition;
  // Same-named conditions do not stack: Clumsy 1 on a creature that is already Clumsy 1 or more changes nothing.
  if (clumsyValue(actor, slug) >= value) return;
  await (value === 1 ? actor.increaseCondition(slug) : actor.increaseCondition(slug, { value }));
}

/** trap-combat hook: a party token's secret Perception check against the hazard failed. */
export async function onDetectionFailed({ hazardToken, hazardActor, tokenDoc, scene }, deps = {}) {
  if (hazardActor.getFlag?.(MODULE_ID, "trapDisabled")) return;
  const svc = services(deps);
  for (const entry of entriesFor(hazardActor, "detectionFailed", deps, svc)) {
    await latched(hazardActor, `${entry.key}|${tokenDoc.actor.id}`, true, () => fireChoiceSave(entry, { hazardToken, hazardActor, scene, mover: tokenDoc }, svc));
  }
}

// ---- Viper Urn: the trip wire already runs the urn's Strike; this adds the Viper note ----

/** trap-combat hook: the trip wire was pulled (the existing overlap trigger already ran). */
export async function onTripWire({ hazardActor, tokenDoc }, deps = {}) {
  const svc = services(deps);
  for (const entry of entriesFor(hazardActor, "tripWire", deps, svc)) {
    await postNotes(entry, hazardActor, tokenDoc.name ?? tokenDoc.actor?.name, svc);
  }
}

// ---- Toppling Shelves: an attack that does not destroy the shelf ----

const overlapsRect = (rect, fp) => rect.gx < fp.gx + fp.gw && rect.gx + rect.gw > fp.gx && rect.gy < fp.gy + fp.gh && rect.gy + rect.gh > fp.gy;

async function createCrashTerrain(scene, hazardToken, rect, svc, hazardActor) {
  const size = scene.grid?.size ?? 100;
  try {
    await createZone(scene, {
      name: hazardActor.name,
      shape: "burst",
      distanceFeet: 0,
      center: { x: (rect.gx + rect.gw / 2) * size, y: (rect.gy + rect.gh / 2) * size },
      rect: { x: rect.gx * size, y: rect.gy * size, width: rect.gw * size, height: rect.gh * size },
      terrain: DIFFICULT_TERRAIN,
      durationSeconds: null,
      followsSource: false,
      sourceTokenId: hazardToken.id ?? null,
      itemKey: "hazard-topple",
      gridSize: size,
      gridDistance: scene.grid?.distance ?? 5,
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | #2311: creating the crash terrain failed:`, err?.message ?? err);
    await svc.whisper(`${KEY}TerrainFailedChat`, { trap: hazardActor.name });
  }
}

/** The shelf topples: the crash block, a basic Reflex through triggerTrap over its creatures, terrain, then the chain. */
async function fireCrashSave(entry, ctx, svc, visited) {
  const { hazardToken, hazardActor, scene, source } = ctx;
  visited.add(hazardActor.id);
  const size = scene.grid?.size ?? 100;
  const item = itemFor(hazardActor, entry);
  const parsed = parseBasicSaveAction(item?.system?.description?.value);
  if (!parsed?.areaRectFeet) return;
  const rect = crashRect(footprint(hazardToken, size), footprint(source, size), Math.round(parsed.areaRectFeet / (scene.grid?.distance || 5)));
  await hazardActor.setFlag(MODULE_ID, "trapTriggered", true);
  await markTrapSpent(hazardToken);
  await announceFired(entry, hazardActor, source.name ?? source.actor?.name, svc);
  await postNotes(entry, hazardActor, source.name ?? source.actor?.name, svc);
  const targets = Array.from(scene.tokens)
    .filter((t) => t !== hazardToken && t.actor && t.actor !== hazardActor && t.actor.type !== "hazard" && isAffectableCreature(t.actor))
    .filter((t) => overlapsRect(rect, footprint(t, size)))
    .map((t) => ({ actor: t.actor, token: t.object ?? t }));
  await svc.trigger(hazardActor, { actor: source.actor, token: source.object ?? source }, { hazardToken, scene, areaTargets: targets, handledRiders: SHELF_RIDERS });
  await createCrashTerrain(scene, hazardToken, rect, svc, hazardActor);
  // The chain: a shelf this one crashes into topples too, away from this one; the visited set stops a loop.
  const neighbours = Array.from(scene.tokens)
    .filter((t) => t !== hazardToken && isHazardToken(t) && t.actor.name === hazardActor.name)
    .filter((t) => !t.actor.getFlag?.(MODULE_ID, "trapTriggered") && !t.actor.getFlag?.(MODULE_ID, "trapDisabled"))
    .map((t) => ({ id: t.actor.id, token: t, fp: footprint(t, size) }));
  for (const next of shelfChain({ rect, shelves: neighbours, visited })) {
    visited.add(next.id);
    for (const nextEntry of entriesFor(next.token.actor, "attackNotDestroyed", ctx.deps, svc)) {
      await fireCrashSave(nextEntry, { ...ctx, hazardToken: next.token, hazardActor: next.token.actor, source: hazardToken }, svc, visited);
    }
  }
}

async function topple(hazardToken, source, scene, deps, svc) {
  const hazardActor = hazardToken.actor;
  if (hazardActor.getFlag?.(MODULE_ID, "trapDisabled") || hazardActor.getFlag?.(MODULE_ID, "trapTriggered")) return;
  for (const entry of entriesFor(hazardActor, "attackNotDestroyed", deps, svc)) {
    await latched(hazardActor, `${entry.key}|topple`, true, () => fireCrashSave(entry, { hazardToken, hazardActor, scene, source, deps }, svc, new Set()));
  }
}

/**
 * `createChatMessage`: an attack roll against a hazard with an attackNotDestroyed reaction. A miss topples it at
 * once; a hit waits for its damage (handleHazardHpChange).
 */
export async function handleHazardAttack(message, deps = {}) {
  try {
    if (!isGM(deps)) return;
    const context = message?.flags?.pf2e?.context;
    if (context?.type !== "attack-roll") return;
    const scene = sceneFor(message, deps);
    const hazardToken = scene?.tokens?.get?.(lastSegment(context.target?.token));
    if (!hazardToken || !isHazardToken(hazardToken) || hazardToken.actor.type !== "hazard") return;
    // #3186: an attacker's position is irrelevant to an attack on a hazard, so no footprint narrowing; several candidates are ambiguous.
    const { token: attacker, ambiguous } = findSceneTokenForSpeaker(message, scene);
    if (!attacker?.actor && ambiguous.length < 2) return;
    const svc = services(deps);
    if (!entriesFor(hazardToken.actor, "attackNotDestroyed", deps, svc).length) return;
    if (ambiguous.length > 1) return await svc.whisper(`${KEY}AmbiguousSpeakerChat`, { trap: hazardToken.actor.name, name: ambiguous[0].actor?.name ?? ambiguous[0].name });
    if (!attacker?.actor) return;
    if (isFailure(context.outcome)) return await topple(hazardToken, attacker, scene, deps, svc);
    if (context.outcome === "success" || context.outcome === "criticalSuccess") {
      await hazardToken.actor.setFlag(MODULE_ID, PENDING_HIT_FLAG, {
        sceneId: scene.id,
        tokenId: hazardToken.id,
        attackerTokenId: attacker.id,
        hpBefore: hazardToken.actor.system?.attributes?.hp?.value ?? null,
      });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2311: hazard attack reaction failed:`, err?.message ?? err);
  }
}

/** `updateActor`: the damage of a hit landed on a hazard; HP still above 0 means the attack did not destroy it. */
export async function handleHazardHpChange(actor, changes, deps = {}) {
  try {
    if (!isGM(deps)) return;
    const hp = changes?.system?.attributes?.hp?.value;
    if (typeof hp !== "number" || actor?.type !== "hazard") return;
    const pending = actor.getFlag?.(MODULE_ID, PENDING_HIT_FLAG);
    if (!pending || !(hp < pending.hpBefore)) return;
    await clearFlag(actor, MODULE_ID, PENDING_HIT_FLAG);
    if (hp <= 0) return;
    const scene = (deps.getScene ?? ((id) => globalThis.game?.scenes?.get(id)))(pending.sceneId);
    const hazardToken = scene?.tokens?.get?.(pending.tokenId);
    const attacker = scene?.tokens?.get?.(pending.attackerTokenId);
    if (!hazardToken || !attacker?.actor) return;
    await topple(hazardToken, attacker, scene, deps, services(deps));
  } catch (err) {
    console.error(`${MODULE_ID} | #2311: hazard HP reaction failed:`, err?.message ?? err);
  }
}

// ---- Spew Toxins: a visible living creature enters the furnace's room ----

/** A vent's Strike at the entering creature through triggerTrap's strike branch (a complex hazard is called directly). */
async function fireStrike(entry, { hazardToken, hazardActor, scene, mover }, svc) {
  await announceFired(entry, hazardActor, mover.name ?? mover.actor.name, svc);
  await postNotes(entry, hazardActor, mover.name ?? mover.actor.name, svc);
  await svc.trigger(hazardActor, { actor: mover.actor, token: mover.object ?? mover }, { hazardToken, scene });
  // #2664: a complex hazard joins the module combat; with no combat the "rolls initiative" line stays a GM note, once per hazard.
  await joinOrNote(entry, { hazardToken, hazardActor, scene }, svc);
}

/**
 * #3446: a hazard's Strike at `mover` through triggerTrap's strike branch for a hazard that is ALREADY in the combat (Continuous Barrage, a free
 * action): the announcement and the entry's notes, then the Strike. No initiative join (the hazard is a combatant already) and no latch (it fires on
 * every action). Returns triggerTrap's outcome. `fireStrike` above stays private: it joins the combat, which this must not.
 */
export async function fireHazardStrike(entry, { hazardToken, hazardActor, scene, mover, combat }, deps = {}) {
  const svc = services(deps);
  await announceFired(entry, hazardActor, mover.name ?? mover.actor.name, svc);
  await postNotes(entry, hazardActor, mover.name ?? mover.actor.name, svc);
  return svc.trigger(hazardActor, { actor: mover.actor, token: mover.object ?? mover }, { hazardToken, scene, combat });
}

/**
 * #2749: Blood Drain's Drain Blood: "All living creatures in the room are dealt (2d6+8) void damage (basic Fortitude DC 26). On a failure, a creature increases
 * the value of their drained condition by 1. The trap then rolls initiative." The entry's own save step (the routine save step's shape, so the damage, the basic
 * save multipliers and `increaseConditions` are the ONE code path of runSaveStep, whose `living` filter leaves out the non-living) runs over every creature token whose
 * footprint overlaps the room, hidden or not (area effects apply to a hidden bonded guardian as to its ward, #2857); the trap then joins the combat (joinOrNote). Never throws.
 */
async function fireAreaSave(entry, { hazardToken, hazardActor, scene, mover, rect, size }, svc, deps) {
  const core = deps.saveCore ?? reactionCore?.saveCore;
  if (typeof core?.rollSave !== "function") return await svc.whisper(`${KEY}AreaSaveUnavailableNote`, { trap: hazardActor.name });
  await announceFired(entry, hazardActor, mover.name ?? mover.actor.name, svc);
  await postNotes(entry, hazardActor, mover.name ?? mover.actor.name, svc);
  const combat = moduleCombatOn(scene);
  const inCombat = (token) => combatantsOf(combat).find((c) => c.tokenId === token.id || c.token?.id === token.id);
  const targets = Array.from(scene.tokens)
    .filter((t) => t !== hazardToken && t.actor && t.actor !== hazardActor && t.actor.type !== "hazard" && isAffectableCreature(t.actor))
    .filter((t) => overlapsRect(rect, footprint(positionOf(t), size)))
    .map((t) => inCombat(t) ?? { id: t.id, tokenId: t.id, name: t.name ?? t.actor.name, actor: t.actor, token: t.object ?? t, isDefeated: false, getFlag: () => undefined });
  const me = combatantOfToken(combat, hazardToken.id) ?? { id: hazardToken.id, tokenId: hazardToken.id, name: hazardActor.name, actor: hazardActor, token: hazardToken, isDefeated: false, getFlag: () => undefined }; // not in the combat yet: it rolls initiative after
  await runSaveStep(combat, me, entry.resolve.save, { ...core, post: deps.post ?? postPublicChat, whisper: deps.whisperContent ?? whisperGmContent, rollType: deps.rollType, targets });
  await joinOrNote(entry, { hazardToken, hazardActor, scene }, svc);
}

/** Whether the creature is Avoiding Notice (its Stealth, not its visibility, decides what the furnace senses). */
function isAvoidingNotice(actor) {
  return (
    avoidingNoticeActorIds([{ id: actor.id, exploration: actor.system?.exploration ?? [], items: Array.from(actor.items ?? []).map((i) => ({ id: i.id, slug: i.slug })) }]).length > 0
  );
}

/** `updateToken`: a living, visible party creature stepping into the room of an entersRoom hazard (hazard token flagged with that room's `dungeonSlot`). */
export async function handleHazardRoomEntry(tokenDoc, changes, deps = {}) {
  try {
    if (!isPositionChange(changes ?? {})) return;
    if (!isGM(deps)) return;
    const actor = tokenDoc?.actor;
    if (!(deps.isPartyActor ?? isPartyActor)(actor)) return;
    const scene = tokenDoc.parent;
    if (!scene || actor.modeOfBeing !== "living" || !isAffectableCreature(actor)) return;
    const state = (deps.getRunState ?? getRunState)(scene.id);
    if (!state) return;
    const svc = services(deps);
    const size = scene.grid?.size ?? 100;
    noteArrival(tokenDoc, changes); // #3581: the destination, not the document (it keeps the old square until the animation lands)
    const moverFp = footprint(positionOf(tokenDoc), size);
    for (const hazardToken of Array.from(scene.tokens)) {
      const hazardActor = hazardToken.actor;
      const roomId = hazardToken.getFlag?.(MODULE_ID, "dungeonSlot");
      if (!isHazardToken(hazardToken) || !roomId || hazardActor.getFlag?.(MODULE_ID, "trapDisabled")) continue;
      const entries = entriesFor(hazardActor, "entersRoom", deps, svc);
      const position = state.layoutPositionByRoomId?.[roomId];
      if (!entries.length || !position) continue;
      const rect = (deps.roomRect ?? roomRect)(state.seed, roomId, position.rank, position.col);
      if (!overlapsRect(rect, moverFp)) continue;
      for (const entry of entries) {
        await latched(hazardActor, `${entry.key}|enters|${actor.id}`, true, async () => {
          if (entry.resolve.kind === "areaSave") return await fireAreaSave(entry, { hazardToken, hazardActor, scene, mover: tokenDoc, rect, size }, svc, deps); // #2749: no Stealth clause in the trigger
          if (isAvoidingNotice(actor)) return await svc.whisper(`${KEY}SneakingChat`, { trap: hazardActor.name, name: actor.name });
          await fireStrike(entry, { hazardToken, hazardActor, scene, mover: tokenDoc }, svc);
        });
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2311: hazard room-entry reaction failed:`, err?.message ?? err);
  }
}

// ---- Toss: a skill check to disable the hazard; the degrees come from the item's own text ----

/** The persistent-damage condition pf2e itself builds when a persistent formula is dropped on an actor (formula, type, DC 15). */
async function addPersistent(actor, { formula, type }, hazardActor, svc) {
  const base = globalThis.game?.pf2e?.ConditionManager?.getCondition?.("persistent-damage")?.toObject?.();
  if (!base) return await svc.whisper("PF2EDC.Dungeon.Trap.RiderChat", { trap: hazardActor.name, text: `${actor.name} takes ${formula} persistent ${type} damage.` });
  await actor.createEmbeddedDocuments("Item", [{ ...base, system: { ...base.system, persistent: { ...base.system?.persistent, formula, damageType: type, dc: 15 } } }]);
}

async function fireDegreeSave(entry, { hazardToken, hazardActor, scene, mover }, svc) {
  const item = itemFor(hazardActor, entry);
  const spec = parseDegreeSaveAction(item?.system?.description?.value);
  const actor = mover.actor;
  const stat = spec && actor.saves?.[spec.save];
  if (!spec || !stat?.roll) {
    await svc.whisper("PF2EDC.Dungeon.Trap.SaveUnavailableChat", { trap: hazardActor.name, name: actor.name, save: spec?.save ?? "?" });
    return;
  }
  await announceFired(entry, hazardActor, actor.name, svc);
  await postNotes(entry, hazardActor, actor.name, svc);
  const token = mover.object ?? mover;
  await guidedBeforeHazardSave(hazardActor, { actor, token }, spec.save); // #4112
  const roll = await svc.suppress(() => rollStatisticForActor(actor, `save:${spec.save}`, { dc: { value: spec.dc }, origin: hazardActor, item, token, extraRollOptions: ["damaging-effect"], createMessage: true })); // #2863
  const outcome = DEGREE_OUTCOMES[roll?.degreeOfSuccess] ?? null;
  if (!outcome) {
    await svc.whisper("PF2EDC.Dungeon.Trap.SaveUnavailableChat", { trap: hazardActor.name, name: actor.name, save: spec.save });
    return;
  }
  const degree = resolveDegreeSave(outcome, spec);
  if (degree.multiplier > 0) {
    const damage = await rollHazardDamage(hazardActor, spec, { hazardToken });
    await actor.applyDamage({ damage: degree.multiplier === 1 ? damage : damage.alter(degree.multiplier, 0), token, item, rollOptions: new Set() }); // dmg-reaction: hazard hazard damage // #3249: pf2e calls rollOptions.has at 0 HP
  }
  if (degree.prone) await actor.increaseCondition?.("prone");
  if (degree.persistent) await addPersistent(actor, degree.persistent, hazardActor, svc);
  await joinOrNote(entry, { hazardToken, hazardActor, scene }, svc);
}

// ---- Dance of Death: the Prelude, a creature approaching within 30 feet of the orchestra (#3450) ----

/** #3683: the world clock (seconds) through the deps seam; undefined when unreadable. */
const worldNow = (deps) => (deps.worldTime ?? (() => globalThis.game?.time?.worldTime))();

/** The combatant of `combat` for a token (a creature the Prelude reached before it joined the combat has none). */
const combatantOfToken = (combat, tokenId) => Array.from(combat?.combatants?.contents ?? combat?.combatants ?? []).find((c) => c.tokenId === tokenId || c.token?.id === tokenId) ?? null;

/**
 * The Prelude's save and what each degree does: the count (the reviewed table of the entry), Off-Guard and no reactions on anything but a critical
 * success. The save and its DC are read from the item's own text; the haunt then rolls initiative (joinOrNote), whatever the degree.
 */
async function firePrelude(entry, { hazardToken, hazardActor, scene, mover }, svc, deps) {
  const item = itemFor(hazardActor, entry);
  const spec = parseForcedActionsAction(item?.system?.description?.value);
  const actor = mover.actor;
  const stat = spec && actor.saves?.[spec.save];
  if (!spec || !stat?.roll) {
    await svc.whisper("PF2EDC.Dungeon.Trap.SaveUnavailableChat", { trap: hazardActor.name, name: actor.name, save: spec?.save ?? "?" });
    return;
  }
  await announceFired(entry, hazardActor, actor.name, svc);
  await stampActivity(hazardActor, worldNow(deps)); // #3683: the Prelude is the orchestra's activity; the hour of quiet runs from here
  await postNotes(entry, hazardActor, actor.name, svc);
  await guidedBeforeHazardSave(hazardActor, { actor, token: mover.object ?? mover }, spec.save); // #4112
  const roll = await svc.suppress(() => rollStatisticForActor(actor, `save:${spec.save}`, { dc: { value: spec.dc }, origin: hazardActor, item, token: mover.object ?? mover, extraRollOptions: preludeRollOptions(item), createMessage: true })); // #3682; #2863: the item's traits as roll options so the system's incapacitation shift applies; harmless if it also derives them (a Set)
  const outcome = DEGREE_OUTCOMES[roll?.degreeOfSuccess] ?? null;
  const count = outcome === null ? undefined : entry.resolve.degrees[outcome];
  if (count === undefined) {
    await svc.whisper("PF2EDC.Dungeon.Trap.SaveUnavailableChat", { trap: hazardActor.name, name: actor.name, save: spec.save });
    return;
  }
  if (count > 0) {
    await setForcedActions(actor, { source: hazardToken.id, count });
    if (entry.resolve.offGuard) await applyDancingEffect(actor, hazardToken.id);
    if (entry.resolve.noReactions) {
      const combat = moduleCombatOn(scene);
      const combatant = combatantOfToken(combat, mover.id);
      if (combatant) await (deps.lockReactions ?? lockReactions)(combat, combatant);
      else await svc.whisper(`${KEY}NoReactionsNote`, { trap: hazardActor.name, name: actor.name });
    }
  }
  await joinOrNote(entry, { hazardToken, hazardActor, scene }, svc);
}

/**
 * `updateToken`: a creature that settles within an approachesWithin entry's distance of the orchestra makes the Prelude save once. Any creature
 * (a character or an NPC); a Deafened one (a troop with a Deafened segment too) cannot hear it and is unaffected. Active GM only; a disabled or
 * destroyed hazard never fires. Never throws.
 */
export async function handleHazardApproach(tokenDoc, changes, deps = {}) {
  try {
    if (!isPositionChange(changes ?? {})) return;
    if (!isGM(deps)) return;
    const actor = tokenDoc?.actor;
    const scene = tokenDoc?.parent;
    if (!scene || !actor || actor.type === "hazard" || !isAffectableCreature(actor)) return;
    const svc = services(deps);
    const size = scene.grid?.size ?? 100;
    const gridFeet = scene.grid?.distance ?? 5;
    noteArrival(tokenDoc, changes); // #3581
    const mover = positionOf(tokenDoc); // where it will be: { x, y, width, height }
    for (const hazardToken of Array.from(scene.tokens)) {
      const hazardActor = hazardToken.actor;
      if (!isHazardToken(hazardToken) || hazardToken.id === tokenDoc.id || hazardActor.type !== "hazard" || hazardActor.getFlag?.(MODULE_ID, "trapDisabled")) continue;
      if (hazardActor.system?.attributes?.hasHealth && hazardActor.system?.attributes?.hp?.value <= 0) continue;
      for (const entry of entriesFor(hazardActor, "approachesWithin", deps, svc)) {
        if (feetBetween(footprintGapSquares(hazardToken, mover, size), gridFeet) > entry.trigger.feet) continue;
        await resetIfQuiet(hazardActor, entry.key, worldNow(deps)); // #3683: an hour of quiet readies the orchestra again (before the latch check)
        await latched(hazardActor, `${entry.key}|approach|${tokenDoc.id}`, true, async () => {
          await stampIfMissing(hazardActor, worldNow(deps)); // #3683: every recorded approach latch carries a stamp (a Deafened or immune approach is not activity: an existing stamp is never moved)
          if (actorIsDeafened(actor)) return await svc.whisper(`${KEY}CannotHearNote`, { trap: hazardActor.name, name: actor.name }); // it cannot hear the orchestra: unaffected
          const item = itemFor(hazardActor, entry);
          const immune = entry.immuneBy && immuneToAny(actor, entry.immuneBy, { traits: item?.system?.traits?.value ?? [], onUnreadable: () => svc.whisper(`${KEY}ImmuneUnreadableNote`, { trap: hazardActor.name, name: actor.name }) }); // #3682: the troop actor's immunities, not a segment's
          if (immune) {
            await svc.whisper(`${KEY}ImmuneNote`, { trap: hazardActor.name, name: actor.name, type: immune });
            return await joinOrNote(entry, { hazardToken, hazardActor, scene }, svc); // unaffected, but the haunt rolls initiative as for any approach
          }
          await firePrelude(entry, { hazardToken, hazardActor, scene, mover: tokenDoc }, svc, deps);
        });
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3450: hazard approach reaction failed:`, err?.message ?? err);
  }
}

/** The orchestra is disabled or destroyed: every creature it set dancing is released (the records of that hazard token only). Never throws. */
export async function clearHazardDancers({ hazardToken, scene }, deps = {}) {
  try {
    if (!hazardToken?.id) return;
    await (deps.clearAllForcedActions ?? clearAllForcedActions)(moduleCombatOn(scene ?? hazardToken.parent), hazardToken.id, { scene: scene ?? hazardToken.parent });
  } catch (err) {
    console.error(`${MODULE_ID} | #3450: releasing the dancers failed:`, err?.message ?? err);
  }
}

/** `updateActor`: a hazard reduced to 0 HP is destroyed, so its dancers are released. Active GM only. Never throws. */
export async function handleHazardDestroyed(actor, changes, deps = {}) {
  try {
    if (!isGM(deps)) return;
    const hp = changes?.system?.attributes?.hp?.value;
    if (typeof hp !== "number" || hp > 0 || actor?.type !== "hazard") return;
    const tokens = deps.tokensOf?.(actor) ?? (actor.getActiveTokens?.() ?? []).map((t) => t.document ?? t);
    for (const hazardToken of tokens) await clearHazardDancers({ hazardToken, scene: hazardToken.parent }, deps);
  } catch (err) {
    console.error(`${MODULE_ID} | #3450: hazard destroyed handler failed:`, err?.message ?? err);
  }
}

// ---- Aethusa's Prison: the hazard takes damage (#3452) ----

let reactionCore = null;
/** `{ saveCore, markReactionUsed }` from module.mjs (the save core of hazard-turn-runtime's setHazardSaveCore, and the combat's reaction ledger); null clears it. */
export function setHazardReactionCore(core) {
  reactionCore = core ?? null;
}

/** AI tuning or reading, dispatcher to accept: a hazard has one reaction a round, and Lockdown Protocol (the eruption, the immunity and initiative) is the one it spends when it can; Energy Immunity is what it falls back on when there is no module combat to run Lockdown in. */
export const HAZARD_REACTION_PREFERENCE = Object.freeze(["lockdown", "energyImmunity"]);

const reacting = new Set();
const combatantsOf = (combat) => Array.from(combat?.combatants?.contents ?? combat?.combatants ?? []);
const reactionSpent = (combat, combatant) => combat.getFlag?.(MODULE_ID, "reactionUsed")?.[combatant.id] === combat.round;

/** The hazard's token: a synthetic actor's own, else its first active token. */
const tokenOfHazard = (actor, deps) => actor.token ?? (deps.tokensOf?.(actor) ?? (actor.getActiveTokens?.() ?? []).map((t) => t.document ?? t))[0] ?? null;

/** Chromatic Eruption as part of Lockdown Protocol: the reviewed routine row's own eruption step, run through the wired save core. True when it ran. */
async function runEruption(actor, token, combat, combatant, svc, deps) {
  const core = deps.saveCore ?? reactionCore?.saveCore;
  const step = routineFor(actor, deps.routineTable ?? getRoutineTable())?.steps?.find((st) => st.typeRoll);
  if (!step || typeof core?.rollSave !== "function" || !isBelowMaxHp(actor)) {
    await svc.whisper(`${KEY}NoEruptionNote`, { trap: actor.name });
    return false;
  }
  const me = combatant ?? { id: token.id, tokenId: token.id, name: actor.name, actor, token, isDefeated: false, getFlag: () => undefined }; // not in the combat yet: it joins after the eruption
  const targets = routineTargets(combat, me, step.targets, { feet: step.feet, segments: true }); // #4393: one target per troop segment
  if (targets === null) {
    await svc.whisper(`${KEY}NoEruptionNote`, { trap: actor.name });
    return false;
  }
  await runSaveStep(combat, me, step, { ...core, post: deps.post ?? postPublicChat, whisper: deps.whisperContent ?? whisperGmContent, rollType: deps.rollType, targets });
  return true;
}

/**
 * The hazard took damage (hazard-damage-seam.mjs: `types` are the energy types that hurt it, `amount` what lands after hardness). Lockdown Protocol runs the
 * eruption, gives the hazard immunity to the triggering type until it resets and rolls initiative; Energy Immunity gives the immunity alone. One reaction a
 * round while the hazard is in the combat; more than one energy type at once, or no module combat to run Lockdown in, is the GM's call (a note, never a guess).
 * No loop: while a reaction runs, damage events of that hazard are ignored (the eruption damages creatures, never the hazard). Active GM only; never throws.
 */
export async function onHazardDamaged(actor, { types = [], amount = 0 } = {}, deps = {}) {
  try {
    if (!isGM(deps) || actor?.type !== "hazard" || actor.getFlag?.(MODULE_ID, "trapDisabled") || !(amount > 0)) return;
    const hp = actor.system?.attributes?.hp?.value;
    if (typeof hp === "number" && hp <= 0) return; // destroyed: nothing to react
    if (reacting.has(actor.id)) return;
    const svc = services(deps);
    const entries = entriesFor(actor, "takesDamage", deps, svc);
    const energy = [...new Set(types)].filter((t) => IMMUNITY_TYPES.includes(t) && !hasHazardImmunity(actor, t));
    if (!entries.length || !energy.length) return;
    reacting.add(actor.id);
    try {
      const token = tokenOfHazard(actor, deps);
      if (!token) return;
      if (energy.length > 1) return await svc.whisper(`${KEY}MultiTypeNote`, { trap: actor.name, types: energy.join(", ") });
      const [type] = energy;
      const scene = token.parent;
      const combat = (deps.moduleCombatOn ?? moduleCombatOn)(scene);
      const combatant = combatantsOf(combat).find((c) => c.tokenId === token.id) ?? null;
      if (combat && combatant && reactionSpent(combat, combatant)) return await svc.whisper(`${KEY}ReactionSpentNote`, { trap: actor.name, type });
      const wanted = HAZARD_REACTION_PREFERENCE.map((kind) => entries.find((e) => e.resolve.kind === kind)).filter(Boolean);
      const lockdown = wanted.find((e) => e.resolve.kind === "lockdown");
      const energyImmunity = wanted.find((e) => e.resolve.kind === "energyImmunity");
      let spentId = combatant?.id ?? null;
      if (lockdown && combat) {
        await runEruption(actor, token, combat, combatant, svc, deps);
        const added = await addHazardImmunity(actor, type);
        const joined = combatant ? null : await svc.join(token, scene);
        spentId = combatant?.id ?? joined?.combatantId ?? null;
        await svc.whisper(added.ok ? `${KEY}LockdownNote` : `${KEY}LockdownImmunityFailedNote`, { trap: actor.name, type, reason: added.reason ?? "" }); // #3700: never announce an immunity that was not added
      } else if (energyImmunity) {
        if (lockdown) await svc.whisper(`${KEY}LockdownNoCombatNote`, { trap: actor.name, type }); // no module combat to run the eruption in
        const added = await addHazardImmunity(actor, type);
        await svc.whisper(added.ok ? `${KEY}EnergyImmunityNote` : `${KEY}ImmunityFailedNote`, { trap: actor.name, type, reason: added.reason ?? "" }); // #3700
      } else return;
      if (combat && spentId) await (deps.markReactionUsed ?? reactionCore?.markReactionUsed)?.(combat, spentId, combat.round);
    } finally {
      reacting.delete(actor.id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3452: hazard damage reaction failed:`, err?.message ?? err);
  }
}

/** trap-combat hook: a skill check to disable the hazard, before the check resolves (any result, success included). */
export async function onDisableAttempt({ hazardToken, hazardActor, actor, scene }, deps = {}) {
  if (hazardActor.getFlag?.(MODULE_ID, "trapDisabled")) return;
  const svc = services(deps);
  const mover = Array.from(scene?.tokens ?? []).find((t) => t.actor?.id === actor?.id);
  if (!mover) return;
  for (const entry of entriesFor(hazardActor, "disableAttempt", deps, svc)) {
    await fireDegreeSave(entry, { hazardToken, hazardActor, scene, mover }, svc);
  }
}

/** Registers the trap-combat hooks (kindsFor and the three events trap-combat.mjs owns). Called once from module.mjs. */
export function installHazardReactions(deps = {}) {
  setHazardDamageHandler((actor, taken) => onHazardDamaged(actor, taken, deps)); // #3452
  setHazardReactionHooks({
    kindsFor: (actor) =>
      hazardTriggerKinds(actor, getHazardReactionTable(), {
        onDrift: globalThis.game?.user?.isGM ? services(deps).onDrift : undefined,
      }),
    onDetectionFailed: (payload) => onDetectionFailed(payload, deps),
    onTripWire: (payload) => onTripWire(payload, deps),
    onDisableAttempt: (payload) => onDisableAttempt(payload, deps),
    onHazardDisabled: (payload) => clearHazardDancers(payload, deps), // #3450
  });
}
