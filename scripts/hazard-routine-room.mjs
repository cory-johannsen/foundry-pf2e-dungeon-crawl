import { validateSaveStep, runSaveStep, rollHazardDamage } from "./hazard-routine-save.mjs";
import { hazardAreaFor } from "./hazard-area.mjs";
import {
  ROOM_KINDS, readHazardFlag, readRoomState, writeRoomState, initialRoomState, raiseRoom, hardenLava, isFull, actionsFor, inLava, nextSinkStep, readSinkSteps, writeSinkSteps,
} from "./hazard-room-state.mjs";
import { createRemainingAir } from "./save-outcome-effects.mjs";
import { breathesAir } from "./submerged-regions.mjs";
import { troopHasCondition, segmentViews } from "./troop-segments.mjs"; // #3480: a troop reads its condition across every segment; #4466: one view per segment token

const LAVA = "lava"; // a named kind, so the whole-scripts lava guard (#3472) keeps reading only the terrain-modes line as a lava filter

// #3448 capability E: the room-state step kinds of a hazard routine, the sibling of hazard-routine-save.mjs and hazard-routine-move.mjs: hazard-turn.mjs
// only dispatches. Never imports dungeon-combat.mjs (#2388): the save core, the damage applier and the Remaining Air seam arrive in `deps`
// (hazard-turn-runtime.mjs wires the save core; the air seam defaults to save-outcome-effects.mjs createRemainingAir, as #1095 / #1201 use it).
//   { action: "raise", feet, targets: "hazardArea", channelBurst?: { radiusFeet, ...save step } }  one action: pours or spews, then the depth rises
//   { action: "startOfTurn" }                                                                     lava: last round's lava hardens (the hazard's turn start)
//   { action: "sink", targets: "hazardFootprint" }                                                quicksand: each creature on the patch sinks one step
// and the row fields `room: { kind, startFeet, maxFeet }`, `actions: n` (= the raise steps; each GM-set disabled part costs one) and `needsChannels`
// (the row runs only when the GM has set four channel points on the hazard).
const MODULE_ID = "pf2e-dungeon-crawl";
export const ROOM_STEP_ACTIONS = Object.freeze(["raise", "startOfTurn", "sink"]);
const FEET_PER_SQUARE = 5;
const MIN_CHANNELS = 4;
const SINK_WORDS = Object.freeze({ 1: "up to its waist", 2: "up to its neck", 3: "under (it must hold its breath)" });

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unknownKeys = (step, allowed) => Object.keys(step).filter((k) => !allowed.includes(k)).map((k) => `${k} is not a field of a ${step.action} step`);

/** The problems with a room step (empty when valid). */
export function validateRoomStep(step) {
  if (!isObj(step)) return ["step must be an object"];
  const p = [];
  if (step.action === "raise") {
    p.push(...unknownKeys(step, ["action", "feet", "targets", "channelBurst"]));
    if (!(Number.isInteger(step.feet) && step.feet > 0)) p.push("feet must be a positive integer");
    if (!["hazardArea", "hazardFootprint"].includes(step.targets)) p.push("targets must be hazardArea (the creatures in the room) or hazardFootprint (the creatures on the hazard's own footprint)");
    if (step.channelBurst !== undefined) {
      const b = step.channelBurst;
      if (!isObj(b)) p.push("channelBurst must be an object");
      else {
        if (!(Number.isInteger(b.radiusFeet) && b.radiusFeet > 0 && b.radiusFeet % FEET_PER_SQUARE === 0)) p.push(`channelBurst.radiusFeet must be a positive multiple of ${FEET_PER_SQUARE}`);
        if (b.targets !== undefined) p.push("channelBurst takes no targets (the creatures within its radius of the channel are its targets)");
        else { const { radiusFeet, ...rest } = b; p.push(...validateSaveStep({ ...rest, targets: "path" }).map((m) => `channelBurst: ${m}`)); }
      }
    }
  } else if (step.action === "startOfTurn") {
    p.push(...unknownKeys(step, ["action"]));
  } else if (step.action === "sink") {
    p.push(...unknownKeys(step, ["action", "targets"]));
    if (step.targets !== "hazardFootprint") p.push("targets must be hazardFootprint (the creatures on the hazard's own patch)");
  } else p.push(`action must be ${ROOM_STEP_ACTIONS.join(" | ")}`);
  return p;
}

