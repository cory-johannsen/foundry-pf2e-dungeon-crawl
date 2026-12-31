/**
 * #4459: TEST/VERIFICATION hooks `module.api.testing.forceRoute(combatId, combatantId, cells)`, `clearForcedRoute(combatId, combatantId)` and the read-only `getForcedRoute(combatId, combatantId)` -> `cells` or null (GM only, scratch only).
 * `forceRoute` stores a route (1 to 12 `{ col, row }` cells, the canvas-origin squares of the footprint's top-left, as #4417's) that the mover's next planned move walks
 * through the real planner seam (scratch-forced-route.mjs) and the real executor. Every guard runs before anything is stored and a refusal throws "holdAi: ... refusing ...,
 * nothing run": the active GM, the combat exists, a held `zz` scene (`assertHeld`), the combatant belongs to the combat and is not a character, Party member or player-owned
 * actor (`isPlayerActor`), and the cells are valid. One route per combatant (a second call replaces it; a bad second call leaves the first intact).
 *
 * The guards are INJECTED (`deps`), so this file imports only the store and module.mjs, which owns the scratch imports, builds it. Imported by module.mjs only, never `dungeon-combat.mjs` (#2388).
 */
import { setRoute, clearRoute, routeFor } from "./scratch-forced-route.mjs";

export const MAX_ROUTE_CELLS = 12;

const refuse = (verb, why) => new Error(`holdAi: ${why}; refusing to ${verb}, nothing run`);
const listOf = (c) => Array.from(c?.contents ?? c ?? []);

/** `deps` = { assertHeld(combat, verb, { requireZz }), isPlayerActor(combatant, combat), getCombat(id), isGM() }. */
export function createForcedRouteApi(deps = {}) {
  function guard(combatId, combatantId, verb) {
    if (!deps.isGM?.()) throw refuse(verb, "it is GM only");
    const combat = deps.getCombat?.(combatId);
    if (!combat) throw refuse(verb, `there is no combat "${String(combatId)}"`);
    deps.assertHeld(combat, verb, { requireZz: true });
    const combatant = listOf(combat.combatants).find((c) => c?.id === combatantId);
    if (!combatant) throw refuse(verb, `combatant "${String(combatantId)}" is not in that combat`);
    if (deps.isPlayerActor(combatant, combat)) throw refuse(verb, `"${combatant.name ?? combatantId}" is a character, Party member or player-owned actor`);
    return { combat, combatant };
  }
  return {
    forceRoute(combatId, combatantId, cells) {
      const { combat } = guard(combatId, combatantId, "force a route");
      const ok = Array.isArray(cells) && cells.length >= 1 && cells.length <= MAX_ROUTE_CELLS
        && cells.every((c) => Number.isInteger(c?.col) && Number.isInteger(c?.row) && c.col >= 0 && c.row >= 0);
      if (!ok) throw refuse("force a route", `cells must be 1 to ${MAX_ROUTE_CELLS} entries of { col, row } with whole numbers of at least 0 (got ${JSON.stringify(cells ?? null)})`);
      setRoute(combatId, combatantId, cells.map((c) => ({ gx: c.col, gy: c.row })), { seen: combat.combatant?.id === combatantId }); // #4459: set during its own turn: it ends with that turn
      return { ok: true, combatantId, cells: cells.map((c) => ({ col: c.col, row: c.row })) };
    },
    /** A read-only view of the store (the mover's turn change and the combat's deletion drop a route): `{ ok, combatantId, cells: [{ col, row }, ...] | null }`, a copy. Guarded like the others; writes nothing. */
    getForcedRoute(combatId, combatantId) {
      guard(combatId, combatantId, "read a forced route");
      const cells = routeFor(combatId, combatantId);
      return { ok: true, combatantId, cells: cells ? cells.map((c) => ({ col: c.gx, row: c.gy })) : null };
    },
    clearForcedRoute(combatId, combatantId) {
      guard(combatId, combatantId, "clear a forced route");
      return { ok: true, cleared: clearRoute(combatId, combatantId) };
    },
  };
}
