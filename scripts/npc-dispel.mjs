/**
 * #1047: Dispel Magic for NPC abilities (Dispelling Strike, Drain Magic):
 * which effect to counteract, and the counteract step itself. The roll is
 * #1021's `rollCounteract` (rank/degree table in counteract.mjs); the effect
 * is deleted only when it is counteracted. Pure over the actor/effect shapes
 * pf2e exposes, with the roll and the delete injectable, so it is testable
 * with plain objects.
 *
 * Target choice is deterministic: the highest counteract rank among the
 * target's spell-created effects and conditions, ties broken by the longest
 * remaining duration; an effect the NPC's own side applied is never chosen.
 * Nothing dispellable means null (the caller skips the Dispel and spends no
 * use). Only creature targets are handled: an object's magical effect has no
 * module-visible shape, so an object target yields null.
 */
import { counteractRank, rollCounteract as defaultRollCounteract } from "./counteract.mjs";

const spellcastingOf = (effect) => effect?.system?.context?.origin?.spellcasting ?? null;

/** Whether the effect (or condition) was created by a spell. */
function fromSpell(effect) {
  const origin = effect?.system?.context?.origin;
  if (!origin) return false;
  if (origin.spellcasting != null) return true;
  return (origin.rollOptions ?? []).some((o) => /(?:^|:)item:type:spell$/.test(String(o)));
}

function rankOf(effect) {
  const stored = effect?.system?.rank?.value ?? effect?.system?.context?.origin?.rank ?? null;
  if (Number.isFinite(stored)) return counteractRank({ rank: stored });
  return counteractRank({ level: effect?.system?.level?.value ?? effect?.level ?? 0 });
}

function remainingOf(effect) {
  const remaining = effect?.remainingDuration?.remaining;
  return Number.isFinite(remaining) || remaining === Infinity ? remaining : Infinity;
}

/**
 * The effect to counteract on `targetActor`, as `{ effect, rank }`, or null.
 * `sideIds` are the actor uuids of the NPC's own side: effects they applied
 * are never dispelled.
 */
export function chooseDispelTarget(targetActor, { sideIds = [] } = {}) {
  const types = targetActor?.itemTypes;
  if (!types) return null;
  const side = new Set(sideIds);
  const pool = [...Array.from(types.effect ?? []), ...Array.from(types.condition ?? [])];
  const candidates = pool
    .filter((effect) => fromSpell(effect))
    .filter((effect) => !side.has(effect?.system?.context?.origin?.actor))
    .map((effect) => ({ effect, rank: rankOf(effect), remaining: remainingOf(effect) }));
  if (!candidates.length) return null;
  // Highest rank first; ties by the longest remaining duration; a stable
  // final tie-break (name) keeps the choice deterministic.
  candidates.sort((a, b) => b.rank - a.rank || (b.remaining === a.remaining ? 0 : b.remaining > a.remaining ? 1 : -1) || String(a.effect.name).localeCompare(String(b.effect.name)));
  const [best] = candidates;
  return { effect: best.effect, rank: best.rank };
}

/**
 * The counteract DC of an effect: the origin caster's spell DC (a spell
 * effect's counteract DC), else the origin actor's spell DC attribute, or
 * null when it cannot be determined.
 */
export function effectCounteractDc(effect) {
  const origin = effect?.origin ?? null;
  const entries = origin?.spellcasting;
  if (entries) {
    const list = Array.from(entries.contents ?? entries ?? []);
    const entryId = spellcastingOf(effect)?.id;
    const entry = (entryId && entries.get?.(entryId)) || list[0];
    const dc = entry?.statistic?.dc?.value;
    if (Number.isFinite(dc)) return dc;
  }
  const attr = origin?.system?.attributes?.spellDC?.value;
  return Number.isFinite(attr) ? attr : null;
}

/**
 * The counteract step. `modifier` is the NPC's counteract modifier, `dc` the
 * effect source's DC, `spellRank` the cast Dispel Magic's rank. Deletes the
 * effect only on a successful counteract; a failing delete is reported in
 * `error`, never thrown. Returns
 * `{ counteracted, counteractedRank, removed, roll, error? }`.
 */
export async function dispelEffect({ chosen, modifier, dc, spellRank }, deps = {}) {
  const roll = (deps.rollCounteract ?? defaultRollCounteract)({
    modifier,
    dc,
    counteractorRank: spellRank,
    targetRank: chosen.rank,
    ...(deps.rng ? { rng: deps.rng } : {}),
  });
  if (!roll.counteracted) return { counteracted: false, counteractedRank: null, removed: false, roll };
  try {
    await (deps.deleteEffect ?? ((effect) => effect.delete()))(chosen.effect);
    return { counteracted: true, counteractedRank: chosen.rank, removed: true, roll };
  } catch (err) {
    return { counteracted: true, counteractedRank: chosen.rank, removed: false, roll, error: String(err?.message ?? err) };
  }
}
