// scripts/creature-events.mjs
// #1688: a per-creature event log for "history" abilities (Rime Shield after a
// Fly, Soulfire Inhalation after Soulfire Breath, Rampant Growth after the
// swallowed creature took damage, ...). One entry per executed action, written
// from the single funnel in dungeon-combat.mjs (applyAgentDecision), kept for
// the creature's current and previous turn, stored as a combat flag shaped like
// ability-memory.mjs (`{ [combatantId]: CreatureLog }`) so it goes away with the
// combat; `clearCreatureEvents` is for a combat that is reused.
//
//   CreatureLog = { current: Event[], previous: Event[], heldHpAtTurnEnd: { [creatureId]: hp } }
//   Event = { round, index, worldTime, kind: "strike" | "move" | "ability" | "cast" | "other", name,
//             outcome?, targetIds, damagedIds, knockedProneIds? (#2833), limb?, targetOffGuard?, killed? (#1702), targetSize? (#1702), move?: { mode, feet } }
//
// Everything above the flag helpers is pure.

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "creatureEvents";
const HIT = new Set(["success", "criticalSuccess"]);
const MINUTE_SECONDS = 60;

export const emptyLog = () => ({ current: [], previous: [], heldHpAtTurnEnd: {} });

const slug = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Matches npc-strike-shapes.mjs's limb comparison, so both predicates agree.
export const normLimb = (value) => String(value ?? "").toLowerCase().replace(/[-_]+/g, " ").replace(/s\b/g, "").trim();

const STRIKE_TYPES = new Set(["strike", "multiStrike", "npcStrike"]);
const ABILITY_TYPES = new Set(["npcAbility", "breathWeapon", "npcSelf", "feat", "areaMove", "npcSummon", "solidifyMist", "escapeMist"]);

function kindOf(candidate) {
  const type = candidate?.type;
  if (STRIKE_TYPES.has(type) || (type === "npcMove" && candidate.kind === "strike")) return "strike";
  // #1874: a Spellstrike is a Strike ("hit the creature with a Strike this turn"); its executor reports strike records like a Strike.
  if (type === "feat" && candidate.kind === "spellstrike") return "strike";
  if (type === "stride" || type === "npcMove") return "move";
  if (String(type ?? "").startsWith("cast")) return "cast";
  if (ABILITY_TYPES.has(type)) return "ability";
  return "other";
}

// #1702: PF2e size order (`system.traits.size.value`); an unknown size is never "at most" anything.
const SIZE_ORDER = ["tiny", "sm", "med", "lg", "huge", "grg"];
export function sizeAtMost(size, limit) {
  const a = SIZE_ORDER.indexOf(size);
  const b = SIZE_ORDER.indexOf(limit);
  return a >= 0 && b >= 0 && a <= b;
}

const unique = (ids) => [...new Set(ids.filter((id) => id != null))];

/** #2397: `{ grabbedIds }` when the result names creatures a move ability Grabbed (Punishing Momentum's gate reads them), else `{}`. */
function grabbedIdsOf(executionResult) {
  const ids = Array.isArray(executionResult?.grabbedIds) ? unique(executionResult.grabbedIds.filter((id) => typeof id === "string" && id)) : [];
  return ids.length ? { grabbedIds: ids } : {};
}

/**
 * The event an executed candidate leaves, or null when nothing happened (no
 * result, a skipped result, a stride that did not move).
 * `strikeRecords` are strikeRecordsOf-shaped (`{ slug, targetId, outcome, damaged? }`; `damaged: false`
 * marks a hit that dealt nothing); `name` is the resolved item name; `move` overrides the result's own;
 * `spell` is `{ rank, cantrip }` of the cast spell (#1700), when the caller could read it.
 */
export function buildEvent(candidate, executionResult, { round = 0, index = 0, worldTime = 0, name = null, strikeRecords = [], move = null, spell = null, turn = null } = {}) {
  const event = buildEventBody(candidate, executionResult, { round, index, worldTime, name, strikeRecords, move, spell });
  // #3356: the initiative slot the event happened in; `allyEvents` windows on it. Absent when the caller did not say (the window then fails closed).
  return event && Number.isFinite(turn) ? { ...event, turnKey: { round, turn } } : event;
}

