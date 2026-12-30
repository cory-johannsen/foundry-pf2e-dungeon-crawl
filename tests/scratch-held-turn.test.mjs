// #4192: module.api.readHeldTurn: what a dancing AI creature did at the start of its held turn, read-only. Live shapes: scene.getFlag reads the module flags, a flag store behind
// getFlag on the actor holds the forced-action record (spent.strides), a token has x/y in pixels, scene.grid has size and distance. Made-up names.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { readHeldTurn } from "../scripts/scratch-held-turn.mjs";
import { assertScratchHazardTurn } from "../scripts/scratch-hazard-turn.mjs";

const M = "pf2e-dungeon-crawl";
const sceneOf = ({ flags = { holdAi: true }, name = "zz-scratch held", tiles = [], tokens = [] } = {}) => ({ id: "S1", name, grid: { size: 100, distance: 5 }, getFlag: (m, k) => (m === M ? flags[k] : undefined), flags: { [M]: flags }, tiles, tokens });
const record = (over = {}) => ({ source: "htok", count: 2, kind: "stride", fraction: 0.5, spent: { stamp: "c1:2:1", spent: 2, used: 2, strides: [{ result: "moved", from: { x: 0, y: 0 }, to: { x: 200, y: 0 } }, { result: "moved", from: { x: 200, y: 0 }, to: { x: 300, y: 400 } }] }, ...over });
function actorOf(rec) {
  return { id: "a1", name: "Dancer", getFlag: (m, k) => (m === M && k === "forcedActions" ? rec : undefined), setFlag: vi.fn(), update: vi.fn(), unsetFlag: vi.fn(), createEmbeddedDocuments: vi.fn() };
}
function world({ rec = record(), scene = sceneOf(), extra = [] } = {}) {
  const actor = actorOf(rec);
  const current = { id: "cm1", name: "Dancer", actor };
  const combat = { id: "c1", round: 2, turn: 1, scene, combatant: current, combatants: { contents: [current, ...extra] }, setFlag: vi.fn(), update: vi.fn() };
  globalThis.ChatMessage = { create: vi.fn() };
  const deps = { isGm: () => true, getCombat: (id) => (id === "c1" ? combat : undefined), getTurnState: vi.fn(() => ({ actionsRemaining: 1 })), getPending: vi.fn(async () => ({ candidates: [{ type: "strike", slug: "claw", targetId: "t1" }, { kind: "stride", targetId: null }] })) };
  return { actor, combat, deps, current };
}

