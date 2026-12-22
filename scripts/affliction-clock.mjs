/**
 * #3562: the world-time clock for afflictions. `onAfflictionTurn` ran only at a combat turn start ("out of combat afflictions resume at the next
 * combat turn"), so an hour- or day-scale stage (Vargouille's Kiss every 2 hours, filth fever every day) never advanced while the party travelled or
 * rested. This registers `updateWorldTime` (the drain-decay.mjs pattern, #2746) and runs the same seam for every actor that carries an affliction
 * marker and is not in a started combat (a combatant's turn already runs it, so a save is never rolled twice). The seam itself decides what is due
 * (`nextSaveDue` against `lastSaveAt`), so advancing time by less than a stage rolls nothing. Active GM only; one actor's failure never stops the next.
 * Never imports dungeon-combat.mjs (#2388): the afflictions deps come in through `deps.afflictionDeps` (module.mjs hands over the combat core's builder).
 */
import { findAfflictions, onAfflictionTurn } from "./afflictions.mjs";

const TAG = "pf2e-dungeon-crawl | #3562:";

const tokenOf = (actor) => {
  try {
    return actor?.token ?? actor?.getActiveTokens?.()?.[0]?.document ?? null;
  } catch {
    return null;
  }
};

/** Whether `actor` is a combatant of a combat that has started (its turn seam handles its afflictions). */
function inStartedCombat(actor) {
  try {
    for (const combat of globalThis.game?.combats ?? []) {
      if (!combat?.started) continue;
      for (const c of combat.combatants ?? []) if (c?.actor === actor || (actor?.id && c?.actorId === actor.id)) return true;
    }
  } catch {
    /* unreadable: treat as not in combat */
  }
  return false;
}

/**
 * One clock tick over `actors`. `deps`: `{ afflictionDeps(combat) -> Promise<deps>, isGm?, inCombat? }`. Returns `{ actors, rolled, ended }`.
 */
export async function runAfflictionClock(actors, deps = {}) {
  const tally = { actors: 0, rolled: 0, ended: 0 };
  try {
    if (!(deps.isGm ?? (() => globalThis.game?.users?.activeGM?.isSelf === true))()) return tally;
  } catch {
    return tally;
  }
  const inCombat = deps.inCombat ?? inStartedCombat;
  let afflictionDeps = null;
  const seen = new Set();
  for (const actor of actors ?? []) {
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    try {
      if (!findAfflictions(actor).length || inCombat(actor)) continue;
      afflictionDeps ??= { ...(await deps.afflictionDeps(null)), outOfCombat: true };
      const out = await onAfflictionTurn(null, { actor, token: tokenOf(actor), name: actor.name }, afflictionDeps);
      tally.actors += 1;
      tally.rolled += out.rolled;
      tally.ended += out.ended;
    } catch (err) {
      console.error(`${TAG} the affliction clock failed for ${actor?.name}:`, err?.message ?? err);
    }
  }
  return tally;
}

/** The actors to scan: the current scene's token actors plus the world actors (a linked token's actor is the same object), each once. */
function liveActors() {
  const out = new Set();
  try {
    for (const t of globalThis.canvas?.scene?.tokens ?? []) if (t?.actor) out.add(t.actor);
    for (const a of globalThis.game?.actors ?? []) out.add(a);
  } catch {
    /* unreadable: scan what was read */
  }
  return [...out];
}

/** Registers `updateWorldTime`. module.mjs calls this through safeRegister; `deps` ({ afflictionDeps, isGm, actors, inCombat }) default to the live world. */
export function registerAfflictionClock(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("updateWorldTime", async () => {
    try {
      await runAfflictionClock((deps.actors ?? liveActors)(), deps);
    } catch (err) {
      console.error(`${TAG} the affliction clock hook failed:`, err?.message ?? err);
    }
  });
}