/** The row-level problems of a room row: its `room` block, `actions` matching the raise steps, `needsChannels`, lava-only steps. Empty for a row with no room step. */
export function roomRowProblems(row) {
  const steps = Array.isArray(row?.steps) ? row.steps : [];
  const raises = steps.filter((s) => s?.action === "raise");
  const hasRoomSteps = raises.length > 0 || steps.some((s) => s?.action === "startOfTurn");
  const p = [];
  if (!hasRoomSteps) {
    for (const k of ["room", "actions", "needsChannels"]) if (row?.[k] !== undefined) p.push(`${k} belongs to a row with raise steps`);
    return p;
  }
  const r = row.room;
  if (!isObj(r)) p.push("room must be { kind, startFeet, maxFeet }");
  else {
    if (!ROOM_KINDS.includes(r.kind)) p.push(`room.kind must be ${ROOM_KINDS.join(" | ")}`);
    if (!(Number.isInteger(r.startFeet) && r.startFeet >= 0)) p.push("room.startFeet must be a non-negative integer");
    if (!(Number.isInteger(r.maxFeet) && r.maxFeet > (Number.isInteger(r.startFeet) ? r.startFeet : 0))) p.push("room.maxFeet must be an integer above room.startFeet");
  }
  if (!(Number.isInteger(row.actions) && row.actions > 0 && row.actions === raises.length)) p.push(`actions must equal the number of raise steps (${raises.length})`);
  if (row.needsChannels !== undefined && typeof row.needsChannels !== "boolean") p.push("needsChannels must be true or false");
  const want = r?.kind === "water" ? "hazardFootprint" : r?.kind === "lava" ? "hazardArea" : null; // pack: "creatures in the pit" (a 10-foot-square pit) / "in the room"
  if (want && raises.some((s) => s.targets !== want)) p.push(`a ${r.kind} room's raise steps must target ${want}`);
  if (steps.some((s) => s?.action === "startOfTurn") && r?.kind !== LAVA) p.push("startOfTurn belongs to a lava room");
  if (raises.some((s) => s.channelBurst !== undefined) && !(row.needsChannels === true && r?.kind === "lava")) p.push("a channelBurst needs needsChannels and a lava room");
  return p;
}

export const validChannel = (c) => isObj(c) && Number.isFinite(c.x) && Number.isFinite(c.y);
export const channelsOf = (actor) => { const raw = readHazardFlag(actor, "channels"); return Array.isArray(raw) ? raw : []; };

/** What `row` still needs from the hazard or the deps, so it stays a GM card (#3678): "channels" (four valid points set by the GM, `needsChannels`) and "saveCore" (a save core for a channel burst). [] when nothing is missing. */
export function roomStepsProblems(row, actor, deps = {}) {
  const problems = [];
  if (row.needsChannels === true) {
    const ch = channelsOf(actor);
    if (ch.length < MIN_CHANNELS || !ch.every(validChannel)) problems.push("channels");
  }
  if (row.steps.some((s) => s.action === "raise" && s.channelBurst !== undefined) && typeof deps.saveCore?.rollSave !== "function") problems.push("saveCore");
  return problems;
}

/** Whether `row` needs something the hazard or the deps lack, so it stays a GM card: four channel points set by the GM (`needsChannels`), a save core for a channel burst. */
export const roomStepsUnwired = (row, actor, deps = {}) => roomStepsProblems(row, actor, deps).length > 0;

