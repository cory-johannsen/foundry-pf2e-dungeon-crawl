import { clearHazardDefeated } from "./hazard-hp.mjs"; // #4228
import { segmentViews } from "./troop-segments.mjs"; // #4393
import { descriptionHash } from "./npc-prose-table.mjs";
import { hazardAreaFor } from "./hazard-area.mjs"; // #3251
import { validateSaveStep, runSaveStep } from "./hazard-routine-save.mjs"; // #3251
import { validateMoveStep, moveStepsUnwired, runMoveStep } from "./hazard-routine-move.mjs"; // #3447
import { roomStepsProblems } from "./hazard-routine-room.mjs"; // #3678
import { ROOM_STEP_ACTIONS, validateRoomStep, roomRowProblems, roomStepsUnwired, runRoomStep } from "./hazard-routine-room.mjs"; // #3448
import { validateCastStep, castStepsUnwired, runCastStep } from "./hazard-routine-cast.mjs"; // #3449
import { creaturesInFootprint, footprintReadable } from "./hazard-room-state.mjs"; // #3448
import { feetBetween, hazardReactionsFor, getHazardReactionTable } from "./hazard-reactions.mjs"; // #3452: the 5/10/5 foot count; #3683: the approach entries
import { stampActivity } from "./hazard-activity.mjs"; // #3683
import { footprintGapSquares } from "./combat-primitives.mjs"; // #3452
import { bindParts, partsRowProblems, validatePerPartStep, partsUnwired, runPerPart, rowIsStateful, partStatesReadable } from "./hazard-parts.mjs"; // #3451, #3581
import { TARGET_SET_FLAG, readPartState, writePartState, readTargetSet, liveMembers, designateTargets, trapPointOf } from "./hazard-part-state.mjs"; // #3581
import { placeHazardParts, siblingPartCombatant, partCountReason } from "./hazard-part-placement.mjs"; // #3688
import { floodCardHtml, floodCardFlags } from "./hazard-flood-exposure.mjs"; // #3606
import { cardHintsHtml } from "./hazard-flag-hints.mjs"; // #3678
import { channelsButtonHtml, channelsCardFlags } from "./hazard-channels-button.mjs"; // #3757
import { validateHealStep, healHazard, resetHazard, isBelowMaxHp, pinnedAbilityItem } from "./hazard-reset.mjs"; // #3452

// #2664: a complex hazard triggered during a module combat becomes a combatant (the system's own Stealth initiative), takes a turn
// (a reviewed routine runs, otherwise a GM card), stays out of the win condition, targeting and XP, and leaves the tracker when
// disabled or at combat end. Simple hazards never join. Never imports dungeon-combat.mjs (#2388): the turn dispatcher calls
// `hazardTurn` through a deps bag.
const MODULE_ID = "pf2e-dungeon-crawl";
export const HAZARD_COMBATANT_FLAG = "hazardCombatant";

/** Whether `actor` is a complex hazard (the system gives only these an initiative). */
export function isComplexHazard(actor) {
  return actor?.type === "hazard" && actor?.system?.details?.isComplex === true;
}

/** Whether `combatant` is a hazard the module added to a combat. Works on a Combatant document or its source. */
export function isHazardCombatant(combatant) {
  if (!combatant) return false;
  return (combatant.getFlag?.(MODULE_ID, HAZARD_COMBATANT_FLAG) ?? combatant.flags?.[MODULE_ID]?.[HAZARD_COMBATANT_FLAG]) === true;
}

const listOf = (c) => Array.from(c?.contents ?? c ?? []);

/**
 * Adds a triggered complex hazard to `combat` and rolls its Stealth initiative. Idempotent (an existing combatant for the token is
 * returned). Never throws. `{ joined, combatantId?, reason? }`; reason is "simple", "noCombat" or "already".
 */
