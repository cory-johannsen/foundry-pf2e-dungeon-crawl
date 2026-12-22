/**
 * #3356: the board side of the `allyEvent` predicate (creature-events.mjs). `allyEvents` is pure over logs; this reads the combat: the logs of
 * the actor's side (`getCreatureLog`), the side's combatant ids (`combatantAllies`, the actor itself included), the striker actors' trait Arrays and
 * the combat's current slot (`round`, `turn`), and maps the matches back to combatants. Obvious Flattery's required ally (the striker) and Mercy
 * Stroke's required creature (the target) both come from here. Never imports dungeon-combat.mjs (#2388); never throws (an unreadable board matches nothing).
 */
import { allyEvents, getCreatureLog } from "./creature-events.mjs";
import { combatantAllies } from "./combat-primitives.mjs";

const traitsOfCombatant = (c) => {
  const live = c?.actor?.system?.traits?.value;
  return Array.isArray(live) ? live : c?.actor?.traits instanceof Set ? [...c.actor.traits] : null;
};

const combatantById = (combat, id) => Array.from(combat?.combatants ?? []).find((c) => c?.id === id) ?? null;

/** `[{ striker: Combatant, target: Combatant }]` for the predicate: the other combatants on `combatant`'s side whose logged Strikes match. */
export function allyEventMatches(combat, combatant, predicate) {
  try {
    const side = [combatant, ...combatantAllies(combat, combatant)];
    const logs = Object.fromEntries(side.map((c) => [c.id, getCreatureLog(combat, c.id)]));
    const byId = new Map(side.map((c) => [c.id, c]));
    const matches = allyEvents(logs, predicate, {
      selfId: combatant.id,
      sideIds: side.map((c) => c.id),
      now: { round: combat?.round, turn: combat?.turn },
      traitsOf: (id) => traitsOfCombatant(byId.get(id)),
    });
    return matches
      .map((m) => ({ striker: byId.get(m.strikerId) ?? null, target: combatantById(combat, m.targetId) }))
      .filter((m) => m.striker && m.target);
  } catch {
    return [];
  }
}

/** The required creatures (the predicate's `subject`: the striker or the struck creature), each once, in match order. */
export function requiredCombatants(combat, combatant, predicate) {
  const seen = new Set();
  const out = [];
  for (const m of allyEventMatches(combat, combatant, predicate)) {
    const c = predicate?.subject === "target" ? m.target : m.striker;
    if (c && !seen.has(c.id)) {
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}