describe("guards (each throws before any dep or record is read)", () => {
  const untouched = (w) => { expect(w.deps.getTurnState).not.toHaveBeenCalled(); expect(w.deps.getPending).not.toHaveBeenCalled(); };
  it("a non-GM", async () => {
    const w = world(); w.deps.isGm = () => false;
    const getCombat = vi.fn(w.deps.getCombat); w.deps.getCombat = getCombat;
    await expect(readHeldTurn("c1", undefined, {}, w.deps)).rejects.toThrow(/GM only/);
    expect(getCombat).not.toHaveBeenCalled();
  });
  it("an unknown combat", async () => {
    const w = world();
    await expect(readHeldTurn("nope", undefined, {}, w.deps)).rejects.toThrow(/no combat/);
    untouched(w);
  });
  it("a scene not flagged holdAi", async () => {
    const w = world({ scene: sceneOf({ flags: {} }) });
    await expect(readHeldTurn("c1", undefined, {}, w.deps)).rejects.toThrow(/not flagged holdAi/);
    untouched(w);
  });
  it("a scene not named zz", async () => {
    const w = world({ scene: sceneOf({ name: "Some Dungeon" }) });
    await expect(readHeldTurn("c1", undefined, {}, w.deps)).rejects.toThrow(/not named "zz/);
    untouched(w);
  });
  it("a real-play scene (an encounter scene flag)", async () => {
    const w = world({ scene: sceneOf({ flags: { holdAi: true, encounterScene: true } }) });
    await expect(readHeldTurn("c1", undefined, {}, w.deps)).rejects.toThrow(/real-play scene/);
    untouched(w);
  });
  it("the includePending opt-in is refused on a real-play combat, a non-held scene and a non-zz scene, and builds nothing", async () => {
    for (const scene of [sceneOf({ flags: { holdAi: true, encounterScene: true } }), sceneOf({ flags: {} }), sceneOf({ name: "Some Dungeon" })]) {
      const w = world({ scene });
      await expect(readHeldTurn("c1", undefined, { includePending: true }, w.deps)).rejects.toThrow(/holdAi:/);
      untouched(w);
    }
    const w = world(); w.deps.isGm = () => false;
    await expect(readHeldTurn("c1", undefined, { includePending: true }, w.deps)).rejects.toThrow(/GM only/);
    untouched(w);
  });
  it("an unknown combatant id", async () => {
    const w = world();
    await expect(readHeldTurn("c1", "ghost", {}, w.deps)).rejects.toThrow(/no combatant/);
    untouched(w);
  });
  it("a built-room tile alone is allowed on a held zz scene", async () => {
    const w = world({ scene: sceneOf({ tiles: [{ getFlag: (m, k) => (m === M && k === "dungeonRoomBuilt" ? true : undefined) }] }) });
    await expect(readHeldTurn("c1", undefined, {}, w.deps)).resolves.toMatchObject({ ok: true });
  });
});

describe("the read", () => {
  it("an AI creature, count 2, 3 available: forced, two strides with feet, actions left; no pending by default", async () => {
    const w = world();
    const r = await readHeldTurn("c1", undefined, {}, w.deps);
    expect(r).toEqual({
      ok: true, combatant: { id: "cm1", name: "Dancer" }, round: 2, turn: 1,
      forced: { count: 2, fraction: 0.5, spentStamp: "c1:2:1", spent: 2, used: 2 },
      strides: [{ result: "moved", from: { x: 0, y: 0 }, to: { x: 200, y: 0 }, feet: 10 }, { result: "moved", from: { x: 200, y: 0 }, to: { x: 300, y: 400 }, feet: 20 }],
      actionsRemaining: 1,
    });
    expect(w.deps.getPending).not.toHaveBeenCalled();
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
  it("includePending adds the planned candidates, read in the same call", async () => {
    const w = world();
    const r = await readHeldTurn("c1", undefined, { includePending: true }, w.deps);
    expect(r.pending).toEqual({ candidateCount: 2, candidates: [{ type: "strike", slug: "claw", targetId: "t1" }, { type: "stride", slug: null, targetId: null }] });
    expect(w.deps.getPending).toHaveBeenCalledTimes(1);
  });
  it("a capped count (3 of 2 available) shows spent 2 and two strides", async () => {
    const rec = record({ count: 3, spent: { stamp: "c1:2:1", spent: 2, used: 3, strides: record().spent.strides } });
    const r = await readHeldTurn("c1", undefined, {}, world({ rec }).deps);
    expect(r.forced).toMatchObject({ count: 3, spent: 2 });
    expect(r.strides).toHaveLength(2);
  });
  it("no-opponent and no-land-speed have feet 0; a missing position gives null feet", async () => {
    const rec = record({ spent: { stamp: "s", spent: 3, used: 3, strides: [{ result: "no-opponent", from: { x: 0, y: 0 }, to: { x: 0, y: 0 } }, { result: "no-land-speed", from: null, to: null }, { result: "moved", from: null, to: null }] } });
    const r = await readHeldTurn("c1", undefined, {}, world({ rec }).deps);
    expect(r.strides.map((s) => s.feet)).toEqual([0, 0, null]);
  });
  it("a non-dancing creature: forced null, strides empty", async () => {
    const r = await readHeldTurn("c1", undefined, {}, world({ rec: null }).deps);
    expect(r.forced).toBeNull();
    expect(r.strides).toEqual([]);
  });
  it("a player character's record: spent 0 and no strides", async () => {
    const rec = record({ spent: { stamp: "c1:2:1", spent: 0, used: 0 } });
    const r = await readHeldTurn("c1", undefined, {}, world({ rec }).deps);
    expect(r.forced).toMatchObject({ spent: 0, used: 0 });
    expect(r.strides).toEqual([]);
  });
  it("a record with no spent entry yet (turn not reached): spent 0, stamp null", async () => {
    const r = await readHeldTurn("c1", undefined, {}, world({ rec: { source: "h", count: 2, kind: "stride", fraction: 0.5 } }).deps);
    expect(r.forced).toEqual({ count: 2, fraction: 0.5, spentStamp: null, spent: 0, used: 0 });
  });
  it("combatantId selects another combatant", async () => {
    const other = { id: "cm2", name: "Other", actor: actorOf(null) };
    const w = world({ extra: [other] });
    const r = await readHeldTurn("c1", "cm2", {}, w.deps);
    expect(r.combatant.id).toBe("cm2");
    expect(r.forced).toBeNull();
    expect(w.deps.getTurnState).toHaveBeenCalledWith(w.combat, "cm2");
  });
  it("READ-ONLY: no flag, update, create, chat or turn-state write", async () => {
    const w = world();
    await readHeldTurn("c1", undefined, {}, w.deps);
    for (const f of [w.actor.setFlag, w.actor.update, w.actor.unsetFlag, w.actor.createEmbeddedDocuments, w.combat.setFlag, w.combat.update, globalThis.ChatMessage.create]) expect(f).not.toHaveBeenCalled();
  });
});

describe("the shared guard keeps the hazard runner's refusals", () => {
  const hazard = { id: "h", name: "Trap", actor: { type: "hazard" } };
  it("the same messages as before", () => {
    expect(() => assertScratchHazardTurn({ scene: sceneOf({ flags: {} }) }, hazard)).toThrow('holdAi: scene "zz-scratch held" is not flagged holdAi; refusing to run a hazard turn, nothing run');
    expect(() => assertScratchHazardTurn({ scene: sceneOf({ flags: { holdAi: true, encounterScene: true } }) }, hazard)).toThrow(/real-play scene.*refusing to run a hazard turn, nothing run/);
    expect(() => assertScratchHazardTurn({ scene: sceneOf({ name: "Plain" }) }, hazard)).not.toThrow(); // the hazard runner never required the zz name alone
    expect(() => assertScratchHazardTurn({ scene: sceneOf() }, { id: "c", name: "Orc", actor: { type: "npc" } })).toThrow(/is not a hazard combatant; refusing to run a hazard turn, nothing run/);
  });
});

describe("module.mjs wiring (source pin)", () => {
  it("api.readHeldTurn sits beside runHazardTurn and hands over the core's turn state and pending turn", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/import \{ readHeldTurn \} from "\.\/scratch-held-turn\.mjs";/);
    expect(src).toMatch(/runHazardTurn: \(combatId, opts\) => runHazardTurn\(combatId, opts\),\n(?:\s*\/\/[^\n]*\n)?\s*readHeldTurn: \(combatId, combatantId, opts\) => readHeldTurn\(combatId, combatantId, opts, \{ getTurnState: getAgentTurnState, getPending: \(combat\) => getPendingAgentTurn\(combat\) \}\),/);
  });
});
