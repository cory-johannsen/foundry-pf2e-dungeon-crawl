/**
 * #3450 capability G: a per-creature forced-actions record (the Dance of Death's dancing count). A leaf: it imports no combat core
 * (#2388); everything that needs the combat engine arrives in `deps`.
 *
 * The record is the module flag `forcedActions` on the creature's actor: `{ source: hazardTokenId, count, kind: "stride", fraction: 0.5 }`.
 * `count` is how many of its actions the creature must spend each round, `kind` what an action does (a Stride) and `fraction` how far
 * ("up to half its Speed"), both read from the Dance of Death's own text. Always read through `getFlag`, never from an update diff (a
 * v14 `unsetFlag` is a ForcedDeletion object there). A count of 0 is no record.
 */
import { clearFlag } from "./clear-flag.mjs";
import { troopConditionValue } from "./troop-segments.mjs"; // #3480: a troop's slowed / stunned on any segment counts for all of it
import { CONDITION_PACK_UUID, CONDITION_IDS } from "./condition-uuid.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const FORCED_ACTIONS_FLAG = "forcedActions";
/** The module flag on the Off-Guard effect a record grants: its value is the record's source, so clearing removes exactly that effect. */
export const FORCED_ACTIONS_EFFECT_FLAG = "forcedActionsEffect";
/** A creature has three actions on its turn (PF2e). */
const ACTIONS_PER_TURN = 3;
/** "Dancing is a move action that allows the creature to Stride up to half its Speed" (Dance of Death, Prelude). */
export const DANCING_FRACTION = 0.5;
/** The damage the routine deals when the count is more than the creature can use: @Damage[10d6] in the Dance of Death's routine text (tests/hazard-forced-actions.test.mjs checks it against the pack). */
export const OVERLOAD_FORMULA = "10d6";

const isCount = (n) => Number.isInteger(n) && n > 0;

/** The creature's record `{ source, count, kind, fraction, spent?, immuneNoted? }`, or null when there is none or it is not a positive integer count (fail closed). */
export function readForcedActions(actor) {
  const raw = actor?.getFlag?.(MODULE_ID, FORCED_ACTIONS_FLAG);
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !isCount(raw.count)) return null;
  return { source: raw.source ?? null, count: raw.count, kind: raw.kind ?? "stride", fraction: Number.isFinite(raw.fraction) ? raw.fraction : DANCING_FRACTION, ...(raw.spent ? { spent: raw.spent } : {}), ...(raw.immuneNoted === true ? { immuneNoted: true } : {}) };
}

/** Writes the creature's count (floor 0; a count of 0 clears the record). The turn's spend stamp and the once-per-dance note (#3763), when there are ones, are kept. */
export async function setForcedActions(actor, { source, count }) {
  const n = Math.max(0, Math.floor(Number(count)));
  if (!(n > 0)) return clearForcedActions(actor);
  const previous = readForcedActions(actor);
  await actor.setFlag(MODULE_ID, FORCED_ACTIONS_FLAG, { source: source ?? previous?.source ?? null, count: n, kind: "stride", fraction: DANCING_FRACTION, ...(previous?.spent ? { spent: previous.spent } : {}), ...(previous?.immuneNoted ? { immuneNoted: true } : {}) });
}

/**
 * #3763: remembers that the GM was told this dancer gained the dance's immunity (one note per dancer per dance): the same record plus `immuneNoted: true`.
 * Every writer of the record carries the field (setForcedActions, stampSpent), clearForcedActions removes it with the record. No record, no write.
 */
export async function markImmuneNoted(actor) {
  const rec = readForcedActions(actor);
  if (!rec) return;
  await actor.setFlag(MODULE_ID, FORCED_ACTIONS_FLAG, { source: rec.source, count: rec.count, kind: rec.kind, fraction: rec.fraction, ...(rec.spent ? { spent: rec.spent } : {}), immuneNoted: true });
}

const escName = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const escMarkup = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function say(key, fallback, data) {
  try {
    const loc = globalThis.game?.i18n?.format?.(key, data);
    if (typeof loc === "string" && loc !== key && !loc.startsWith(`${key}|`)) return loc;
  } catch { /* the English words */ }
  return Object.entries(data).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), fallback);
}