function buildEventBody(candidate, executionResult, { round, index, worldTime, name, strikeRecords, move, spell }) {
  if (!candidate) return null;
  const kind = kindOf(candidate);
  if (kind === "strike") {
    // lastAction.strike is the action's final Strike; the event describes the same one.
    const last = (strikeRecords ?? []).filter((r) => r && r.outcome !== undefined).at(-1);
    if (!last) return null;
    const hit = HIT.has(last.outcome);
    return {
      round, index, worldTime, kind, name: name ?? last.slug ?? candidate.name ?? candidate.actionSlug ?? "strike",
      outcome: last.outcome ?? undefined,
      targetIds: unique([last.targetId]),
      damagedIds: hit && last.damaged !== false ? unique([last.targetId]) : [],
      ...(last.slug ? { limb: last.slug } : {}),
      // #1701: whether the target was Off-Guard when the Strike hit (read before the damage); absent when unknown.
      ...(typeof last.targetOffGuard === "boolean" ? { targetOffGuard: last.targetOffGuard } : {}),
      // #1702: whether the Strike left its target defeated and the target's size (Fungal Possession); absent when unread.
      ...(typeof last.killed === "boolean" ? { killed: last.killed } : {}),
      ...(typeof last.targetSize === "string" && last.targetSize ? { targetSize: last.targetSize } : {}),
      // #2397: a move-plus-Strike ability that Grabbed (Powerful Dive logs as the Strike it made).
      ...grabbedIdsOf(executionResult),
    };
  }
  if (executionResult == null || executionResult.skipped) return null;
  const event = { round, index, worldTime, kind, name: name ?? candidate.name ?? candidate.slug ?? candidate.type, targetIds: [], damagedIds: [] };
  if (kind === "move") {
    if (typeof executionResult === "string" && executionResult !== "moved" && executionResult !== "disrupted") return null;
    const moved = move ?? executionResult?.move ?? null;
    if (moved) event.move = { mode: moved.mode, feet: moved.feet };
    Object.assign(event, grabbedIdsOf(executionResult));
    return event;
  }
  event.targetIds = unique(candidate.affectedIds ?? (candidate.targetId ? [candidate.targetId] : []));
  if (Array.isArray(executionResult?.damagedIds)) event.damagedIds = unique(executionResult.damagedIds);
  // A breath weapon's executor rolls damage for every target whose save was not a critical success.
  else if (candidate.type === "breathWeapon" && Array.isArray(executionResult)) {
    event.damagedIds = unique(executionResult.filter((o) => o?.outcome && o.outcome !== "criticalSuccess").map((o) => o.targetId));
  }
  // #2833: a Trip maneuver that hit knocks its target Prone (applyBaseManeuverOutcome(trip) -> increaseCondition("prone")). The one Prone site
  // that has an origin: every other site applies Prone with no record of who caused it (see the README, Bully's Rage).
  // RAW (dispatcher ruling): a creature already Prone is not knocked down, so only a target that was NOT Prone before the Trip resolved
  // counts. `targetWasProne` is read by executeManeuverCandidate before the condition applies; closed world: absent -> not counted.
  if (candidate.type === "maneuver" && candidate.slug === "trip" && HIT.has(executionResult?.outcome) && executionResult?.targetWasProne === false && candidate.targetId) event.knockedProneIds = unique([candidate.targetId]);
  if (kind === "cast" && typeof executionResult?.outcome === "string") event.outcome = executionResult.outcome;
  if (kind === "cast" && spell && typeof spell.cantrip === "boolean" && Number.isFinite(spell.rank)) {
    event.cantrip = spell.cantrip;
    event.rank = spell.rank;
  }
  return event;
}

/** #1874: did this creature hit `targetId` with a Strike earlier this turn? `log.current` holds a `strike` event
 * (a Strike, or a Spellstrike's) whose `targetIds` include the id and whose outcome is a hit. The ids are combatant ids.
 * Closed world: a missing or malformed log, or a malformed event, is false. */
export function struckAndHitThisTurn(log, targetId) {
  if (targetId == null || !Array.isArray(log?.current)) return false;
  return log.current.some((e) => e && e.kind === "strike" && HIT.has(e.outcome) && Array.isArray(e.targetIds) && e.targetIds.includes(targetId));
}

