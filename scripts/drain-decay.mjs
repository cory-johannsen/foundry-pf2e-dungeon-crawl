/**
 * #2746: the Strangleroot's Drain Blood ends "A creature's drained condition decreases by 1 per hour" (pf2e 8.7.2). The Drained stays the plain
 * system condition (its max-HP effect, rest recovery and the kill at Drained 5 are unchanged); a MARKER effect `Drained decays hourly` on the
 * victim, which grants no condition, schedules the decrease: `flags[MODULE].drainDecay = { nextDecayAt, sourceActorId }`. On `updateWorldTime` the
 * active GM lowers the carrier's actual `drained` value by one per elapsed hour (catch-up included, never below 0), whatever else raised that
 * value, advances `nextDecayAt`, and deletes the marker once no Drained is left (for any reason: this decay, rest, healing magic).
 *
 * The marker is deliberately NOT agent-tagged and has no `endsWithCombat`: an unlimited agent effect is swept at combat end (#2878/#2905),
 * and the decay runs on the world clock beyond the fight. Imports no combat module (#2388).
 *
 * NAMED LIMITS: only creatures this ability drained carry a marker, so another source's Drained on a creature without one never decays here
 * (that is the system's rest rule); the scan covers the current scene's token actors and the world actors, not unlinked tokens of other scenes.
 */
import { troopConditionValue } from "./troop-segments.mjs"; // #3480
const MODULE_ID = "pf2e-dungeon-crawl";
export const DRAIN_DECAY_FLAG = "drainDecay";
export const DECAY_SECONDS = 3600;
const TAG = `${MODULE_ID} | #2746:`;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const worldNow = () => globalThis.game?.time?.worldTime ?? 0;

/** The marker effect source: no condition granted; the first decay is an hour from `now`. */
export function drainDecayMarker({ sourceActorId, now }) {
  return {
    name: "Drained decays hourly",
    type: "effect",
    img: "icons/svg/downgrade.svg",
    system: {
      slug: "drained-decays-hourly",
      description: { value: "<p>A creature's drained condition decreases by 1 per hour (the strangleroot's Drain Blood). Removed when the Drained is gone.</p>" },
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
      rules: [],
    },
    flags: { [MODULE_ID]: { [DRAIN_DECAY_FLAG]: { nextDecayAt: now + DECAY_SECONDS, sourceActorId: sourceActorId ?? null } } },
  };
}

/** How many hourly decreases are due at `worldTime` for a marker flag: 0 before `nextDecayAt`, else the elapsed hours plus the one that is due. */
export function decayDue(flag, worldTime) {
  const at = flag?.nextDecayAt;
  if (!isNum(at) || !isNum(worldTime) || worldTime < at) return 0;
  return Math.floor((worldTime - at) / DECAY_SECONDS) + 1;
}

function effectsOf(actor) {
  try {
    const typed = actor?.itemTypes?.effect;
    if (typed && typeof typed[Symbol.iterator] === "function") return Array.from(typed);
    const items = actor?.items;
    if (items && typeof items[Symbol.iterator] === "function") return Array.from(typeof items.values === "function" ? items.values() : items).filter((i) => i?.type === "effect");
  } catch { /* unreadable */ }
  return [];
}
const markersOf = (actor) => effectsOf(actor).filter((e) => e?.flags?.[MODULE_ID]?.[DRAIN_DECAY_FLAG] && typeof e.flags[MODULE_ID][DRAIN_DECAY_FLAG] === "object");
const drainedValue = (actor) => troopConditionValue(actor, "drained");

/** Puts the marker on `actor` unless it has one (the schedule is kept, never restarted). True when a marker is there afterwards. Never throws. */
export async function markDrainDecay(actor, { sourceActorId, now = worldNow() } = {}) {
  try {
    if (!actor) return false;
    if (markersOf(actor).length) return true;
    await actor.createEmbeddedDocuments("Item", [drainDecayMarker({ sourceActorId, now })]);
    return true;
  } catch (err) {
    console.error(`${TAG} marking ${actor?.name} for the hourly Drained decrease failed:`, err?.message ?? err);
    return false;
  }
}

async function runOne(actor, worldTime, tally) {
  for (const marker of markersOf(actor)) {
    const flag = marker.flags[MODULE_ID][DRAIN_DECAY_FLAG];
    const current = drainedValue(actor);
    if (current <= 0) { // the Drained is gone for another reason: the marker has nothing left to do
      await marker.delete();
      tally.removed += 1;
      continue;
    }
    const due = decayDue(flag, worldTime);
    if (!due) continue;
    const steps = Math.min(due, current);
    if (steps >= current) await actor.decreaseCondition("drained", { forceRemove: true });
    else for (let i = 0; i < steps; i += 1) await actor.decreaseCondition("drained");
    tally.lowered += 1;
    if (drainedValue(actor) <= 0) {
      await marker.delete();
      tally.removed += 1;
    } else {
      await marker.update({ [`flags.${MODULE_ID}.${DRAIN_DECAY_FLAG}.nextDecayAt`]: flag.nextDecayAt + due * DECAY_SECONDS });
    }
  }
}

/**
 * Lowers the drained value of every actor in `actors` that carries a due marker. `deps.isGm()` (the active GM only). Resolves
 * `{ lowered, removed }` (actors lowered, markers deleted); never throws: a failing write is logged and skipped.
 */
export async function runDrainDecay(actors, worldTime, deps = {}) {
  const tally = { lowered: 0, removed: 0 };
  try {
    if (!(deps.isGm ?? (() => globalThis.game?.users?.activeGM?.isSelf === true))()) return tally;
  } catch { return tally; }
  const seen = new Set();
  for (const actor of actors ?? []) {
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    try {
      await runOne(actor, worldTime, tally);
    } catch (err) {
      console.error(`${TAG} the hourly Drained decrease for ${actor?.name} failed:`, err?.message ?? err);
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
  } catch { /* unreadable: scan what was read */ }
  return [...out];
}

/** Registers `updateWorldTime`. module.mjs calls this through safeRegister; `deps` ({ isGm, actors }) default to the live world. */
export function registerDrainDecayHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("updateWorldTime", async (worldTime) => {
    try {
      await runDrainDecay((deps.actors ?? liveActors)(), worldTime, deps);
    } catch (err) {
      console.error(`${TAG} the drain decay hook failed:`, err?.message ?? err);
    }
  });
}
