// #4459: the guarded hooks. Live shapes: a combat with `combatants` a Collection-like (`contents`), a combatant { id, name, actor }, an actor with `type` and `hasPlayerOwner`; the guards are injected.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createForcedRouteApi, MAX_ROUTE_CELLS } from "../scripts/scratch-forced-route-api.mjs";
import { routeFor, clearRoutesOfCombat } from "../scripts/scratch-forced-route.mjs";
import { assertScratchHeldCombat } from "../scripts/scratch-hazard-turn.mjs";

const coll = (items) => ({ contents: items });
const npc = { id: "cb-npc", name: "zz npc", actor: { type: "npc", hasPlayerOwner: false } };
const pc = { id: "cb-pc", name: "zz pc", actor: { type: "character", hasPlayerOwner: true } };
function mk(over = {}) {
  const combat = { id: "c1", scene: { name: "zz-scratch run", flags: {} }, combatants: coll([npc, pc]), ...(over.combat ?? {}) };
  const deps = {
    isGM: () => true,
    getCombat: (id) => (id === "c1" ? combat : null),
    assertHeld: vi.fn(() => {}),
    isPlayerActor: (c) => c.actor.type === "character" || c.actor.hasPlayerOwner === true,
    ...(over.deps ?? {}),
  };
  return { api: createForcedRouteApi(deps), deps, combat };
}
const CELLS = [{ col: 2, row: 1 }, { col: 3, row: 1 }];

beforeEach(() => clearRoutesOfCombat("c1"));

describe("forceRoute guards: each refusal throws 'holdAi: ... refusing ..., nothing run' and stores nothing", () => {
  const cases = [
    ["not the GM", { deps: { isGM: () => false } }, "c1", "cb-npc", CELLS, /GM/],
    ["no such combat", {}, "nope", "cb-npc", CELLS, /no combat "nope"/],
    ["the scene guard throwing", { deps: { assertHeld: () => { throw new Error("holdAi: scene is not flagged holdAi; refusing to force a route, nothing run"); } } }, "c1", "cb-npc", CELLS, /holdAi/],
    ["a combatant not in the combat", {}, "c1", "ghost", CELLS, /not in that combat/],
    ["a character / player-owned mover", {}, "c1", "cb-pc", CELLS, /character, Party member or player-owned/],
    ["cells not an array", {}, "c1", "cb-npc", "2,1", /cells must be/],
    ["no cells", {}, "c1", "cb-npc", [], /cells must be/],
    [`more than ${MAX_ROUTE_CELLS} cells`, {}, "c1", "cb-npc", Array.from({ length: MAX_ROUTE_CELLS + 1 }, (_, i) => ({ col: i, row: 0 })), /cells must be/],
    ["a non-integer", {}, "c1", "cb-npc", [{ col: 1.5, row: 1 }], /cells must be/],
    ["a negative", {}, "c1", "cb-npc", [{ col: -1, row: 1 }], /cells must be/],
    ["a missing row", {}, "c1", "cb-npc", [{ col: 1 }], /cells must be/],
    ["a string number", {}, "c1", "cb-npc", [{ col: "1", row: 1 }], /cells must be/],
  ];
  it.each(cases)("%s", (_n, over, combatId, combatantId, cells, re) => {
    const { api } = mk(over);
    expect(() => api.forceRoute(combatId, combatantId, cells)).toThrow(re);
    expect(() => api.forceRoute(combatId, combatantId, cells)).toThrow(/nothing run|no combat|GM/);
    expect(routeFor("c1", "cb-npc")).toBeNull();
  });
  it("the scene guard is asked with requireZz, for the verb", () => {
    const { api, deps, combat } = mk();
    api.forceRoute("c1", "cb-npc", CELLS);
    expect(deps.assertHeld).toHaveBeenCalledWith(combat, "force a route", { requireZz: true });
  });
  it("the real scene guard refuses a scene that is not flagged holdAi and one not named zz", () => {
    const real = mk({ deps: { assertHeld: assertScratchHeldCombat }, combat: { scene: { name: "zz-scratch", getFlag: () => undefined, flags: {} } } });
    expect(() => real.api.forceRoute("c1", "cb-npc", CELLS)).toThrow(/holdAi/);
    expect(routeFor("c1", "cb-npc")).toBeNull();
  });
});

describe("forceRoute stores and replaces", () => {
  it("a valid call returns { ok, combatantId, cells } and stores { gx: col, gy: row }", () => {
    const { api } = mk();
    expect(api.forceRoute("c1", "cb-npc", CELLS)).toEqual({ ok: true, combatantId: "cb-npc", cells: CELLS });
    expect(routeFor("c1", "cb-npc")).toEqual([{ gx: 2, gy: 1 }, { gx: 3, gy: 1 }]);
  });
  it("the maximum length is accepted", () => {
    const { api } = mk();
    const cells = Array.from({ length: MAX_ROUTE_CELLS }, (_, i) => ({ col: i, row: 0 }));
    expect(api.forceRoute("c1", "cb-npc", cells).cells).toHaveLength(MAX_ROUTE_CELLS);
  });
  it("a second call replaces the first; a bad second call leaves the first intact", () => {
    const { api } = mk();
    api.forceRoute("c1", "cb-npc", CELLS);
    api.forceRoute("c1", "cb-npc", [{ col: 5, row: 5 }]);
    expect(routeFor("c1", "cb-npc")).toEqual([{ gx: 5, gy: 5 }]);
    expect(() => api.forceRoute("c1", "cb-npc", [{ col: -1, row: 0 }])).toThrow();
    expect(routeFor("c1", "cb-npc")).toEqual([{ gx: 5, gy: 5 }]);
  });
  it("the stored copy is not the caller's array", () => {
    const { api } = mk();
    const cells = [{ col: 2, row: 1 }];
    api.forceRoute("c1", "cb-npc", cells);
    cells[0].col = 9;
    expect(routeFor("c1", "cb-npc")).toEqual([{ gx: 2, gy: 1 }]);
  });
});

describe("clearForcedRoute", () => {
  it("reports cleared true then false; guarded the same way", () => {
    const { api } = mk();
    api.forceRoute("c1", "cb-npc", CELLS);
    expect(api.clearForcedRoute("c1", "cb-npc")).toEqual({ ok: true, cleared: true });
    expect(api.clearForcedRoute("c1", "cb-npc")).toEqual({ ok: true, cleared: false });
    api.forceRoute("c1", "cb-npc", CELLS);
    expect(() => mk({ deps: { isGM: () => false } }).api.clearForcedRoute("c1", "cb-npc")).toThrow(/GM/);
    expect(() => api.clearForcedRoute("c1", "cb-pc")).toThrow(/player-owned/);
    expect(() => api.clearForcedRoute("nope", "cb-npc")).toThrow(/no combat/);
    expect(routeFor("c1", "cb-npc")).not.toBeNull();
  });
});