/** #2833: has this creature dealt damage to a creature or knocked a creature Prone since the start of its previous turn (Bully's Rage)?
 * `log.previous` (its last turn) or `log.current` (this turn) holds an event whose `damagedIds` is non-empty (a hit that dealt damage;
 * a miss or a nothing-dealt hit has none) or whose `knockedProneIds` is non-empty (a successful Trip against a target not already Prone). Closed world: a missing or
 * malformed log, event or list is false. Named limit: only the module's own Trip records "knocked Prone"; the other Prone sites
 * (Knockdown riders, NPC ability riders, forced falls) carry no origin, so a creature that only knocked a creature Prone that way
 * is not offered the ability. */
export function dealtDamageSince(log) {
  const l = normalize(log);
  const some = (list) => Array.isArray(list) && list.length > 0;
  return [...l.previous, ...l.current].some((e) => e && (some(e.damagedIds) || some(e.knockedProneIds)));
}

export const appendEvent = (log, event) => ({ ...normalize(log), current: [...normalize(log).current, event] });

/** The creature's next turn starts: this turn becomes the previous turn, the one before is dropped. */
export function rollTurn(log) {
  const l = normalize(log);
  return { current: [], previous: l.current, heldHpAtTurnEnd: l.heldHpAtTurnEnd };
}

/** The creature's turn ended: the HP of each creature it holds, replacing the last snapshot. */
export const snapshotHeld = (log, hpById) => ({ ...normalize(log), heldHpAtTurnEnd: { ...(hpById ?? {}) } });

function normalize(log) {
  return {
    current: Array.isArray(log?.current) ? log.current : [],
    previous: Array.isArray(log?.previous) ? log.previous : [],
    heldHpAtTurnEnd: log?.heldHpAtTurnEnd && typeof log.heldHpAtTurnEnd === "object" ? log.heldHpAtTurnEnd : {},
  };
}

/** `actionsTaken` (#3610): the creature has logged at least `atLeast` executed actions this turn (any kind; Krell's "has taken 2 actions"). Closed world: an unreadable log is false. */
export function actionsTaken(log, predicate) {
  return normalize(log).current.length >= (Number.isInteger(predicate?.atLeast) ? predicate.atLeast : Infinity);
}

/** `lastActionWas`: the previous action of this turn satisfies every given field. */
export function lastActionWas(log, predicate, { conditionsOf = null, traitsOf = null } = {}) {
  const last = normalize(log).current.at(-1);
  if (!last) return false;
  const p = predicate ?? {};
  if (p.kind !== undefined && last.kind !== p.kind) return false;
  if (p.name !== undefined && slug(last.name) !== slug(p.name)) return false;
  if (p.mode !== undefined || p.minFeet !== undefined) {
    if (!last.move) return false;
    if (p.mode !== undefined && last.move.mode !== p.mode) return false;
    if (p.minFeet !== undefined && !(last.move.feet >= p.minFeet)) return false;
  }
  if (p.limb !== undefined && normLimb(last.limb) !== normLimb(p.limb)) return false;
  if (p.success === true && !HIT.has(last.outcome)) return false;
  // #1700: a leveled cast whose rank was read; a cantrip or an unreadable rank is never a non-cantrip cast.
  if (p.nonCantrip === true && !(last.kind === "cast" && last.cantrip === false && last.rank >= 1)) return false;
  if (p.damaged === true && !(last.damagedIds?.length > 0)) return false;
  // #1702: the Strike killed its target / the target was at most that size (an unread value fails closed).
  if (p.killed === true && last.killed !== true) return false;
  if (p.targetSizeAtMost !== undefined && !sizeAtMost(last.targetSize, p.targetSizeAtMost)) return false;
  if (p.target) {
    const targetId = last.targetIds?.[0];
    if (targetId == null) return false;
    if (p.target.condition !== undefined) {
      const conditions = typeof conditionsOf === "function" ? conditionsOf(targetId) : null;
      if (!conditions || ![...conditions].includes(p.target.condition)) return false;
    }
    // #1701: the Strike's target was Off-Guard when it was hit (an unknown state is not Off-Guard).
    if (p.target.offGuardAtHit === true && last.targetOffGuard !== true) return false;
    if (p.target.trait !== undefined) {
      const traits = typeof traitsOf === "function" ? traitsOf(targetId) : null;
      if (!traits || ![...traits].includes(p.target.trait)) return false;
    }
  }
  return true;
}