export async function joinHazard(combat, hazardToken) {
  try {
    const actor = hazardToken?.actor;
    if (!isComplexHazard(actor)) return { joined: false, reason: "simple" };
    if (!combat || typeof combat.createEmbeddedDocuments !== "function") return { joined: false, reason: "noCombat" };
    const existing = listOf(combat.combatants).find((c) => c.tokenId === hazardToken.id);
    if (existing) return { joined: false, combatantId: existing.id, reason: "already" };
    const sibling = siblingPartCombatant(combat.scene, hazardToken, listOf(combat.combatants)); // #3688: one combatant per hazard, not one per part token
    if (sibling) return { joined: false, combatantId: sibling.id, reason: "already" };
    const partsRow = routineFor(actor)?.parts ? routineFor(actor) : null;
    if (partsRow) await placeHazardParts(combat.scene, hazardToken, partsRow, { combatants: listOf(combat.combatants) }); // #3688: tops up a short set before the hazard joins; never throws
    const [created] = await combat.createEmbeddedDocuments("Combatant", [
      { tokenId: hazardToken.id, actorId: actor.id, sceneId: combat.scene?.id ?? hazardToken.parent?.id, flags: { [MODULE_ID]: { [HAZARD_COMBATANT_FLAG]: true } } },
    ]);
    if (!created) return { joined: false, reason: "noCombat" };
    await clearHazardDefeated(created); // #4228: the token's actor persists between combats; an HP-less hazard that carries a leftover dead status must not join skipped
    await combat.rollInitiative([created.id], { skipDialog: true });
    await designateParts(combat, hazardToken); // #3581: a stateful parts row (the Telekinetic Swarm Trap) names its targets once, here
    return { joined: true, combatantId: created.id };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2664: joining the hazard to the combat failed:`, err?.message ?? err);
    return { joined: false, reason: "noCombat" };
  }
}

/**
 * #3581: when the hazard's row keeps per-part state, the creatures in its module room become the trap's target set (the anchor token's
 * `hazardTargetSet`, token ids: "even if they leave or others enter") and each part gets `hazardPartState` { extraDice 0, targetId, home }, a different
 * creature each when there are enough; a part that already holds a state keeps its `home` (its decoration's place). Never throws; a row that cannot be
 * bound (wrong token count, no module room) writes nothing and stays a GM card.
 */
async function designateParts(combat, hazardToken) {
  try {
    const row = routineFor(hazardToken.actor);
    if (!rowIsStateful(row)) return;
    const parts = bindParts(combat.scene, hazardToken, { count: row.parts.count, combatants: listOf(combat.combatants) });
    if (!parts) return;
    const creatures = listOf(combat.combatants).filter((c) => !isHazardCombatant(c) && !c.isDefeated && c.token);
    const inRoom = hazardAreaFor(combat.scene, hazardToken, { combatants: creatures }) ?? [];
    const ids = inRoom.map((c) => c.token.id);
    await hazardToken.setFlag(MODULE_ID, TARGET_SET_FLAG, ids);
    const picks = designateTargets(parts, inRoom, { scene: combat.scene, trapToken: hazardToken });
    for (const t of parts) await writePartState(t, { extraDice: 0, targetId: picks.get(t.id) ?? null, home: readPartState(t)?.home ?? { x: t.x, y: t.y } });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3581: designating the hazard's parts failed:`, err?.message ?? err);
  }
}

/** The module combat on `scene` (flagged for a dungeon slot or an encounter), or null. */
export function moduleCombatOn(scene, combats = globalThis.game?.combats) {
  return listOf(combats).find((c) => c.scene?.id === scene?.id && (c.getFlag?.(MODULE_ID, "dungeonSlot") != null || c.getFlag?.(MODULE_ID, "encounterId") != null)) ?? null;
}

/** Removes the hazard's combatant (the token stays on the map). Never throws; true when one was removed. */
export async function leaveHazard(combat, hazardToken) {
  try {
    const c = listOf(combat?.combatants).find((x) => x.tokenId === hazardToken?.id && isHazardCombatant(x));
    if (!c) return false;
    await c.delete();
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #2664: removing the hazard from the combat failed:`, err?.message ?? err);
    return false;
  }
}

