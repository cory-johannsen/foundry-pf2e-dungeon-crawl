import { isComplexHazard } from "./hazard-turn.mjs";
import { getRunState as defaultGetRunState } from "./dungeon-runner.mjs";

// #4308: a complex hazard whose reaction fires with no combat running starts one (GM Core, complex hazards: the hazard's reaction may begin the encounter, then it
// "rolls initiative"; Blood Drain's Drain Blood ends "The trap then rolls initiative"). The combat holds the party and the hazard only: it is flagged
// `encounterId = "hazard:<hazard token id>"`, a value no token carries, so `combatantTokens` yields the party's tokens. The hazard joins right after
// (`joinHazard`, #2664). Never imports dungeon-combat.mjs (#2388): the production `startCombat` is set from module.mjs.
const MODULE_ID = "pf2e-dungeon-crawl";

let starter = null;

/** module.mjs hands in the production `startCombat(scene, flagKey, flagValue, opts) -> Combat | null`. Reads nothing at load. */
export function setHazardCombatStarter(fn) {
  starter = typeof fn === "function" ? fn : null;
}

/** The encounter flag value of the combat started for `hazardToken`. */
export const hazardEncounterId = (hazardToken) => `hazard:${hazardToken?.id}`;

/** Scene id -> the start in flight, so two hazards firing together create one combat. */
const starting = new Map();

const defaultCombatsOn = (scene) => Array.from(globalThis.game?.combats?.contents ?? globalThis.game?.combats ?? []).filter((c) => c?.scene?.id === scene?.id);

/**
 * Starts a party-plus-hazard combat on `scene` when it is safe: a complex hazard, no combat of ANY kind on the scene, a scene the module runs as a dungeon
 * (a held scratch scene has a run state too), and no start already in flight. `deps.claim()` (the once-per-hazard latch, written before anything is created)
 * returns false when this hazard already tried. Returns `{ started, combat?, reason? }` with reason "simple" | "busy" | "exists" | "notDungeon" | "latched" |
 * "noEligible" | "failed"; "busy" means another hazard's start was in flight and has finished (the caller joins the combat it made). Never throws.
 */
export async function startHazardCombat(scene, hazardToken, deps = {}) {
  try {
    if (!isComplexHazard(hazardToken?.actor)) return { started: false, reason: "simple" };
    const busy = starting.get(scene?.id);
    if (busy) {
      await busy.catch(() => {});
      return { started: false, reason: "busy" };
    }
    if (((deps.combatsOn ?? defaultCombatsOn)(scene) ?? []).length) return { started: false, reason: "exists" };
    if (!(deps.getRunState ?? defaultGetRunState)(scene?.id)) return { started: false, reason: "notDungeon" };
    const start = deps.startCombat ?? starter;
    if (!start) return { started: false, reason: "failed" };
    // The scene is reserved in the same synchronous run as the guards above, so a second hazard cannot slip in while this one awaits its latch.
    let release;
    starting.set(scene.id, new Promise((resolve) => { release = resolve; }));
    try {
      if (deps.claim && !(await deps.claim())) return { started: false, reason: "latched" };
      const combat = await start(scene, "encounterId", hazardEncounterId(hazardToken), {});
      return combat ? { started: true, combat } : { started: false, reason: "noEligible" };
    } finally {
      starting.delete(scene.id);
      release();
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | #4308: starting a combat for the hazard failed:`, err?.message ?? err);
    return { started: false, reason: "failed" };
  }
}
