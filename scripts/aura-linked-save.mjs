/**
 * #1097: the pure half of aura-linked save abilities (Focus Gaze, Focus
 * Beauty -- the reviewed table in npc-aura-linked-abilities.mjs): reading
 * whether the target was already affected BEFORE the save, choosing the
 * greater or the normal outcome block, collecting the GM notes for the pieces
 * the module cannot model, and resolving rolled durations ("Fleeing for 1d4
 * rounds"). No Foundry API surface beyond the actor/effect fields it reads;
 * dungeon-combat.mjs wires it to the save executor.
 */

import { counteractRank, rollCounteract as defaultRollCounteract } from "./counteract.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const SECONDS_PER_ROUND = 6;

const effectsOf = (actor) => Array.from(actor?.itemTypes?.effect ?? []);

/** Whether `effect` is the `auraSlug` aura's effect applied by `source`
 * (matched on the module flags the aura marker carries, token first, then
 * actor). */
export function isAuraEffectFrom(effect, auraSlug, source) {
  const flags = effect?.flags?.[MODULE_ID] ?? {};
  if (flags.auraSlug !== auraSlug) return false;
  const tokenUuid = source?.token?.uuid ?? null;
  const actorUuid = source?.actor?.uuid ?? null;
  return (!!tokenUuid && flags.auraSourceTokenUuid === tokenUuid) || (!!actorUuid && flags.auraSourceActorUuid === actorUuid);
}

/**
 * Whether `target` was already affected -- the state read before the save is
 * rolled. A condition predicate reads the actor's condition; an `auraEffect`
 * predicate looks for the aura's effect item on the target whose source is
 * `source`. An error is "not affected" plus an `error` string, so a failed
 * lookup can never apply a greater effect by mistake.
 */
export function evaluatePriorState({ target, priorState, source }) {
  if (!priorState) return { affected: false };
  try {
    if (priorState.kind === "condition") {
      const actor = target?.actor;
      const has = typeof actor?.hasCondition === "function" ? actor.hasCondition(priorState.slug) : !!actor?.getCondition?.(priorState.slug);
      return { affected: has === true || (has && typeof has === "object") };
    }
    if (priorState.kind === "auraEffect") {
      return { affected: effectsOf(target?.actor).some((e) => isAuraEffectFrom(e, priorState.auraSlug, source)) };
    }
    return { affected: false, error: `unknown prior-state kind ${priorState.kind}` };
  } catch (err) {
    return { affected: false, error: err?.message ?? String(err) };
  }
}

/** The outcome block for `degree`: the greater block only for a failure or
 * critical failure of an already-affected target (a critical failure falls
 * back to the failure greater block when none is defined of its own); the
 * normal degree block otherwise. */
export function pickBlock({ descriptor, degree, affected }) {
  if (affected && descriptor?.greater && (degree === "failure" || degree === "criticalFailure")) {
    const greater = descriptor.greater[degree] ?? descriptor.greater.failure;
    if (greater) return greater;
  }
  return descriptor?.degrees?.[degree] ?? null;
}

/** The GM notes a block carries (the pieces the module cannot model). */
export function collectGmNotes(block) {
  return block?.gmNote ? [block.gmNote] : [];
}

const diceMax = (dice) => {
  const m = /^(\d+)d(\d+)$/.exec(dice);
  return m ? Number(m[1]) * Number(m[2]) : 1;
};

/**
 * Resolves rolled condition durations (`{ dice: "1d4", unit: "rounds" }`) to
 * seconds, rolling each once through `roll(dice) -> Promise<number>`. A failed
 * roll uses the maximum and says so. Returns a copy and one note per roll.
 */
export async function resolveBlockDurations(block, roll) {
  const notes = [];
  if (!block?.conditions?.some((c) => c.durationSeconds && typeof c.durationSeconds === "object")) return { block, notes };
  const conditions = [];
  for (const condition of block.conditions) {
    const spec = condition.durationSeconds;
    if (!spec || typeof spec !== "object") {
      conditions.push(condition);
      continue;
    }
    let rounds;
    try {
      rounds = await roll(spec.dice);
      if (!Number.isFinite(rounds)) throw new Error("no total");
      notes.push(`${condition.slug} for ${rounds} ${spec.unit ?? "rounds"}`);
    } catch {
      rounds = diceMax(spec.dice);
      notes.push(`${condition.slug}: rolling ${spec.dice} failed, used the maximum (${rounds} ${spec.unit ?? "rounds"}); shorten it by hand if needed`);
    }
    conditions.push({ ...condition, durationSeconds: rounds * SECONDS_PER_ROUND });
  }
  return { block: { ...block, conditions }, notes };
}

// ---------------------------------------------------------------------------
// Once per turn per target (agent turn state `usedOnTargets`)
// ---------------------------------------------------------------------------

/** `{ allowed: false }` when `abilityName` was already used on `targetId`
 * this turn. `state` is the agent turn state ({ usedOnTargets }). */
export function oncePerTurnGuard(state, abilityName, targetId) {
  return { allowed: !(state?.usedOnTargets?.[abilityName] ?? []).includes(targetId) };
}