/** Removes every hazard combatant of `combat` (combat end). Never throws. */
export async function leaveAllHazards(combat) {
  let n = 0;
  for (const c of listOf(combat?.combatants).filter(isHazardCombatant)) {
    try { await c.delete(); n += 1; } catch (err) { console.warn(`${MODULE_ID} | #2664: removing a hazard combatant failed:`, err?.message ?? err); }
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------
// The routine table (data/hazard-routines.json): pinned by hazard name + routine descriptionHash, whole-or-nothing per row.

export const ROUTINE_TARGETS = Object.freeze(["allCreatures", "adjacentCreatures", "oneRandomCreature", "nearestAdjacentCreature", "hazardArea", "hazardFootprint", "hazardEmanation"]);
const HASH_RE = /^[0-9a-f]{14}$/;
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function rowProblems(e) {
  const p = [];
  if (!isObj(e)) return ["row must be an object"];
  if (!nonEmpty(e.name)) p.push("name required");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the row's own");
  if (!Array.isArray(e.steps) || e.steps.length === 0) p.push("steps must be a non-empty array");
  else e.steps.forEach((s, i) => {
    if (isObj(s) && s.action === "save") p.push(...validateSaveStep(s, ROUTINE_TARGETS).map((m) => `steps[${i}]: ${m}`)); // #3251
    else if (isObj(s) && s.action === "move") p.push(...validateMoveStep(s).map((m) => `steps[${i}]: ${m}`)); // #3447
    else if (isObj(s) && ROOM_STEP_ACTIONS.includes(s.action)) p.push(...validateRoomStep(s).map((m) => `steps[${i}]: ${m}`)); // #3448
    else if (isObj(s) && s.action === "heal") p.push(...validateHealStep(s).map((m) => `steps[${i}]: ${m}`)); // #3452
    else if (isObj(s) && s.action === "perPart") p.push(...validatePerPartStep(s, validateMoveStep).map((m) => `steps[${i}]: ${m}`)); // #3451
    else if (isObj(s) && s.action === "castSpell") p.push(...validateCastStep(s).map((m) => `steps[${i}]: ${m}`)); // #3449
    else if (!isObj(s) || s.action !== "trigger" || !ROUTINE_TARGETS.includes(s.targets)) p.push(`steps[${i}] must be { action: "trigger" | "save" | "move" | "heal" | "castSpell" | "perPart" | "raise" | "startOfTurn" | "sink", targets: ${ROUTINE_TARGETS.join(" | ")} }`);
  });
  if (Array.isArray(e.steps)) e.steps.forEach((s, i) => { if (isObj(s) && s.requiresBelowMax !== undefined && s.requiresBelowMax !== true) p.push(`steps[${i}]: requiresBelowMax must be true when present`); }); // #3452
  p.push(...partsRowProblems(e)); // #3451: the parts field and its perPart step
  p.push(...roomRowProblems(e)); // #3448: the room block, the actions and the channels of a row with room steps
  return p;
}

/** `{ entries, problems }`: a bad or duplicate row is dropped with a problem and the rest load. */
export function validateRoutineTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = rowProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (seen.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(pin);
    entries.push(structuredClone(e));
  });
  return { entries, problems };
}

let TABLE = [];
export const getRoutineTable = () => TABLE;
export const setRoutineTable = (entries) => { TABLE = Array.isArray(entries) ? entries : []; };