/**
 * #3763: the GM's one note for a dancer that now has the dance's immunity (a ruling where the rules are silent: a gained immunity does not end the dance under
 * way, Player Core's temporary-immunity text read by analogy). `target` is the combatant-like `{ actor, token, name }`, `type` what it is immune to,
 * `whisper(html)` the GM whisper. A creature with no record, or already noted, gets nothing. The memory is written FIRST; a failing write is logged and the
 * note still goes (a repeated line is visible, a missing one is not). The call it prints is the empty form through `setFlag` (never `unsetFlag`, which does
 * not clear on an unlinked token's actor, #3517). Resolves to whether the note was posted. Never throws.
 */
export async function noteDancingImmune(target, type, whisper) {
  try {
    const actor = target?.actor;
    const rec = readForcedActions(actor);
    if (!rec || rec.immuneNoted || typeof whisper !== "function") return false;
    try {
      await markImmuneNoted(actor);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3763: remembering ${target?.name ?? "a creature"}'s immunity note failed:`, err?.message ?? err);
    }
    const name = target?.name ?? actor?.name ?? "A creature";
    const tokenId = target?.token?.id;
    const owner = tokenId ? `canvas.scene.tokens.get(${JSON.stringify(String(tokenId))}).actor` : `game.actors.get(${JSON.stringify(String(actor?.id))})`;
    const call = `${owner}.setFlag("${MODULE_ID}", "${FORCED_ACTIONS_FLAG}", null)`;
    const note = say("PF2EDC.Hazard.DanceImmune.Note", "{name} is now immune to {type}; the rules don't say whether a gained immunity ends a dance already under way, so it keeps dancing. Release it by hand if you rule otherwise.", { name: escName(name), type: escName(type) });
    const how = say("PF2EDC.Hazard.DanceImmune.Call", "To end its dance, run this and delete its Effect: Compelled to Dance:", {});
    await whisper(`<p>${note}</p><p>${escName(how)} <code>${escMarkup(call)}</code></p>`);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3763: the dancing-immunity note failed:`, err?.message ?? err);
    return false;
  }
}

/** Changes the creature's count by `delta` (floor 0) and resolves to the new count. A creature with no record starts from 0. */
export async function adjustForcedActions(actor, delta, source) {
  const current = readForcedActions(actor);
  const next = Math.max(0, (current?.count ?? 0) + Math.trunc(Number(delta) || 0));
  if (next === (current?.count ?? 0)) return next;
  await setForcedActions(actor, { source: current?.source ?? source, count: next });
  return next;
}

/** Removes the record and the Off-Guard effect it granted (the effect whose module flag is the record's source). */
export async function clearForcedActions(actor) {
  const had = actor?.getFlag?.(MODULE_ID, FORCED_ACTIONS_FLAG);
  await clearFlag(actor, MODULE_ID, FORCED_ACTIONS_FLAG);
  for (const e of Array.from(actor?.itemTypes?.effect ?? [])) {
    const marker = e?.flags?.[MODULE_ID]?.[FORCED_ACTIONS_EFFECT_FLAG];
    if (marker === undefined || marker === null) continue;
    if (had?.source && marker !== had.source) continue;
    await e.delete?.();
  }
}

/** The distinct actors of a combat's combatants and a scene's tokens (a creature the Prelude reached before it joined the combat is on the scene only). */
function actorsOf(combat, scene) {
  const out = new Set();
  const list = (c) => Array.from(c?.contents ?? c ?? []);
  for (const c of list(combat?.combatants)) if (c?.actor) out.add(c.actor);
  for (const t of list(scene?.tokens)) if (t?.actor) out.add(t.actor);
  return [...out];
}

/**
 * Clears the record of every creature of the combat (and the scene's tokens) whose record came from `source` (a hazard token id; null clears
 * every record: combat end). A creature failing to clear is logged and never stops the next. Never throws.
 */
export async function clearAllForcedActions(combat, source = null, { scene = combat?.scene } = {}) {
  for (const actor of actorsOf(combat, scene)) {
    try {
      const rec = readForcedActions(actor);
      if (!rec || (source !== null && rec.source !== source)) continue;
      await clearForcedActions(actor);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3450: clearing ${actor?.name ?? "a creature"}'s dancing record failed:`, err?.message ?? err);
    }
  }
}