/**
 * #1587: the damage formula of the melee item the Strike used (`limb`, the event's limb: the item's slug or name,
 * compared with `normLimb`), as one DamageRoll formula string, or null when it cannot be read. `items` is the
 * actor's item collection (an Array, a Collection or a Set). A `melee` item's `system.damageRolls` is a record
 * keyed by id, each `{ damage, damageType, category }` (category is null for plain damage live); every roll must carry both as non-empty strings (a missing type
 * would change which resistance applies, so it is unreadable, not guessed). Closed world.
 */
export function strikeDamageFormula(items, limb) {
  const want = normLimb(limb);
  if (!want) return null;
  const melee = Array.from(items ?? []).find((i) => i?.type === "melee" && [i.slug, i.name].some((n) => n != null && normLimb(n) === want));
  const rolls = Object.values(melee?.system?.damageRolls ?? {});
  if (!rolls.length) return null;
  const parts = [];
  for (const r of rolls) {
    if (typeof r?.damage !== "string" || !r.damage.trim() || typeof r?.damageType !== "string" || !r.damageType.trim()) return null;
    // a roll's category (persistent, precision, splash) leads the bracket, as the system writes it; the live value is null for plain damage
    const tags = typeof r.category === "string" && r.category.trim() ? `${r.category.trim()},${r.damageType.trim()}` : r.damageType.trim();
    parts.push(`(${r.damage.trim()})[${tags}]`);
  }
  return parts.join(" + ");
}

/** `usedAbilityRecently`: an entry of that name in the window (minute = within 60 s of `worldTime`). Its
 * event kind defaults to `ability`; #1864's optional `kind` names another (`strike`, `move`, ...) or `any`
 * (a move-plus-Strike ability logs as the kind of its candidate, so the row cannot assume one). */
export function usedAbilityRecently(log, predicate, { worldTime = 0, heldIds = [] } = {}) {
  const l = normalize(log);
  const want = slug(predicate?.name);
  const kind = predicate?.kind ?? "ability";
  // #2397: `target: "held"` -- the event must record (`grabbedIds`) a creature the actor still holds; an event with no
  // recorded id never satisfies it (fails closed).
  const held = predicate?.target === "held" ? new Set(Array.isArray(heldIds) ? heldIds : []) : null;
  const grabbedHeld = (e) => !held || (Array.isArray(e?.grabbedIds) && e.grabbedIds.some((id) => held.has(id)));
  const named = (entries) => entries.filter((e) => (kind === "any" || e?.kind === kind) && slug(e?.name) === want && grabbedHeld(e));
  switch (predicate?.window) {
    case "turn":
      return named(l.current).length > 0;
    case "lastTurn":
      return named(l.previous).length > 0;
    case "minute":
      return named([...l.previous, ...l.current]).some((e) => typeof e.worldTime === "number" && worldTime - e.worldTime <= MINUTE_SECONDS);
    default:
      return false;
  }
}

/** `heldCreatureTookDamage`: a held creature has fewer HP than at the end of the creature's last turn. */
export function heldCreatureTookDamage(log, predicate, { heldIds = [], hpOf = () => undefined } = {}) {
  const l = normalize(log);
  if (predicate?.noOtherAction === true && l.current.length > 0) return false;
  return (heldIds ?? []).some((id) => {
    const before = l.heldHpAtTurnEnd[id];
    const now = hpOf(id);
    return typeof before === "number" && typeof now === "number" && now < before;
  });
}

/**
 * #3356: `allyEvent` -- Strikes by the OTHER creatures on the actor's side that match `predicate` (`{ kind: "strike", outcome: "hit" | "criticalHit",
 * subject, traitOfStriker? }`), as `[{ strikerId, targetId, event }]`; the caller reads `subject` ("striker" or "target") for the required creature.
 * Window: events after the same initiative slot one round earlier, `(now.round - 1, now.turn)`, up to `now`, read from `turnKey`. The log keeps
 * one turn of history per creature (`current`, `previous`), so a delayed or readied turn can drop an event, and an event with no turnKey is
 * unreadable: both fail closed. `logsByCombatantId` is `{ [combatantId]: CreatureLog }`; `sideIds` the actor's side (combatant ids, itself included);
 * `traitsOf(strikerId)` the striker actor's trait Array (a Set also works), or null when unreadable. A `striker` subject needs an opponent target
 * ("against an opponent"); a `target` subject needs any creature other than the actor. Never throws.
 */