export async function loadRoutineTable() {
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/hazard-routines.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateRoutineTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2664: skipping hazard routine ${problem}`);
    TABLE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2664: hazard routine table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The routine row for `actor` (name plus the hash of its `system.details.routine` text), or null (a changed text matches nothing). */
export function routineFor(actor, table = TABLE) {
  const text = actor?.system?.details?.routine;
  if (!text) return null;
  const hash = descriptionHash(text);
  return table.find((e) => e.name === actor.name && e.descriptionHash === hash) ?? null;
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The creatures a step's `targets` names: live combatants that are not hazards. `hazardArea` (#3251) is null when the scene has no module room at the hazard. */
export function routineTargets(combat, combatant, targets, { random = Math.random, gridSize = combat?.scene?.grid?.size ?? 100, feet, segments = false } = {}) {
  const live = listOf(combat?.combatants).filter((c) => c.id !== combatant.id && !isHazardCombatant(c) && !c.isDefeated && c.token);
  // #4393: with `segments`, a troop is one entry PER SEGMENT (a segment view, its own token and actor) and each area kind below tests that segment's own token: "an ability that affects
  // all creatures in a certain range affects all segments in range (make any checks or saves separately for each segment)". Only a save step asks for it; a move or a cast keeps the combatant.
  const pool = segments ? live.flatMap((c) => segmentViews(c)) : live;
  if (targets === "allCreatures") return pool;
  if (targets === "hazardArea") return hazardAreaFor(combat?.scene, combatant.token, { combatants: pool });
  if (targets === "hazardFootprint") return footprintReadable(combatant.token) ? creaturesInFootprint(combat?.scene, combatant.token, pool) : null; // #3448: null (an unreadable token) keeps the routine a GM card // #3448: Quicksand's own patch
  if (targets === "hazardEmanation") { // #3452: every living non-hazard combatant within `feet` of the hazard's token edge (the 5/10/5 count); null when the token or the feet cannot be read
    if (!footprintReadable(combatant.token) || !Number.isInteger(feet)) return null;
    const gridFeet = combat?.scene?.grid?.distance ?? 5;
    return pool.filter((c) => c.actor?.type !== "hazard" && footprintReadable(c.token) && feetBetween(footprintGapSquares(combatant.token, c.token, gridSize), gridFeet) <= feet);
  }
  if (targets === "adjacentCreatures") {
    const reach = (a, b) => {
      const ax = a.x / gridSize, ay = a.y / gridSize, bx = b.x / gridSize, by = b.y / gridSize;
      const gap = (p, ps, q, qs) => Math.max(0, Math.max(p - (q + qs), q - (p + ps)));
      return Math.max(gap(ax, a.width ?? 1, bx, b.width ?? 1), gap(ay, a.height ?? 1, by, b.height ?? 1)) <= 0.0001;
    };
    return live.filter((c) => reach(combatant.token, c.token));
  }
  if (targets === "nearestAdjacentCreature") { // #3451: one Strike has one target: the adjacent creature nearest the token's centre (straight-line distance, list order on a tie)
    const centre = (t) => ({ x: t.x + ((t.width ?? 1) * gridSize) / 2, y: t.y + ((t.height ?? 1) * gridSize) / 2 });
    const from = centre(combatant.token);
    const dist = (c) => { const p = centre(c.token); return Math.hypot(p.x - from.x, p.y - from.y); };
    const near = routineTargets(combat, combatant, "adjacentCreatures", { gridSize });
    return near.length ? [near.reduce((best, c) => (dist(c) < dist(best) ? c : best))] : [];
  }
  if (targets === "designated") { // #3581: the part's designated creature (its state's targetId, or the id the runner holds this turn), only within 5 ft reach after its move; otherwise no Strike, no substitute
    const id = combatant.designatedId !== undefined ? combatant.designatedId : readPartState(combatant.token)?.targetId;
    return id ? routineTargets(combat, combatant, "adjacentCreatures", { gridSize }).filter((c) => c.token.id === id) : [];
  }
  if (targets === "oneRandomCreature") return live.length ? [live[Math.floor(random() * live.length)]] : [];
  return [];
}

/**
 * Runs a reviewed routine: each step triggers the hazard's own modelled action at its targets. Never throws; the number of triggers, or
 * null when a `hazardArea` step has no module room (#3251): nothing runs then, the whole routine stays a GM card.
 */
export async function runRoutine(combat, combatant, row, deps) {
  if (row.steps.some((s) => (s.targets === "hazardArea" || s.targets === "hazardFootprint" || s.targets === "hazardEmanation") && routineTargets(combat, combatant, s.targets, { ...deps, feet: s.feet }) === null)) return null;
  if (row.steps.some((s) => s.ability && !pinnedAbilityItem(combatant.actor, s.ability))) return null; // #3452: an ability text changed since it was reviewed: the whole routine stays a GM card
  const parts = row.parts ? bindParts(combat?.scene, combatant.token, { count: row.parts.count, combatants: listOf(combat?.combatants) }) : null; // #3451: the hazard's tokens, bound once for the turn
  if (row.parts && !parts) return null; // #3451: fewer or more tokens than the row's count, no module room, or an unreadable part: the whole routine stays a GM card
  const stateful = rowIsStateful(row);
  const targetSet = stateful ? readTargetSet(combatant.token) : null;
  if (stateful && (!targetSet || !partStatesReadable(parts, row))) return null; // #3581: a part with no readable state (a missing home) or no target set is never guessed: the routine stays a GM card
  let n = 0;
  for (const step of row.steps) {
    if (step.requiresBelowMax && !isBelowMaxHp(combatant.actor)) continue; // #3452: the step's Requirements ("less than its maximum Hit Points"), read live after the heal before it
    if (step.action === "heal") { // #3452: Self-Repair; a separate branch so the other step kinds' branches stay untouched
      const { healed, atMax } = await healHazard(combatant.actor, combatant.token, step.amount, pinnedAbilityItem(combatant.actor, step.ability));
      n += 1;
      const hp = combatant.actor?.system?.attributes?.hp;
      await deps.post?.(`<p>The <strong>${esc(combatant.actor?.name)}</strong> repairs itself${healed > 0 ? `, regaining ${healed} Hit Points (${hp?.value}/${hp?.max})` : ""}.</p>`);
      if (step.thenResetAtMax && atMax) { // "if the prison is at maximum Hit Points, the hazard deactivates and immediately resets": the rest of the routine is skipped
        if (deps.pending) deps.pending.reset = true; // hazardTurn removes the combatant after the turn ends (a turn that deletes its own combatant would skip a turn)
        else await resetHazard(combat, combatant.token, { leave: leaveHazard });
        await deps.post?.(`<p>The <strong>${esc(combatant.actor?.name)}</strong> is at its maximum Hit Points: it deactivates and resets.</p>`);
        break;
      }
      continue;
    }
    if (step.action === "save") { // #3251: the step rolls its own save and applies its reviewed degrees
      n += await runSaveStep(combat, combatant, step, { ...(deps.saveCore ?? {}), post: deps.post, whisper: deps.whisper, rollType: deps.rollType, targets: routineTargets(combat, combatant, step.targets, { ...deps, feet: step.feet, segments: true }) }); // #3452: whisper, rollType and the emanation's feet; #4393: one target per troop segment
      continue;
    }
    if (step.action === "perPart") { // #3451: a separate dispatch branch: the nested steps run once per live part from that part's own token
      if (stateful && !liveMembers(routineTargets(combat, combatant, "allCreatures", deps), targetSet, { scene: combat.scene, trapToken: trapPointOf(combatant.token) }).length) { // #3581: no target creature left (all defeated or 1 mile away): #3452's deactivate and reset
        if (deps.pending) deps.pending.reset = true; // hazardTurn removes the combatant once its turn has ended
        else await resetHazard(combat, combatant.token, { leave: leaveHazard });
        await deps.post?.(`<p>The <strong>${esc(combatant.actor?.name)}</strong> has no target creature left: it deactivates and resets.</p>`);
        break;
      }
      n += await runPerPart(combat, combatant, step, parts, row.parts, deps, { targetsFor: (part, targets) => routineTargets(combat, part, targets, deps), runMove: runMoveStep, targetSet });
      continue;
    }
    if (step.action === "move") { // #3447: the hazard moves; the next step reads its new place (routineTargets re-reads combatant.token)
      n += await runMoveStep(combat, combatant, step, { ...deps, creatures: routineTargets(combat, combatant, "allCreatures", deps) });
      continue;
    }
    if (step.action === "castSpell") { // #3449: the hazard casts its rolled face's spell through a proxy caster; null (a GM-cast face, no creature, a refused cast) keeps the whole routine a GM card
      const cast = await runCastStep(combat, combatant, step, { ...deps, creatures: routineTargets(combat, combatant, "allCreatures", { ...deps, segments: true }), // #4431: one entry per troop segment, each caught segment saves by itself
       report: (reason) => { if (deps.pending) deps.pending.castReason = reason; } }); // #3705: the cause reaches the GM card
      if (cast === null) return null;
      n += cast;
      continue;
    }
    if (ROOM_STEP_ACTIONS.includes(step.action)) { // #3448: the room's depth and sinking, kept in flags on the hazard across rounds
      n += await runRoomStep(combat, combatant, step, { ...deps, row, targets: step.targets ? routineTargets(combat, combatant, step.targets, deps) : [], combatTargets: () => routineTargets(combat, combatant, "allCreatures", { ...deps, segments: true }) }); // #4431: the burst saves once per segment within its radius // #3448: combatTargets = every living non-hazard combatant (the lava channel burst's radius is the text's area, not the room)
      continue;
    }
    for (const target of routineTargets(combat, combatant, step.targets, deps)) {
      try {
        await deps.trigger(combatant.actor, { actor: target.actor, token: target.token?.object ?? target.token }, { hazardToken: combatant.token, scene: combat.scene, combat });
        n += 1;
      } catch (err) {
        console.warn(`${MODULE_ID} | #2664: ${combatant.name} routine step failed:`, err?.message ?? err);
      }
    }
  }
  return n;
}