/**
 * The actions the creature can use on its turn: 3 less what slowed and stunned take (never below 0). Stunned overrides slowed and the actions
 * lost to stunned count toward slowed (Stunned: "stunned 1 and slowed 2 ... would lose 1 action from stunned, and then lose only 1 additional action"),
 * so with both the loss is the larger of the two, not their sum. A troop reads every segment's conditions (the larger value).
 */
export function actionsAvailable(actor) {
  const stunned = Math.min(ACTIONS_PER_TURN, troopConditionValue(actor, "stunned"));
  const slowed = troopConditionValue(actor, "slowed");
  return Math.max(0, ACTIONS_PER_TURN - Math.max(stunned, slowed));
}

/** The routine's damage when `count` is more than the `available` actions: `{ formula, multiplier }` (doubled on a critical failure of that save), or null. */
export function overloadDamage(count, available, degree, formula = OVERLOAD_FORMULA) {
  if (!(count > available)) return null;
  return { formula, multiplier: degree === "criticalFailure" ? 2 : 1 };
}

/** How far a dancing Stride goes: `fraction` of the Speed in feet. */
export function strideFeet(speedFeet, fraction = DANCING_FRACTION) {
  return Math.max(0, Number(speedFeet) || 0) * fraction;
}

/** The pack UUID of the Off-Guard condition the dancing effect grants. */
export const OFF_GUARD_UUID = `${CONDITION_PACK_UUID}.${CONDITION_IDS["off-guard"]}`;

/**
 * The Prelude's "The creature is Off-Guard" (and "cannot use reactions", which the caller records with markReactionUsed): an unlimited effect
 * that grants the Off-Guard condition, flagged with the record's `source` so `clearForcedActions` removes exactly it. Idempotent per source.
 * Resolves to true when it created the effect. A failing write is logged and resolves false (the count still stands).
 */
export async function applyDancingEffect(actor, source) {
  try {
    const have = Array.from(actor?.itemTypes?.effect ?? []).some((e) => e?.flags?.[MODULE_ID]?.[FORCED_ACTIONS_EFFECT_FLAG] === source);
    if (have) return false;
    await actor.createEmbeddedDocuments("Item", [{
      name: "Effect: Compelled to Dance",
      type: "effect",
      img: "icons/svg/downgrade.svg",
      system: {
        slug: "effect-compelled-to-dance",
        description: { value: "<p>Off-Guard while the orchestra compels this creature to dance; it also cannot use reactions.</p>" },
        duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
        rules: [{ key: "GrantItem", uuid: OFF_GUARD_UUID }],
      },
      flags: { [MODULE_ID]: { [FORCED_ACTIONS_EFFECT_FLAG]: source } },
    }]);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3450: applying Off-Guard to ${actor?.name ?? "a creature"} failed:`, err?.message ?? err);
    return false;
  }
}

let core = null;
/**
 * Hands over what the combat core owns (module.mjs, once at load; this leaf cannot import it): `{ stepToward, nearestOpponent, markReactionUsed }`.
 * null clears it.
 */
export function setForcedActionsCore(next) {
  core = next ?? null;
}

/** "Cannot use reactions": records the combatant's reaction as used for the combat's current round. Resolves to true when it did. Never throws. */
export async function lockReactions(combat, combatant, deps = {}) {
  try {
    const mark = deps.markReactionUsed ?? core?.markReactionUsed;
    if (typeof mark !== "function" || !combat || !combatant?.id) return false;
    await mark(combat, combatant.id, combat.round);
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3450: locking ${combatant?.name ?? "a creature"}'s reaction failed:`, err?.message ?? err);
    return false;
  }
}

// ---- spending the actions at the start of a creature's turn --------------------------------------------------------------------------------------------

/** AI tuning or reading, dispatcher to accept: the text lets the dancing creature choose where it Strides; an AI creature Strides toward the nearest opponent (the heuristic's own approach). */
export const DANCE_STRIDE_TOWARD = "nearestOpponent";

const turnStampOf = (combat) => `${combat?.id}:${combat?.round}:${combat?.turn}`;
const MODULE_FLAG_SPENT = "spent";

/** A creature's land Speed in feet (`system.movement.speeds.land`, where stepToward reads it too); 0 when it has none (a form that only flies is not Strided: fail closed). */
const landSpeedOf = (actor) => Number(actor?.system?.movement?.speeds?.land?.value) || 0;

