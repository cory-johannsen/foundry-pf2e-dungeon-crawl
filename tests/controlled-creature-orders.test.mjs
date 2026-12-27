import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { thrallCandidateFilter } from "../scripts/controlled-creature.mjs";
import { withThrallOrders, thrallOrdersDeps, endRefusedThrallTurn } from "../scripts/controlled-creature-turn.mjs";
import { combatant, combatOf, M } from "./helpers/controlled-fixture.mjs";
import { readCombatSource } from "./helpers/combat-source.mjs";

// #3291: a thrall refuses every OBVIOUSLY self-destructive candidate (movement into hazard terrain, a damaging area on itself);
// when nothing else is left it does not act. Candidate shapes are the real ones agent-candidates.mjs builds.
const rec = (over = {}) => ({ controllerId: "S", key: "dominate", kind: "unlimited", startRound: 1, startTurn: 0, resave: null, conditionAdded: true, armed: false, ...over });
let roundNo = 300;
const world = (shape = "collection") => {
  const S = combatant("S", { disposition: -1 });
  const T = combatant("T", { disposition: 1 });
  const P = combatant("P", { disposition: 1 });
  const combat = combatOf([S, T, P], { round: (roundNo += 1), shape });
  T.flags[M].controlled = rec();
  return { S, T, P, combat };
};
const END = { id: "endTurn", type: "endTurn", cost: 0, summary: "End turn" };
const ids = (l) => l.map((c) => c.id);
const LAVA = { gx: 3, gy: 3 };
const FLOOR = { gx: 1, gy: 1 };
const moveDeps = { destinationOf: (c) => (c.into === "lava" ? LAVA : FLOOR), isHazardCell: (cell) => cell.gx === 3 };

// the real movement candidates: a stride (posture), the module's take-off stride, and an NPC movement ability (`npcMove`)
const stride = (id, into) => ({ id, type: "stride", posture: "approach", targetId: "P", cost: 1, into });
const takeoff = (into) => ({ id: "fly:takeoff", type: "stride", posture: "takeoff", targetId: null, cost: 1, into });
const npcMove = (id, into, kind = "stride") => ({ id, type: "npcMove", kind, itemId: "i1", slug: "dash", name: "Dash", posture: "approach", targetId: "P", cost: 1, into });

describe("thrallCandidateFilter: movement into hazard terrain, every movement candidate type", () => {
  const cases = [
    ["stride", (id, into) => stride(id, into)],
    ["the take-off stride", (id, into) => ({ ...takeoff(into), id })],
    ["npcMove (stride kind)", (id, into) => npcMove(id, into)],
    ["npcMove (trample kind)", (id, into) => npcMove(id, into, "trample")],
    ["npcMove (teleport kind)", (id, into) => npcMove(id, into, "teleport")],
  ];
  for (const [name, make] of cases) {
    it(`${name}: a candidate ending in lava is dropped, one ending on plain floor is kept`, () => {
      const { T, combat } = world();
      const out = thrallCandidateFilter(combat, T, [make("lava", "lava"), make("floor", "floor"), END], moveDeps);
      expect(ids(out)).toEqual(["floor", "endTurn"]);
    });
  }
  it("the same holds on a plain-Array combatants list", () => {
    const { T, combat } = world("array");
    expect(ids(thrallCandidateFilter(combat, T, [stride("lava", "lava"), END], moveDeps))).toEqual([]);
  });
});

describe("thrallCandidateFilter: a damaging area that covers the thrall's own cell", () => {
  const dmg = { damageTypes: ["fire"] };
  const areas = [
    ["castArea (burst)", { id: "castArea:fireball:opponent:P", type: "castArea", centerType: "opponent", centerId: "P", affectedIds: ["S"], ...dmg }],
    ["castAreaTier", { id: "castAreaTier:wm:self", type: "castAreaTier", centerType: "self", centerId: null, affectedIds: ["S"], ...dmg }],
    ["castAutoHitAreaTier", { id: "castAutoHitAreaTier:x:opponent:P", type: "castAutoHitAreaTier", centerType: "opponent", centerId: "P", affectedIds: ["S"], ...dmg }],
    ["breathWeapon (cone / line)", { id: "breathWeapon:b:self", type: "breathWeapon", centerType: "self", centerId: null, affectedIds: ["S"], damageFormula: "6d6", damageType: "fire" }],
  ];
  for (const [name, area] of areas) {
    it(`${name}: dropped when the area covers the thrall, kept when it does not`, () => {
      const { T, combat } = world();
      const deps = { areaCoversCell: vi.fn((c) => c.id === area.id) };
      const other = { ...area, id: `${area.id}:elsewhere` };
      const out = thrallCandidateFilter(combat, T, [area, other, END], { ...deps, thrallCell: () => ({ gx: 0, gy: 0 }) });
      expect(ids(out)).toEqual([other.id, "endTurn"]);
      expect(deps.areaCoversCell).toHaveBeenCalledWith(area, { gx: 0, gy: 0 });
    });
  }
  it("a non-damaging area (a buff) that covers the thrall is kept", () => {
    const { T, combat } = world();
    const buff = { id: "castArea:bless:self", type: "castArea", centerType: "self", centerId: null, affectedIds: [], affectedAllyIds: ["T"] };
    const out = thrallCandidateFilter(combat, T, [buff, END], { areaCoversCell: () => true, thrallCell: () => ({ gx: 0, gy: 0 }) });
    expect(ids(out)).toEqual(["castArea:bless:self", "endTurn"]);
  });
  it("without a way to place the area the candidate is kept", () => {
    const { T, combat } = world();
    const a = { id: "castArea:f", type: "castArea", damageTypes: ["fire"] };
    expect(ids(thrallCandidateFilter(combat, T, [a, END], {}))).toEqual(["castArea:f", "endTurn"]);
  });
});