/**
 * The hazard's turn. A reviewed routine runs and the turn ends; otherwise a GM card carries the routine text and the turn is left to
 * the GM to end, or ended at once when no GM is active (offline play). `deps = { trigger, whisper, gmActive, endTurn, saveCore?, table?, random? }`.
 * Never throws.
 */
export async function hazardTurn(combat, combatant, deps) {
  try {
    const actor = combatant.actor;
    const found = routineFor(actor, deps.table ?? TABLE);
    const row = found && !(found.steps.some((s) => s.action === "save") && typeof deps.saveCore?.rollSave !== "function") && !moveStepsUnwired(found, deps) && !roomStepsUnwired(found, actor, deps) && !partsUnwired(found, deps) && !castStepsUnwired(found, deps) ? found : null; // #3251: no save core wired, so a GM card; #3447: a move with nothing to move the token or roll the direction too; #3448: a room row with no channels set or no save core for its burst too
    const pending = { reset: false }; // #3452: a heal step that resets asks for the hazard to leave the combat once its turn has ended
    const ran = row ? await runRoutine(combat, combatant, row, { ...deps, pending }) : null;
    if (row && ran !== null) {
      await deps.post?.(`<p>The <strong>${esc(actor.name)}</strong> acts.</p>`);
      if (hazardReactionsFor(actor, deps.reactionTable ?? getHazardReactionTable()).some((e) => e.trigger.kind === "approachesWithin")) await stampActivity(actor, (deps.worldTime ?? (() => globalThis.game?.time?.worldTime))()); // #3683: a routine turn is the orchestra's activity
      await deps.endTurn();
      if (pending.reset) await resetHazard(combat, combatant.token, { leave: leaveHazard }); // #3452
      return { ran: true };
    }
    const castRefused = row && ran === null && row.steps.some((s) => s.action === "castSpell"); // #3449: the spell was not cast (a GM-cast face, no creature in range, a proxy that could not be proven)
    const noArea = row && ran === null && !castRefused; // #3251: the routine is reviewed but its room is not on this scene (#3452: or an ability text it pins has changed)
    const routine = actor?.system?.details?.routine;
    const partsWhy = noArea && row.parts ? partCountReason(combat.scene, combatant.token, row, listOf(combat.combatants)) : null; // #3688
    const why = partsWhy ?? (noArea ? "the area it acts on cannot be read (no module room where the hazard stands, or no readable footprint on its token) an ability text it was reviewed against has changed, or the hazard\'s parts (its tokens of one actor in the room, the row\'s exact count) cannot all be found" : castRefused ? (pending.castReason ? `the module did not cast its spell: ${esc(pending.castReason)}` : "the module did not cast its spell (a spell it cannot resolve for a hazard, no creature in range, or the caster could not be proven)") : "the module does not model this routine");
    const flood = floodCardHtml(actor); // #3606: a Perilous Flash Flood's kind line or hint and, for Repulsive Refuse, the filth fever button ("" for any other hazard)
    let flagProblems = [];
    try { flagProblems = found ? roomStepsProblems(found, actor, deps) : []; } catch { /* the row stays a GM card, only its hint is lost */ }
    const flagHints = cardHintsHtml(found, flagProblems, actor, { tokenId: combatant.token?.id, hazardName: actor?.name }); // #3678: names the GM-set flag a room routine is missing (and disabledParts), with the line to paste
    const hasChannelsHint = flagProblems.includes("channels") && flagHints !== ""; // #3757: the Set button sits beside the hint
    const floodFlags = flood ? floodCardFlags(actor, { sceneId: combat.scene?.id, hazardTokenId: combatant.token?.id, combatId: combat.id }) : null;
    const cardFlags = hasChannelsHint ? { [MODULE_ID]: { ...(floodFlags?.[MODULE_ID] ?? {}), ...channelsCardFlags({ sceneId: combat.scene?.id, hazardTokenId: combatant.token?.id })[MODULE_ID] } } : floodFlags;
    await deps.whisper?.(`<p>The <strong>${esc(actor.name)}</strong> acts.</p>${routine ? `<p><em>Routine:</em> ${routine}</p>` : ""}<p>${why[0].toUpperCase()}${why.slice(1)}: run it and end the hazard's turn.</p>${flagHints}${hasChannelsHint ? channelsButtonHtml(actor) : ""}${flood}`, ...(cardFlags ? [cardFlags] : []));
    if (!deps.gmActive?.()) {
      await deps.endTurn();
      return { ran: false, reason: "noGm" };
    }
    return { ran: false, reason: noArea ? "noArea" : castRefused ? "castRefused" : "gmCard" };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2664: the hazard's turn failed:`, err?.message ?? err);
    try { await deps.endTurn(); } catch { /* the turn flow must never stall on a hazard */ }
    return { ran: false, reason: "error" };
  }
}