/** A copy of `state` with `targetId` recorded as used for `abilityName`. */
export function recordUse(state, abilityName, targetId) {
  const used = state?.usedOnTargets ?? {};
  const list = used[abilityName] ?? [];
  return { ...state, usedOnTargets: { ...used, [abilityName]: list.includes(targetId) ? list : [...list, targetId] } };
}

// ---------------------------------------------------------------------------
// "Temporarily immune until the start of the source's next turn"
// ---------------------------------------------------------------------------

/** The `{ round, turn }` at which the source's next turn starts, as a
 * `roundTurn` expiry. Only `"untilSourceNextTurn"` is symbolic here; the
 * numeric `immuneSeconds` windows (#935) are handled where they were. `null`
 * when there is no window or the source has no turn in `combat.turns`. */
export function resolveImmuneUntil(value, { combat, source }) {
  if (value !== "untilSourceNextTurn") return null;
  const turns = Array.from(combat?.turns ?? []);
  const index = turns.findIndex((c) => c.id === source?.id);
  if (index < 0) return null;
  const round = combat.round ?? 0;
  const turn = combat.turn ?? 0;
  return { roundTurn: { round: index > turn ? round : round + 1, turn: index } };
}

/** Whether `now` ({ round, turn }) is at or past `expiry` (a window ends at
 * the start of its expiry turn). No expiry is "reached". */
export function roundTurnReached(now, expiry) {
  if (!expiry) return true;
  return now.round > expiry.round || (now.round === expiry.round && now.turn >= expiry.turn);
}

// ---------------------------------------------------------------------------
// Giylea's counteract of a disguise / shape-change effect
// ---------------------------------------------------------------------------

/** The target's disguise or altered-shape effect, or null. Identified by the
 * PF2e `polymorph` trait first (every shape-altering effect carries it),
 * then by a slug naming a disguise (illusion disguises such as Illusory
 * Disguise carry `illusion` but not `polymorph`). */
export function findDisguiseEffect(actor) {
  const effects = Array.from(actor?.itemTypes?.effect ?? []);
  const traits = (e) => e?.system?.traits?.value ?? [];
  return effects.find((e) => traits(e).includes("polymorph")) ?? effects.find((e) => /disguise/.test(String(e?.slug ?? ""))) ?? null;
}

/** The counteract DC of an effect: the origin caster's spell DC (a spell
 * effect's counteract DC), or null when it cannot be determined. */
async function defaultResolveDc(effect) {
  const origin = effect?.origin ?? null;
  const entries = origin?.spellcasting;
  const list = Array.from(entries?.contents ?? entries ?? []);
  const entryId = effect?.system?.context?.origin?.spellcasting?.id;
  const entry = (entryId && entries?.get?.(entryId)) || list[0];
  const dc = entry?.statistic?.dc?.value;
  return Number.isFinite(dc) ? dc : null;
}

/** An effect's counteract rank: half its level rounded up (a spell effect's
 * level tracks its spell's rank). */
async function defaultResolveRank(effect) {
  return counteractRank({ level: effect?.system?.level?.value ?? effect?.level ?? 0 });
}

/**
 * Before the save: counteract the target's disguise effect with the stated
 * `counteract` ({ rank, modifier }). Never throws. `deps` (all optional):
 * `resolveDc(effect)`, `resolveRank(effect)`, `rollCounteract`, `rng`,
 * `removeEffect(effect)`. Returns `{ performed, removed, note }`.
 */
export async function runCounteractStep({ source, target, counteract, deps = {} }) {
  try {
    const effect = findDisguiseEffect(target?.actor);
    if (!effect) return { performed: false, removed: false, note: "nothing to counteract (no disguise or shape-change effect)" };
    const label = effect.name ?? effect.slug ?? "the disguise effect";
    const dc = await (deps.resolveDc ?? defaultResolveDc)(effect);
    if (dc == null) return { performed: false, removed: false, note: `${label}: could not determine its counteract DC; counteract it by hand` };
    const targetRank = await (deps.resolveRank ?? defaultResolveRank)(effect);
    const roll = (deps.rollCounteract ?? defaultRollCounteract)({
      modifier: counteract.modifier,
      dc,
      counteractorRank: counteract.rank,
      targetRank,
      rng: deps.rng,
    });
    if (!roll.counteracted) {
      return { performed: true, removed: false, note: `counteract ${roll.total} vs DC ${dc} (${roll.degree}): ${label} holds` };
    }
    try {
      await (deps.removeEffect ?? ((e) => e.delete()))(effect);
    } catch (err) {
      return { performed: true, removed: false, note: `counteracted ${label} (${roll.total} vs DC ${dc}) but removing it failed (${err?.message}); remove it by hand` };
    }
    return { performed: true, removed: true, note: `counteracted ${label} (${roll.total} vs DC ${dc}, ${roll.degree})` };
  } catch (err) {
    return { performed: false, removed: false, note: `counteract failed (${err?.message}); resolve it by hand` };
  }
}