describe("thrallCandidateFilter: Seek, controls and the empty list", () => {
  const seek = { id: "seek", type: "seek", cost: 1, summary: "Seek (X)" };
  it("Seek (no movement, no area) is never dropped; a Seek that carried a move would face the move test", () => {
    const { T, combat } = world();
    expect(ids(thrallCandidateFilter(combat, T, [seek, END], { ...moveDeps, areaCoversCell: () => true }))).toEqual(["seek", "endTurn"]);
    const movingSeek = { ...seek, type: "stride", into: "lava" }; // the module's Seek has no move: this only pins the move test
    expect(ids(thrallCandidateFilter(combat, T, [movingSeek, END], moveDeps))).toEqual([]);
  });
  it("a creature that is not a thrall gets its list back (the same array); a throwing dep keeps the candidate", () => {
    const { S, T, combat } = world();
    const list = [stride("lava", "lava"), END];
    expect(thrallCandidateFilter(combat, S, list, moveDeps)).toBe(list);
    const boom = { destinationOf: () => { throw new Error("x"); }, isHazardCell: () => true, areaCoversCell: () => { throw new Error("y"); }, thrallCell: () => ({ gx: 0, gy: 0 }) };
    const area = { id: "castArea:f", type: "castArea", damageTypes: ["fire"] };
    expect(ids(thrallCandidateFilter(combat, T, [stride("s", "lava"), area, END], boom))).toEqual(["s", "castArea:f", "endTurn"]);
  });
  it("every candidate dropped (only End Turn left after a refusal) gives [], never a fallback to another action", () => {
    const { T, combat } = world();
    expect(thrallCandidateFilter(combat, T, [stride("lava", "lava"), END], moveDeps)).toEqual([]);
    expect(thrallCandidateFilter(combat, T, [stride("lava", "lava")], moveDeps)).toEqual([]);
  });
  it("a list with nothing dropped is returned as is, even when only End Turn is left", () => {
    const { T, combat } = world();
    expect(ids(thrallCandidateFilter(combat, T, [END], moveDeps))).toEqual(["endTurn"]);
  });
  it("a safe candidate beside the refused ones keeps the turn going", () => {
    const { T, combat } = world();
    const strike = { id: "strike:fist:P", type: "strike", targetId: "P" };
    expect(ids(thrallCandidateFilter(combat, T, [stride("lava", "lava"), strike, END], moveDeps))).toEqual(["strike:fist:P", "endTurn"]);
  });
});

