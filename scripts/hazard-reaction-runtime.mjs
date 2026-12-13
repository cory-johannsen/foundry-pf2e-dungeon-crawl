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
import {
  getHazardReactionTable,
  hazardReactionsFor,
  hazardTriggerKinds,
  parseChoiceSaveAction,
  chooseBetterSave,
  crashRect,
  shelfChain,
} from "./hazard-reactions.mjs";
import {
  triggerTrap,
  announceTrap,
  whisperGMEscaped,
  escapeText,
  markTrapSpent,
  setHazardReactionHooks,
  isAffectableCreature,
  withDialogsSuppressed,
  DEGREE_OUTCOMES,
} from "./trap-combat.mjs";
import { parseBasicSaveAction, classifyTrapMove } from "./trap-mechanics.mjs";
import { footprint } from "./placement.mjs";
import { createZone } from "./prose-zones.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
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
    suppress: deps.suppress ?? withDialogsSuppressed,
    onDrift: ({ hazard, reaction }) => whisper(`${KEY}DriftChat`, { trap: hazard, reaction }),
  };
}

const sceneFor = (message, deps) => (deps.getScene ?? ((id) => globalThis.game?.scenes?.get(id)))(message?.speaker?.scene);

/** A hazard token: placed by the module (`trapHazard` flag) or any token whose actor is a hazard (a hand-placed one). */
const isHazardToken = (t) => !!t?.actor && (!!t.getFlag?.(MODULE_ID, "trapHazard") || t.actor.type === "hazard");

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
    const mover = scene?.tokens?.get?.(message.speaker?.token);
    if (!mover?.actor || mover.actor.type === "hazard") return;
    const svc = services(deps);
    const size = scene.grid?.size ?? 100;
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
  const found = (actor.itemTypes?.condition ?? []).find((c) => c.slug === slug && c.active !== false);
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
  const roll = await svc.suppress(() => stat.roll({ dc: { value: spec.dc }, origin: hazardActor, item, token: mover.object ?? mover, createMessage: true }));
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
    const attacker = scene?.tokens?.get?.(message.speaker?.token);
    if (!hazardToken || !isHazardToken(hazardToken) || !attacker?.actor || hazardToken.actor.type !== "hazard") return;
    const svc = services(deps);
    if (!entriesFor(hazardToken.actor, "attackNotDestroyed", deps, svc).length) return;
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
    await actor.unsetFlag?.(MODULE_ID, PENDING_HIT_FLAG);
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

/** Registers the trap-combat hooks (kindsFor and the three events trap-combat.mjs owns). Called once from module.mjs. */
export function installHazardReactions(deps = {}) {
  setHazardReactionHooks({
    kindsFor: (actor) =>
      hazardTriggerKinds(actor, getHazardReactionTable(), {
        onDrift: globalThis.game?.user?.isGM ? services(deps).onDrift : undefined,
      }),
    onDetectionFailed: (payload) => onDetectionFailed(payload, deps),
    onTripWire: (payload) => onTripWire(payload, deps),
  });
}