/** Stamps the record: this turn's dancing was handled (`spent` Strides, `used` actions gone from the turn). Written BEFORE the Strides, so a re-fired hook cannot spend twice. */
async function stampSpent(actor, combat, spent, used) {
  const rec = readForcedActions(actor);
  if (!rec) return;
  await actor.setFlag(MODULE_ID, FORCED_ACTIONS_FLAG, { source: rec.source, count: rec.count, kind: rec.kind, fraction: rec.fraction, [MODULE_FLAG_SPENT]: { stamp: turnStampOf(combat), spent, used }, ...(rec.immuneNoted ? { immuneNoted: true } : {}) });
}

const MAX_RECORDED_STRIDES = 3;

/**
 * #4192: adds `strides` ([{ result, from, to }], at most 3) to the record's `spent` of this turn, in a SECOND write (the stamp must stay written BEFORE the Strides, #3450).
 * Writes nothing when there is no record or no spent entry, or no strides. Never throws: a failure is logged and the spend result is unchanged.
 */
export async function recordStrides(actor, strides) {
  try {
    const rec = readForcedActions(actor);
    if (!rec?.spent || !Array.isArray(strides) || !strides.length) return;
    await actor.setFlag(MODULE_ID, FORCED_ACTIONS_FLAG, { source: rec.source, count: rec.count, kind: rec.kind, fraction: rec.fraction, spent: { ...rec.spent, strides: strides.slice(0, MAX_RECORDED_STRIDES) }, ...(rec.immuneNoted ? { immuneNoted: true } : {}) });
  } catch (err) {
    console.warn(`${MODULE_ID} | #4192: recording the dancing Strides failed:`, err?.message ?? err);
  }
}

/**
 * The actions of the current turn already used up by dancing (0 when the creature has no record or this turn has not been handled). The heuristic
 * turn reads it for the actions it plans with; never throws.
 */
export function dancingActionsUsed(combat, combatant) {
  try {
    const rec = readForcedActions(combatant?.actor);
    return rec?.spent?.stamp === turnStampOf(combat) ? Math.max(0, Number(rec.spent.used) || 0) : 0;
  } catch {
    return 0;
  }
}

// ---- #3701: the GM's report of what each dancing Stride did ------------------------------------------------------------------------------------------

const REPORT_KEY = "PF2EDC.Dungeon.Trap.Reaction";

/** Groups consecutive identical results: `[{ first, last, result }]`, numbered from 1 (the Stride's place in the turn). */
export function foldResults(results) {
  const out = [];
  (results ?? []).forEach((result, i) => {
    const last = out[out.length - 1];
    if (last && last.result === result) last.last = i + 1;
    else out.push({ first: i + 1, last: i + 1, result });
  });
  return out;
}

const localizeWith = (localize, key, data) => (localize ?? ((k, dt) => globalThis.game?.i18n?.format?.(k, dt) ?? k))(key, data);

/** The folded result phrases ("Stride 1: moved", "Strides 2 and 3: blocked on the way to Orc Brute"), localized through `localize(key, data)`. */
export function dancingReportParts(results, foeName, localize) {
  const t = (key, data) => localizeWith(localize, `${REPORT_KEY}.${key}`, data);
  return foldResults(results).map(({ first, last, result }) => {
    const words = t(`DancingResult.${result}`, { foe: foeName ?? "" });
    if (first === last) return t("DancingResult.Stride", { n: first, words });
    const range = t(last === first + 1 ? "DancingResult.RangeAnd" : "DancingResult.RangeTo", { first, last });
    return t("DancingResult.Strides", { range, words });
  });
}