describe("thrallOrdersDeps / withThrallOrders: the adapter's area test and the refusal", () => {
  const items = (map) => ({ get: (id) => map[id] ?? null });
  const spell = (type, value) => ({ system: { area: { type, value }, description: { value: "" } } });
  const setup = (itemMap, covered) => {
    const { T, P, combat } = world();
    combat.scene = { grid: { size: 100, distance: 5 } };
    T.token.width = 1; T.token.height = 1;
    T.actor.items = items(itemMap);
    const shapeAt = vi.fn((_c, center, o) => (covered ? [{ token: { id: T.token.id }, center, o }] : []));
    const deps = thrallOrdersDeps(combat, T, { terrainContext: () => null, creaturesInShapeAt: shapeAt, parseBreath: () => ({ areaType: "cone", distanceFeet: 30 }) });
    return { T, P, combat, deps, shapeAt };
  };
  it("a burst centred on an opponent is tested with creaturesInShapeAt at that opponent's token and the spell's own radius", () => {
    const { P, T, deps, shapeAt } = setup({ sp1: spell("burst", 20) }, true);
    const cand = { id: "castArea:f:opponent:P", type: "castArea", spellId: "sp1", centerType: "opponent", centerId: "P", damageTypes: ["fire"] };
    expect(deps.areaCoversCell(cand, deps.thrallCell(T))).toBe(true);
    expect(shapeAt.mock.calls[0][1]).toBe(P.token);
    expect(shapeAt.mock.calls[0][2]).toMatchObject({ feet: 20, shape: "burst" });
  });
  it("an emanation, cone or line from the thrall never covers its own square; a burst that does not reach it is not covering", () => {
    const { T, deps } = setup({ sp2: spell("emanation", 30), sp1: spell("burst", 20) }, true);
    expect(deps.areaCoversCell({ type: "castArea", spellId: "sp2", centerType: "self", centerId: null }, deps.thrallCell(T))).toBe(false);
    expect(deps.areaCoversCell({ type: "breathWeapon", itemId: "b1", centerType: "self", centerId: null }, deps.thrallCell(T))).toBe(false);
    const none = setup({ sp1: spell("burst", 20) }, false);
    expect(none.deps.areaCoversCell({ type: "castArea", spellId: "sp1", centerType: "opponent", centerId: "P" }, none.deps.thrallCell(none.T))).toBe(false);
  });
  it("only a burst can cover the thrall: an emanation or cone is refused as a cover even with an opponent centre, and a burst centred on the thrall is not covering", () => {
    const { T, deps, shapeAt } = setup({ sp2: spell("emanation", 30), sp1: spell("burst", 20), sp3: spell("cone", 30) }, true);
    expect(deps.areaCoversCell({ type: "castArea", spellId: "sp2", centerType: "opponent", centerId: "P" }, deps.thrallCell(T))).toBe(false);
    expect(deps.areaCoversCell({ type: "castArea", spellId: "sp3", centerType: "opponent", centerId: "P" }, deps.thrallCell(T))).toBe(false);
    expect(deps.areaCoversCell({ type: "castArea", spellId: "sp1", centerType: "self", centerId: null }, deps.thrallCell(T))).toBe(false);
    expect(shapeAt).not.toHaveBeenCalled();
  });
  it("a teleport movement ability has no walked route: no destination is planned for it", () => {
    const { T, combat } = world();
    combat.scene = { grid: { size: 100, distance: 5 } };
    const walk = vi.fn(() => ({ status: "ok", waypoint: { steps: [{ gx: 2, gy: 0 }] } }));
    const deps = thrallOrdersDeps(combat, T, { planPostureWalk: walk, terrainContext: () => null, moverSpeedsOf: () => ({ land: 30 }) });
    expect(deps.destinationOf(npcMove("t", "x", "teleport"))).toBeNull();
    expect(walk).not.toHaveBeenCalled();
    expect(deps.destinationOf(npcMove("s", "x", "stride"))).toEqual({ gx: 2, gy: 0 });
  });
  it("an unknown item, a missing center or a throwing lookup is not covering", () => {
    const { T, deps } = setup({}, true);
    expect(deps.areaCoversCell({ type: "castArea", spellId: "nope", centerType: "opponent", centerId: "P" }, deps.thrallCell(T))).toBe(false);
    expect(deps.areaCoversCell({ type: "castArea", spellId: "sp1", centerType: "opponent", centerId: "ghost" }, deps.thrallCell(T))).toBe(false);
  });
  it("withThrallOrders returns [] for a thrall whose every offer is refused, the list itself for a creature that is not a thrall", () => {
    const { S, T, combat } = world();
    combat.scene = { grid: { size: 100, distance: 5 } };
    const area = { id: "castArea:f", type: "castArea", spellId: "sp1", centerType: "opponent", centerId: "S", damageTypes: ["fire"] };
    const plain = [END];
    expect(withThrallOrders(plain, combat, S)).toBe(plain);
    expect(withThrallOrders(plain, combat, T)).toBe(plain); // nothing dropped: End Turn alone is not a refusal
    T.actor.items = { get: () => spell("burst", 20) };
    // the real creaturesInShapeAt: S's token (the burst's centre) shares the thrall's square in this fixture, so the burst catches it
    expect(withThrallOrders([area, END], combat, T)).toEqual([]);
    S.token.x = 2000; // far outside a 20-ft burst: the same offer is kept
    expect(ids(withThrallOrders([area, END], combat, T))).toEqual(["castArea:f", "endTurn"]);
  });
});

describe("endRefusedThrallTurn: one card, then the turn ends through the end-turn path", () => {
  it("posts '<thrall> refuses an obviously self-destructive order and does not act' once per turn and ends the turn", async () => {
    const { T, combat } = world();
    const post = vi.fn(async () => {});
    const endTurn = vi.fn(async () => {});
    expect(await endRefusedThrallTurn(combat, T, { post, endTurn })).toBe(true);
    expect(await endRefusedThrallTurn(combat, T, { post, endTurn })).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatch(/<strong>T<\/strong> refuses an obviously self-destructive order and does not act/);
    expect(endTurn).toHaveBeenCalledWith(combat, T);
  });
  it("is false (and does nothing) for a creature that is not a thrall", async () => {
    const { S, combat } = world();
    const post = vi.fn();
    const endTurn = vi.fn();
    expect(await endRefusedThrallTurn(combat, S, { post, endTurn })).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(endTurn).not.toHaveBeenCalled();
  });
  it("a failing card does not keep the turn from ending", async () => {
    const { T, combat } = world();
    const endTurn = vi.fn(async () => {});
    expect(await endRefusedThrallTurn(combat, T, { post: async () => { throw new Error("chat down"); }, endTurn })).toBe(true);
    expect(endTurn).toHaveBeenCalledTimes(1);
  });
  it("dungeon-combat.mjs calls it from the decision loop when the offer is empty (a call line only)", () => {
    const src = readCombatSource();
    expect(src).toMatch(/endRefusedThrallTurn\(combat, combatant\)/);
  });
});