export function allyEvents(logsByCombatantId, predicate, { selfId = null, sideIds = [], now = null, traitsOf = null } = {}) {
  const out = [];
  try {
    if (!logsByCombatantId || typeof logsByCombatantId !== "object" || predicate?.kind !== "strike") return out;
    if (!Number.isFinite(now?.round) || !Number.isFinite(now?.turn)) return out;
    const side = new Set(sideIds ?? []);
    const after = (k) => k.round > now.round - 1 || (k.round === now.round - 1 && k.turn > now.turn);
    const notAfterNow = (k) => k.round < now.round || (k.round === now.round && k.turn <= now.turn);
    const wantOutcome = predicate.outcome === "criticalHit" ? (o) => o === "criticalSuccess" : (o) => HIT.has(o);
    for (const [strikerId, raw] of Object.entries(logsByCombatantId)) {
      if (strikerId === selfId || !side.has(strikerId)) continue;
      const l = normalize(raw);
      if (predicate.traitOfStriker !== undefined) {
        const traits = typeof traitsOf === "function" ? traitsOf(strikerId) : null;
        if (!traits || ![...traits].includes(predicate.traitOfStriker)) continue;
      }
      for (const event of [...l.previous, ...l.current]) {
        const key = event?.turnKey;
        if (event?.kind !== "strike" || !wantOutcome(event.outcome) || !Number.isFinite(key?.round) || !Number.isFinite(key?.turn)) continue;
        if (!after(key) || !notAfterNow(key)) continue;
        for (const targetId of Array.isArray(event.targetIds) ? event.targetIds : []) {
          if (targetId == null || targetId === selfId) continue;
          if (predicate.subject === "striker" && side.has(targetId)) continue;
          out.push({ strikerId, targetId, event });
        }
      }
    }
  } catch {
    return [];
  }
  return out;
}

// --- the predicate vocabulary (for the reviewed table's validator) -------------

/** The closed set of requirement predicate kinds this module evaluates. */
export const PREDICATE_TYPES = Object.freeze(["lastActionWas", "usedAbilityRecently", "heldCreatureTookDamage", "dealtDamageSince", "allyEvent", "actionsTaken"]);

const EVENT_KINDS = ["strike", "move", "ability", "cast", "other"];
const WINDOWS = ["turn", "lastTurn", "minute"];
const HELD_SOURCES = ["swallowed", "grabbed"];
const ALLY_OUTCOMES = ["hit", "criticalHit"];
const ALLY_SUBJECTS = ["striker", "target"];
const isStr = (v) => typeof v === "string" && v.length > 0;

