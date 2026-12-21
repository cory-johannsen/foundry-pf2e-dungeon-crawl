/**
 * #2127: the Foundry-touching half of the Count of Petals' Mist Escape, with every outside helper injected
 * (`deps`) so it imports nothing from the combat engine: starting the escape at the free death step, and ending
 * it (arrival, the 2-hour limit, a deleted combat). The rules are in mist-escape.mjs.
 *
 *   deps.turnToMist(combat, combatant)  runs the creature's Turn to Mist; resolves true when the form is on
 *   deps.endForm(actor, reason)         ends the creature's form (the Vapor Form effect, the suspended fast healing)
 *   deps.defeat(combatant)              the normal defeat for a creature at 0 HP
 *   deps.now()                          the world clock in seconds
 *   deps.announce(html)                 a public chat line
 */
import { buildMistEscapeRecord, mistEscapeRecord, mistEscapeExpired } from "./mist-escape.mjs";
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * The creature turns to mist instead of being defeated: Turn to Mist runs, the record is written (active), and
 * the defeat is cancelled. Resolves true when the defeat is cancelled; false (the creature falls normally, no
 * record left) when the form fails or anything throws. Never throws. Spends no reaction.
 */
export async function useMistEscape(combat, combatant, offer, deps) {
  const actor = combatant?.actor;
  try {
    if (!(await deps.turnToMist(combat, combatant))) return false;
    await actor.setFlag(MODULE_ID, "mistEscape", buildMistEscapeRecord(offer.coffin, deps.now()));
    await deps.announce(`${combatant.name} turns to mist and drifts toward ${offer.coffin.name ?? "the coffin"}.`);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2127: Mist Escape failed:`, err?.message ?? err);
    try {
      await clearFlag(actor, MODULE_ID, "mistEscape");
      await deps.endForm(actor, "mist-escape-failed");
    } catch {
      // best effort: the creature falls normally either way
    }
    return false;
  }
}

/**
 * Ends an active escape (`reason`: "arrived", "expired" or "combat-ended"): the record turns "ended" first (so
 * the defeat seam no longer holds it up), the form ends, and the creature, still at 0 HP, is defeated the normal
 * way. A no-op without an active record. Never throws.
 */
export async function endMistEscape(combat, combatant, reason, deps) {
  const actor = combatant?.actor;
  try {
    const record = mistEscapeRecord(actor);
    if (record?.phase !== "active") return false;
    await actor.setFlag(MODULE_ID, "mistEscape", { ...record, phase: "ended", endedReason: reason });
    await deps.endForm(actor, `mist-escape-${reason}`);
    const text = { arrived: "reaches the coffin and falls Unconscious", expired: "mist thins away after two hours; he falls Unconscious", "combat-ended": "mist settles; he falls Unconscious" }[reason] ?? "falls Unconscious";
    await deps.announce(`${combatant.name} ${text}.`);
    if (reason !== "combat-ended") await deps.defeat(combatant);
    return true;
  } catch (err) {
    console.error(`${MODULE_ID} | #2127: ending Mist Escape failed:`, err?.message ?? err);
    return false;
  }
}

/**
 * Ends every active escape in `combat`: all of them (`reason` "combat-ended") or only the ones whose two hours
 * are up at `worldTime` (`reason` "expired"). Never throws.
 */
export async function endMistEscapesIn(combat, reason, deps, { worldTime = null } = {}) {
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    const record = mistEscapeRecord(combatant?.actor);
    if (record?.phase !== "active") continue;
    if (reason === "expired" && !mistEscapeExpired(record, worldTime)) continue;
    await endMistEscape(combat, combatant, reason, deps);
  }
}

/**
 * Registers the two hooks that end an escape off the creature's own turn: the world clock passing the two
 * hours (`updateWorldTime`) and the combat being deleted. Only the active GM's client acts, once.
 * `combatsOf()` lists the live combats; `deps` is the runtime deps bag.
 */
export function registerMistEscapeHooks(Hooks, { isActiveGM, combatsOf, deps }) {
  Hooks.on("updateWorldTime", async (worldTime) => {
    if (!isActiveGM()) return;
    for (const combat of combatsOf()) await endMistEscapesIn(combat, "expired", deps(), { worldTime });
  });
  Hooks.on("deleteCombat", async (combat) => {
    if (!isActiveGM()) return;
    await endMistEscapesIn(combat, "combat-ended", deps());
  });
}
