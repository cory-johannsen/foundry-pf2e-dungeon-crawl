// #4306: turns a test combatant into a LIVE-shaped troop (pf2e 8.7.2): traits.value an Array with "troop", hp.thresholds derived, flags.pf2e.troop on the combatant, `tokens` =
// [own token, ...every scene token of the troop] (CombatantPF2e#tokens, the own token twice), each segment token flagged `flags.pf2e.troop = { id, linked: false }` with its own actor
// (`otherSegments` on each). `cells` are the segments' top-left grid cells; the first is the combatant's own token (moved there).
import { vi } from "vitest";

export function makeTroopUser(c, cells, { gridSize = 100, size = 2 } = {}) {
  const troopId = `troop-${c.id}`;
  c.actor.system = { ...c.actor.system, traits: { ...(c.actor.system?.traits ?? {}), value: ["animal", "troop"] }, attributes: { ...(c.actor.system?.attributes ?? {}), hp: { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } } };
  c.flags = { ...(c.flags ?? {}), pf2e: { troop: troopId } };
  const tokens = cells.map(([gx, gy], i) => {
    const own = i === 0;
    const actor = own ? c.actor : { ...c.actor, id: `${c.id}-s${i}`, uuid: `Actor.${c.id}-s${i}`, system: { ...c.actor.system, attributes: { ...c.actor.system.attributes } }, increaseCondition: vi.fn(async () => {}), isImmuneTo: vi.fn(() => false) };
    const token = own ? c.token : { ...c.token, id: `${c.token.id ?? `t-${c.id}`}-s${i}` };
    token.id ??= `t-${c.id}`;
    token.x = gx * gridSize; token.y = gy * gridSize; token.width = size; token.height = size; token.actor = actor;
    token.flags = { pf2e: { troop: { id: troopId, linked: false } } };
    return token;
  });
  Object.defineProperty(c, "tokens", { get: () => [tokens[0], ...tokens], configurable: true });
  const actors = tokens.map((t) => t.actor);
  for (const a of actors) a.otherSegments = actors.filter((x) => x !== a);
  return tokens;
}