/** One GM whisper for an AI creature's dancing turn; never throws and never touches the spending. */
async function reportDancing(d, name, count, results, foeName) {
  if (!results.length || !d.whisper) return;
  try {
    const parts = dancingReportParts(results, foeName, d.localize);
    await d.whisper(`${REPORT_KEY}.DancingReport`, { name, count, results: parts.join("; ") });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3701: the dancing report failed:`, err?.message ?? err);
  }
}

/**
 * The start of a dancing creature's turn. An AI creature spends `min(count, actions it can use)` of its actions first, each a Stride of up to half
 * its Speed (DANCE_STRIDE_TOWARD), and the rest of its turn plans with the actions left; a player character gets only a card to the GM (the module
 * cannot spend a player's actions). Either way its reaction stays spent (it cannot use reactions). Idempotent per turn. Never throws.
 * `deps = { isPlayerTurn(combatant), stepToward, nearestOpponent, getTurnState, setTurnState, lockReactions?, whisper }` (module.mjs hands the core
 * over once through setForcedActionsCore). Resolves to `{ spent, damaged }`: `damaged` is always false here, the overload damage is the routine's.
 */
export async function spendDancingActions(combat, combatant, deps = {}) {
  const none = { spent: 0, damaged: false };
  try {
    const d = { ...(core ?? {}), ...deps };
    const actor = combatant?.actor;
    const rec = readForcedActions(actor);
    if (!rec || !combat || combatant.isDefeated) return none;
    if (rec.spent?.stamp === turnStampOf(combat)) return none;
    const available = actionsAvailable(actor);
    const isPlayer = (d.isPlayerTurn ?? (() => true))(combatant); // fail closed: with no way to tell, only the card
    await (d.lockReactions ?? lockReactions)(combat, combatant, d);
    if (isPlayer) {
      await stampSpent(actor, combat, 0, 0);
      await d.whisper?.("PF2EDC.Dungeon.Trap.Reaction.DancingCard", { name: combatant.name ?? actor.name, count: rec.count });
      return none;
    }
    const spent = Math.min(rec.count, available);
    const used = Math.min(ACTIONS_PER_TURN, ACTIONS_PER_TURN - available + spent);
    await stampSpent(actor, combat, spent, used);
    const maxFeet = strideFeet(landSpeedOf(actor), rec.fraction);
    const results = []; // #3701: one per spent action, in order
    const strides = []; // #4192: { result, from, to } per spent action, for the verifier's held-turn read
    const posOf = () => {
      try {
        const t = combatant.token;
        return Number.isFinite(t?.x) && Number.isFinite(t?.y) ? { x: t.x, y: t.y } : null;
      } catch {
        return null;
      }
    };
    let foeName = "";
    for (let i = 0; i < spent; i += 1) {
      const from = posOf();
      const nearest = maxFeet > 0 ? d.nearestOpponent?.(combat, combatant) : null; // a Stride of 0 feet is not asked for: stepToward reads 0 as "no cap"
      if (!nearest) { results.push(maxFeet > 0 ? "no-opponent" : "no-land-speed"); strides.push({ result: results[results.length - 1], from, to: from }); continue; } // nothing to Stride toward: the action is still spent dancing
      foeName = nearest.combatant?.name ?? foeName;
      try {
        results.push(String(await d.stepToward(combat, combatant, nearest.combatant, nearest.distanceSquares, { maxFeet })));
      } catch (err) {
        results.push("failed");
        console.warn(`${MODULE_ID} | #3450: ${combatant.name}'s dancing Stride failed:`, err?.message ?? err);
      }
      strides.push({ result: results[results.length - 1], from, to: posOf() });
    }
    await recordStrides(actor, strides);
    await reportDancing(d, combatant.name ?? actor.name, spent, results, foeName);
    const state = d.getTurnState?.(combat, combatant.id);
    if (state && d.setTurnState) await d.setTurnState(combat, combatant.id, { ...state, actionsRemaining: Math.max(0, ACTIONS_PER_TURN - used) });
    return { spent, damaged: false };
  } catch (err) {
    console.warn(`${MODULE_ID} | #3450: spending the dancing actions failed:`, err?.message ?? err);
    return none;
  }
}

/**
 * module.mjs's updateCombat turn-start chain: the current combatant's dancing, before its turn is played. Active GM client and a module combat
 * only (`deps.isActiveGm()`, `deps.isModuleCombat(combat)`); a hazard combatant never dances. Never throws.
 */
export async function startTurnDancing(combat, deps = {}) {
  try {
    const d = { ...(core ?? {}), ...deps };
    if (!d.isActiveGm?.() || !d.isModuleCombat?.(combat)) return none0();
    const combatant = combat?.combatant;
    if (!combatant?.actor || combatant.getFlag?.(MODULE_ID, "hazardCombatant") === true) return none0();
    return await spendDancingActions(combat, combatant, d);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3450: the turn-start dancing failed:`, err?.message ?? err);
    return none0();
  }
}
const none0 = () => ({ spent: 0, damaged: false });