/** The problems with one predicate object (`{ type, ...fields }`); [] when it is valid. */
export function predicateProblems(p) {
  if (p === null || typeof p !== "object" || Array.isArray(p)) return ["predicate must be an object"];
  const out = [];
  const only = (allowed) => {
    for (const k of Object.keys(p)) if (k !== "type" && !allowed.includes(k)) out.push(`${p.type}: unknown field ${JSON.stringify(k)}`);
  };
  switch (p.type) {
    case "lastActionWas": {
      only(["kind", "name", "minFeet", "mode", "limb", "success", "damaged", "nonCantrip", "killed", "targetSizeAtMost", "target"]);
      if (p.kind !== undefined && !EVENT_KINDS.includes(p.kind)) out.push(`lastActionWas: kind must be one of ${EVENT_KINDS.join("/")}`);
      for (const k of ["name", "mode", "limb"]) if (p[k] !== undefined && !isStr(p[k])) out.push(`lastActionWas: ${k} must be a non-empty string`);
      if (p.minFeet !== undefined && !(typeof p.minFeet === "number" && p.minFeet > 0)) out.push("lastActionWas: minFeet must be a positive number");
      for (const k of ["success", "damaged", "nonCantrip"]) if (p[k] !== undefined && p[k] !== true) out.push(`lastActionWas: ${k} must be true`);
      if (p.killed !== undefined && p.killed !== true) out.push("lastActionWas: killed must be true");
      if (p.targetSizeAtMost !== undefined && !SIZE_ORDER.includes(p.targetSizeAtMost)) out.push(`lastActionWas: targetSizeAtMost must be one of ${SIZE_ORDER.join("/")}`);
      if ((p.killed !== undefined || p.targetSizeAtMost !== undefined) && p.kind !== "strike") out.push(`lastActionWas: killed and targetSizeAtMost need kind "strike"`);
      if (p.nonCantrip !== undefined && p.kind !== "cast") out.push(`lastActionWas: nonCantrip needs kind "cast"`);
      if (p.target !== undefined) {
        const t = p.target;
        if (t === null || typeof t !== "object" || Array.isArray(t) || !(t.condition !== undefined || t.trait !== undefined || t.offGuardAtHit !== undefined)) out.push("lastActionWas: target needs a condition, trait or offGuardAtHit");
        else {
          for (const k of Object.keys(t)) if (!["condition", "trait", "offGuardAtHit"].includes(k)) out.push(`lastActionWas: unknown target field ${JSON.stringify(k)}`);
          for (const k of ["condition", "trait"]) if (t[k] !== undefined && !isStr(t[k])) out.push(`lastActionWas: target.${k} must be a non-empty string`);
          if (t.offGuardAtHit !== undefined && t.offGuardAtHit !== true) out.push("lastActionWas: target.offGuardAtHit must be true"); // #1701
        }
      }
      const given = Object.keys(p).filter((k) => k !== "type");
      if (!given.length) out.push("lastActionWas: needs at least one field");
      if ((p.minFeet !== undefined) !== (p.mode !== undefined)) out.push("lastActionWas: minFeet and mode go together");
      return out;
    }
    case "usedAbilityRecently":
      only(["name", "window", "kind", "target"]);
      if (p.target !== undefined && p.target !== "held") out.push('usedAbilityRecently: target must be "held"'); // #2397
      if (p.kind !== undefined && !(p.kind === "any" || EVENT_KINDS.includes(p.kind))) out.push(`usedAbilityRecently: kind must be any or one of ${EVENT_KINDS.join("/")}`);
      if (!isStr(p.name)) out.push("usedAbilityRecently: name required");
      if (!WINDOWS.includes(p.window)) out.push(`usedAbilityRecently: window must be one of ${WINDOWS.join("/")}`);
      return out;
    case "heldCreatureTookDamage":
      only(["source", "noOtherAction"]);
      if (!HELD_SOURCES.includes(p.source)) out.push(`heldCreatureTookDamage: source must be one of ${HELD_SOURCES.join("/")}`);
      if (p.noOtherAction !== true) out.push("heldCreatureTookDamage: noOtherAction must be true");
      return out;
    case "allyEvent": // #3356
      only(["kind", "outcome", "subject", "traitOfStriker"]);
      if (p.kind !== "strike") out.push('allyEvent: kind must be "strike"');
      if (!ALLY_OUTCOMES.includes(p.outcome)) out.push(`allyEvent: outcome must be one of ${ALLY_OUTCOMES.join("/")}`);
      if (!ALLY_SUBJECTS.includes(p.subject)) out.push(`allyEvent: subject must be one of ${ALLY_SUBJECTS.join("/")}`);
      if (p.traitOfStriker !== undefined && !(isStr(p.traitOfStriker) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.traitOfStriker))) out.push("allyEvent: traitOfStriker must be a trait slug");
      return out;
    case "actionsTaken": // #3610
      only(["atLeast"]);
      if (!Number.isInteger(p.atLeast) || p.atLeast < 1) out.push("actionsTaken: atLeast must be a positive integer");
      return out;
    case "dealtDamageSince": // #2833: no fields
      only([]);
      return out;
    default:
      return [`unknown predicate type ${JSON.stringify(p.type)} (${PREDICATE_TYPES.join("/")})`];
  }
}

// --- the combat flag (impure) ---------------------------------------------------

export function getCreatureLog(combat, combatantId) {
  const stored = combat?.getFlag?.(MODULE_ID, FLAG) ?? {};
  return normalize(stored[combatantId]);
}

export async function setCreatureLog(combat, combatantId, log) {
  const stored = combat.getFlag(MODULE_ID, FLAG) ?? {};
  await combat.setFlag(MODULE_ID, FLAG, { ...stored, [combatantId]: normalize(log) });
}

export async function clearCreatureEvents(combat) {
  if (!combat?.getFlag?.(MODULE_ID, FLAG)) return;
  await combat.unsetFlag(MODULE_ID, FLAG);
}