/** Whether `token` is within `feet` of the point `at` (pixels), counted in squares the PF2e way (5 / 10 / 5 on diagonals) from the token's nearest square. */
function withinFeet(token, at, feet, grid) {
  const cell = (v) => Math.floor(v / grid);
  const gap = (t0, size, p) => Math.max(0, t0 - p, p - (t0 + Math.max(Math.ceil(size), 1) - 1)); // #4552: a Tiny token fills its square (a span rounds up to whole squares)
  const gx = gap(cell(token.x), token.width ?? 1, cell(at.x));
  const gy = gap(cell(token.y), token.height ?? 1, cell(at.y));
  return (Math.max(gx, gy) + Math.floor(Math.min(gx, gy) / 2)) * FEET_PER_SQUARE <= feet;
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? "Hazard";

async function startAir(creatures, deps, why) {
  const lines = [];
  for (const c of creatures) {
    try {
      if (!(deps.breathes ?? breathesAir)(c.actor)) continue;
      const made = await (deps.createAir ?? ((actor) => createRemainingAir(actor)))(c.actor);
      if (made?.created) lines.push(`<p><strong>${esc(c.name)}</strong> ${why} and holds its breath (${made.rounds} rounds of air).</p>`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3448: Remaining Air for ${c.name} failed:`, err?.message ?? err);
      lines.push(`<p><strong>${esc(c.name)}</strong> ${why}: start its Remaining Air by hand.</p>`);
    }
  }
  if (lines.length) await deps.post?.(lines.join(""));
}

async function runBurst(combat, combatant, step, idx, deps) {
  const channels = channelsOf(combatant.actor).filter((c) => validChannel(c) && c.disabled !== true);
  if (!channels.length) return;
  const at = channels[idx % channels.length];
  const grid = combat?.scene?.grid?.size ?? 100;
  const { radiusFeet, ...save } = step.channelBurst;
  const targets = (deps.combatTargets?.() ?? []).filter((c) => [c.token?.x, c.token?.y].every(Number.isFinite) && withinFeet(c.token, at, radiusFeet, grid)); // pack: "each creature within 10 feet of the channel": the radius alone, in the module room or out of it
  await runSaveStep(combat, combatant, { action: "save", targets: "channel", ...save }, { ...(deps.saveCore ?? {}), post: deps.post, targets });
}

async function runRaise(combat, combatant, step, deps) {
  const actor = combatant.actor;
  const row = deps.row;
  const raises = row.steps.filter((s) => s.action === "raise");
  const idx = raises.indexOf(step);
  const allowed = Math.min(raises.length, actionsFor(row.actions, readHazardFlag(actor, "disabledParts")));
  if (idx < 0 || idx >= allowed) return 0;
  let state = readRoomState(actor) ?? initialRoomState(row);
  const name = esc(nameOf(combatant));
  let ran = 0;
  if (!isFull(state)) {
    if (step.channelBurst) await runBurst(combat, combatant, step, idx, deps);
    state = raiseRoom(state, step.feet).state;
    await writeRoomState(actor, state);
    await deps.post?.(`<p>The <strong>${name}</strong> ${state.kind === "water" ? "pours water" : "spews lava"}: the ${state.kind} is ${state.depthFeet} ft deep of ${state.maxFeet} ft.</p>`);
    ran = 1;
  } else if (idx === 0) {
    await deps.post?.(`<p>The <strong>${name}</strong> is full (${state.maxFeet} ft of ${state.kind}) and stops using actions.</p>`);
  }
  if (idx === allowed - 1 && state.kind === "water" && isFull(state)) await startAir(deps.targets ?? [], deps, "is drowning"); // "creatures in the pit begin drowning"
  return ran;
}

async function runHarden(combatant, deps) {
  const actor = combatant.actor;
  const state = readRoomState(actor);
  if (!state) return 1; // no lava yet: nothing from last round to harden
  const next = hardenLava(state);
  if (next.hardenedFeet !== state.hardenedFeet) {
    await writeRoomState(actor, next);
    await deps.post?.(`<p>Last round's lava of the <strong>${esc(nameOf(combatant))}</strong> hardens: the floor is now ${next.hardenedFeet} ft up.</p>`);
  }
  return 1;
}

async function runSink(combatant, deps) {
  const actor = combatant.actor;
  const creatures = deps.targets ?? [];
  const before = readSinkSteps(actor);
  const after = new Map();
  const lines = [];
  const under = [];
  for (const c of creatures) {
    const id = c.token?.id ?? c.id;
    const step = nextSinkStep(before.get(id));
    after.set(id, step);
    lines.push(`<strong>${esc(c.name)}</strong> is pulled ${SINK_WORDS[step]}.`);
    if (step === 3) under.push(c);
  }
  await writeSinkSteps(actor, after); // a creature no longer on the patch drops out here
  if (lines.length) await deps.post?.(`<p>The <strong>${esc(nameOf(combatant))}</strong> pulls down each creature in it:</p><p>${lines.join("</p><p>")}</p>`);
  await startAir(under, deps, "is pulled under");
  if (creatures.length) await deps.whisper?.(`<p>Quicksand, left to you: a creature may Swim (Athletics DC 20) to rise a step (or move 5 feet if only waist-deep); a critical failure pulls it down one more step; one that Swims out is Prone beside the patch; others can Aid. Edit the hazard flag sinkSteps to change a creature's step.</p>`);
  return 1;
}

/** Runs one room step (`deps = { row, targets, post, whisper, saveCore, createAir?, breathes? }`): 1 for a step that ran, 0 for one that did nothing; never throws. */
export async function runRoomStep(combat, combatant, step, deps = {}) {
  try {
    if (step.action === "raise") return await runRaise(combat, combatant, step, deps);
    if (step.action === "startOfTurn") return await runHarden(combatant, deps);
    if (step.action === "sink") return await runSink(combatant, deps);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3448: ${nameOf(combatant)}'s ${step?.action} step failed:`, err?.message ?? err);
  }
  return 0;
}

/**
 * Lava Flume Tube: a creature that starts its turn in lava takes 8d6 fire (automatic, full: outcome "failure") and is Immobilized until it Escapes
 * (DC 27, its own action). Reads the hazard's room state, so a hazard that never ran its routine does nothing. `deps = { applyBasicSaveDamage,
 * rollDamage?, post? }`; 1 when the creature was in lava and the damage went through, else 0; never throws.
 */
export async function applyLavaTurnStart(combat, creature, hazard, deps = {}) {
  // #4466: a troop is on the grid as several segment tokens: each one standing in lava takes the damage and the condition on its own actor (a creature with one token is itself)
  let hit = 0;
  for (const view of segmentViews(creature)) hit += await applyLavaTurnStartTo(combat, view, hazard, deps);
  return hit;
}

async function applyLavaTurnStartTo(combat, creature, hazard, deps) {
  try {
    if (!creature?.token || creature.isDefeated || creature.actor?.type === "hazard") return 0;
    const state = readRoomState(hazard?.actor);
    if (state?.kind !== LAVA) return 0;
    if (!hazardAreaFor(combat?.scene, hazard.token, { combatants: [creature] })?.length) return 0;
    const elevation = Number.isFinite(creature.token.elevation) ? creature.token.elevation : 0;
    if (!inLava(state, elevation)) return 0;
    const name = esc(creature.name);
    let hit = 0;
    try {
      const roll = await (deps.rollDamage ?? rollHazardDamage)("8d6", "fire", { combatant: hazard, flavor: `${nameOf(hazard)} (8d6 fire, starts its turn in lava)` });
      await deps.applyBasicSaveDamage(roll, "failure", creature, hazard, { reactions: false }); // not-area: Lava Flume Tube's @Damage[8d6[fire]] carries no options:area-damage in the pack; it hits the one creature that starts its turn in lava // dmg-reaction: hazard a hazard routine's damage
      hit = 1;
    } catch (err) {
      console.warn(`${MODULE_ID} | #3448: lava damage to ${creature.name} failed:`, err?.message ?? err);
      await deps.post?.(`<p><strong>${name}</strong> starts its turn in lava: apply 8d6 fire by hand.</p>`);
    }
    try {
      if (!(deps.hasCondition ?? troopHasCondition)(creature.actor, "immobilized")) await creature.actor.increaseCondition("immobilized");
    } catch (err) {
      console.warn(`${MODULE_ID} | #3448: Immobilized on ${creature.name} failed:`, err?.message ?? err);
      await deps.post?.(`<p><strong>${name}</strong> is Immobilized by the lava: apply it by hand.</p>`);
    }
    if (hit) await deps.post?.(`<p><strong>${name}</strong> starts its turn in lava: 8d6 fire, and it is Immobilized until it Escapes the hardening lava (DC 27).</p>`);
    return hit;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3448: the lava turn start failed:`, err?.message ?? err);
    return 0;
  }
}
