/**
 * #1097: the pure half of aura-linked save abilities (Focus Gaze, Focus
 * Beauty -- the reviewed table in npc-aura-linked-abilities.mjs): reading
 * whether the target was already affected BEFORE the save, choosing the
 * greater or the normal outcome block, collecting the GM notes for the pieces
 * the module cannot model, and resolving rolled durations ("Fleeing for 1d4
 * rounds"). No Foundry API surface beyond the actor/effect fields it reads;
 * dungeon-combat.mjs wires it to the save executor.
 */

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
