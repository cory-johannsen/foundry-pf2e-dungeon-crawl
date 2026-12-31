// #4459: testing.getForcedRoute(combatId, combatantId): a read-only view of the route store, guarded exactly like forceRoute (GM only, a held zz scratch combat, a combatant of it that is not a
// character, Party member or player-owned actor), so the ops-verifier can read the store before and after a turn change and after a deleteCombat. It writes nothing.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createForcedRouteApi } from "../scripts/scratch-forced-route-api.mjs";
import { routeFor, setRoute, clearRoutesOfCombat, noteForcedRouteTurn } from "../scripts/scratch-forced-route.mjs";

const coll = (items) => ({ contents: items });
const npc = { id: "cb-npc", name: "zz npc", actor: { type: "npc", hasPlayerOwner: false } };
const pc = { id: "cb-pc", name: "zz pc", actor: { type: "character", hasPlayerOwner: true } };
function mk(over = {}) {
  const combat = { id: "c1", scene: { name: "zz-scratch run", flags: {} }, combatants: coll([npc, pc]), combatant: npc };
  const deps = { isGM: () => true, getCombat: (id) => (id === "c1" ? combat : null), assertHeld: vi.fn(() => {}), isPlayerActor: (c) => c.actor.type === "character" || c.actor.hasPlayerOwner === true, ...(over.deps ?? {}) };
  return { api: createForcedRouteApi(deps), deps, combat };
}
const CELLS = [{ col: 2, row: 1 }, { col: 3, row: 1 }];
beforeEach(() => clearRoutesOfCombat("c1"));

describe("getForcedRoute", () => {
  it("none stored: cells null", () => {
    const { api } = mk();
    expect(api.getForcedRoute("c1", "cb-npc")).toEqual({ ok: true, combatantId: "cb-npc", cells: null });
  });
  it("returns the stored route as { col, row } cells (the shape forceRoute took), as a COPY", () => {
    const { api } = mk();
    api.forceRoute("c1", "cb-npc", CELLS);
    const got = api.getForcedRoute("c1", "cb-npc");
    expect(got).toEqual({ ok: true, combatantId: "cb-npc", cells: CELLS });
    got.cells[0].col = 99;
    expect(routeFor("c1", "cb-npc")[0].gx).toBe(2);
  });
  it("reads null after clearForcedRoute, after the mover's turn ends (the lifetime hook) and after the combat's routes are cleared", () => {
    const { api, combat } = mk();
    api.forceRoute("c1", "cb-npc", CELLS);
    api.clearForcedRoute("c1", "cb-npc");
    expect(api.getForcedRoute("c1", "cb-npc").cells).toBeNull();
    api.forceRoute("c1", "cb-npc", CELLS);
    noteForcedRouteTurn(combat); // the mover's turn: seen
    expect(api.getForcedRoute("c1", "cb-npc").cells).toEqual(CELLS);
    noteForcedRouteTurn({ ...combat, combatant: pc }); // someone else's turn after it: dropped
    expect(api.getForcedRoute("c1", "cb-npc").cells).toBeNull();
    api.forceRoute("c1", "cb-npc", CELLS);
    clearRoutesOfCombat("c1");
    expect(api.getForcedRoute("c1", "cb-npc").cells).toBeNull();
  });
  it("is read-only: it neither stores nor marks the route seen", () => {
    const { api, combat } = mk();
    api.getForcedRoute("c1", "cb-npc");
    expect(routeFor("c1", "cb-npc")).toBeNull();
    setRoute("c1", "cb-npc", [{ gx: 1, gy: 1 }]);
    api.getForcedRoute("c1", "cb-npc");
    noteForcedRouteTurn({ ...combat, combatant: pc }); // never seen as the mover's turn: a read did not mark it
    expect(routeFor("c1", "cb-npc")).not.toBeNull();
  });
  const cases = [
    ["not the GM", { deps: { isGM: () => false } }, "c1", "cb-npc", /GM/],
    ["no such combat", {}, "nope", "cb-npc", /no combat "nope"/],
    ["the scene guard throwing", { deps: { assertHeld: () => { throw new Error("holdAi: scene is not flagged holdAi; refusing to read a forced route, nothing run"); } } }, "c1", "cb-npc", /holdAi/],
    ["a combatant not in the combat", {}, "c1", "ghost", /not in that combat/],
    ["a character / player-owned actor", {}, "c1", "cb-pc", /character, Party member or player-owned/],
  ];
  it.each(cases)("refuses: %s", (_n, over, combatId, combatantId, re) => {
    const { api } = mk(over);
    setRoute("c1", "cb-npc", [{ gx: 1, gy: 1 }]);
    expect(() => api.getForcedRoute(combatId, combatantId)).toThrow(re);
    expect(() => api.getForcedRoute(combatId, combatantId)).toThrow(/refusing to read a forced route|no combat|GM/);
  });
  it("passes its own verb to the scene guard", () => {
    const { api, deps } = mk();
    api.getForcedRoute("c1", "cb-npc");
    expect(deps.assertHeld).toHaveBeenCalledWith(expect.anything(), "read a forced route", { requireZz: true });
  });
});
