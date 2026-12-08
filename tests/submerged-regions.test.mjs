// #1201: submerged Regions -- decision, reconcile, hooks.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  submergedAt, breathesAir, planSubmersion, reconcileSubmersion, registerSubmergedHooks,
} from "../scripts/submerged-regions.mjs";
import { createRemainingAir } from "../scripts/save-outcome-effects.mjs";

const MODULE = "pf2e-dungeon-crawl";
const zones = (...flags) => ({ zones: flags.map((submerged) => ({ kind: "water", submerged })) });
const airEffect = (submerged) => ({ id: "air", flags: { [MODULE]: { saveOutcome: { kind: "remainingAir", ...(submerged ? { submerged: true } : {}) } } } });

function actorOf({ effects = [], traits = [], items = [], immunities = [] } = {}) {
  return {
    name: "Seoni", traits: new Set(traits), items, itemTypes: { effect: effects },
    system: { attributes: { immunities } },
  };
}
function tokenOf(actor, over = {}) {
  return { id: "t1", name: "Seoni", actor, parent: { id: "s1" }, x: 0, y: 0, ...over };
}
function depsOf(over = {}) {
  return {
    isActiveGm: () => true,
    pointOf: () => ({ x: 50, y: 50, elevation: 0 }),
    terrainAt: () => zones(true),
    createAir: vi.fn(async () => ({ created: true, rounds: 7 })),
    restoreAir: vi.fn(async () => ({ restored: true })),
    announce: vi.fn(async () => {}),
    tokensOf: () => [],
    ...over,
  };
}

describe("submergedAt", () => {
  it("is true when any zone is submerged, false otherwise or on error", () => {
    expect(submergedAt({}, {}, { terrainAt: () => zones(false, true) })).toBe(true);
    expect(submergedAt({}, {}, { terrainAt: () => zones(false) })).toBe(false);
    expect(submergedAt({}, {}, { terrainAt: () => ({ zones: [] }) })).toBe(false);
    expect(submergedAt({}, {}, { terrainAt: () => { throw new Error("x"); } })).toBe(false);
  });
});

describe("breathesAir", () => {
  it("is true for a plain creature, false for aquatic, amphibious, no-breath and suffocation-immune", () => {
    expect(breathesAir(actorOf())).toBe(true);
    expect(breathesAir(actorOf({ traits: ["aquatic"] }))).toBe(false);
    expect(breathesAir(actorOf({ traits: ["amphibious"] }))).toBe(false);
    expect(breathesAir({ ...actorOf(), traits: undefined, system: { traits: { value: ["aquatic"] }, attributes: { immunities: [] } } })).toBe(false);
    expect(breathesAir(actorOf({ items: [{ slug: "no-breath" }] }))).toBe(false);
    expect(breathesAir(actorOf({ immunities: [{ type: "suffocation" }] }))).toBe(false);
  });
});

describe("planSubmersion", () => {
  it.each([
    [{ inside: true, breathes: true, hasAir: false, hasRegionAir: false }, "start"],
    [{ inside: true, breathes: false, hasAir: false, hasRegionAir: false }, null],
    [{ inside: true, breathes: true, hasAir: true, hasRegionAir: false }, null],
    [{ inside: true, breathes: true, hasAir: true, hasRegionAir: true }, null],
    [{ inside: false, breathes: true, hasAir: true, hasRegionAir: true }, "stop"],
    [{ inside: false, breathes: true, hasAir: true, hasRegionAir: false }, null],
    [{ inside: false, breathes: true, hasAir: false, hasRegionAir: false }, null],
    [{ inside: null, breathes: true, hasAir: true, hasRegionAir: true }, null],
  ])("%j -> %s", (input, expected) => {
    expect(planSubmersion(input)).toBe(expected);
  });
});

describe("reconcileSubmersion", () => {
  it("entering starts air once and announces; a second call with air present does nothing", async () => {
    const deps = depsOf();
    const actor = actorOf();
    expect(await reconcileSubmersion(tokenOf(actor), deps)).toBe("start");
    expect(deps.createAir).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    actor.itemTypes.effect.push(airEffect(true));
    expect(await reconcileSubmersion(tokenOf(actor), deps)).toBeNull();
    expect(deps.createAir).toHaveBeenCalledTimes(1);
  });

  it("leaving with Region-flagged air restores it and announces; an unflagged (Drown) effect is untouched", async () => {
    const deps = depsOf({ terrainAt: () => zones(false) });
    expect(await reconcileSubmersion(tokenOf(actorOf({ effects: [airEffect(true)] })), deps)).toBe("stop");
    expect(deps.restoreAir).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    const drown = depsOf({ terrainAt: () => zones(false) });
    expect(await reconcileSubmersion(tokenOf(actorOf({ effects: [airEffect(false)] })), drown)).toBeNull();
    expect(drown.restoreAir).not.toHaveBeenCalled();
  });

  it("a Drown effect is also left alone on entering", async () => {
    const deps = depsOf();
    expect(await reconcileSubmersion(tokenOf(actorOf({ effects: [airEffect(false)] })), deps)).toBeNull();
    expect(deps.createAir).not.toHaveBeenCalled();
  });

  it("exempt creatures never start", async () => {
    const deps = depsOf();
    expect(await reconcileSubmersion(tokenOf(actorOf({ traits: ["aquatic"] })), deps)).toBeNull();
    expect(await reconcileSubmersion(tokenOf(actorOf({ items: [{ slug: "no-breath" }] })), deps)).toBeNull();
    expect(deps.createAir).not.toHaveBeenCalled();
  });

  it("does nothing off the active GM client or for a token without actor or scene", async () => {
    const off = depsOf({ isActiveGm: () => false });
    expect(await reconcileSubmersion(tokenOf(actorOf()), off)).toBeNull();
    expect(off.createAir).not.toHaveBeenCalled();
    const deps = depsOf();
    expect(await reconcileSubmersion(tokenOf(null), deps)).toBeNull();
    expect(await reconcileSubmersion(tokenOf(actorOf(), { parent: null }), deps)).toBeNull();
  });

  it("an unreadable terrain result changes nothing, in either direction", async () => {
    const boom = () => { throw new Error("region"); };
    const a = depsOf({ terrainAt: boom });
    expect(await reconcileSubmersion(tokenOf(actorOf()), a)).toBeNull();
    expect(a.createAir).not.toHaveBeenCalled();
    const b = depsOf({ terrainAt: boom });
    expect(await reconcileSubmersion(tokenOf(actorOf({ effects: [airEffect(true)] })), b)).toBeNull();
    expect(b.restoreAir).not.toHaveBeenCalled();
  });

  it("overlapping Regions: leaving one while still in the other keeps the air", async () => {
    const deps = depsOf({ terrainAt: () => zones(true) });
    expect(await reconcileSubmersion(tokenOf(actorOf({ effects: [airEffect(true)] })), deps)).toBeNull();
    expect(deps.restoreAir).not.toHaveBeenCalled();
  });

  it("never throws: a failing createAir is logged", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = depsOf({ createAir: vi.fn(async () => { throw new Error("no pack"); }) });
    expect(await reconcileSubmersion(tokenOf(actorOf()), deps)).toBeNull();
    expect(console.error).toHaveBeenCalled();
  });
});

describe("createRemainingAir", () => {
  beforeEach(() => {
    const doc = { toObject: () => ({ _id: "x", system: {}, flags: {} }) };
    globalThis.game = { packs: { get: () => ({ index: { find: () => ({ _id: "x" }) }, getDocument: async () => doc }) } };
  });
  const actor = (effects = [], conMod = 2) => ({
    abilities: { con: { mod: conMod } }, itemTypes: { effect: effects, feat: [] }, items: [],
    createEmbeddedDocuments: vi.fn(async () => []),
  });

  it("creates the effect with the counter at 5 + Con and the submerged flag", async () => {
    const a = actor();
    expect(await createRemainingAir(a, { submerged: true })).toEqual({ created: true, rounds: 7 });
    const [, [source]] = a.createEmbeddedDocuments.mock.calls[0];
    expect(source.system.badge).toMatchObject({ type: "counter", value: 7, max: 7 });
    expect(source.flags[MODULE].saveOutcome).toEqual({ kind: "remainingAir", whileGrabbed: false, submerged: true });
  });

  it("omits the submerged flag by default and refuses when air is already tracked", async () => {
    const a = actor();
    await createRemainingAir(a);
    expect(a.createEmbeddedDocuments.mock.calls[0][1][0].flags[MODULE].saveOutcome).toEqual({ kind: "remainingAir", whileGrabbed: false });
    const b = actor([airEffect(false)]);
    expect(await createRemainingAir(b, { submerged: true })).toEqual({ created: false, reason: "already holding its breath" });
    expect(b.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe("registerSubmergedHooks", () => {
  function setup(over = {}) {
    const handlers = {};
    const hooks = { on: (name, fn) => { handlers[name] = fn; } };
    const timers = [];
    const setTimer = (fn) => { timers.push(fn); return timers.length; };
    const cleared = new Set();
    const clearTimer = (id) => cleared.add(id);
    const deps = depsOf(over);
    registerSubmergedHooks(deps, { hooks, setTimer, clearTimer, settleMs: 400 });
    const flush = async () => { for (const [i, fn] of timers.entries()) if (!cleared.has(i + 1)) await fn(); timers.length = 0; cleared.clear(); };
    return { handlers, deps, timers, flush };
  }

  it("registers the token and Region hooks", () => {
    const { handlers } = setup();
    for (const n of ["createToken", "updateToken", "createRegion", "updateRegion", "deleteRegion", "createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"]) {
      expect(handlers[n]).toBeTypeOf("function");
    }
  });

  it("a non-position token update schedules nothing", () => {
    const { handlers, timers } = setup();
    handlers.updateToken(tokenOf(actorOf()), { hidden: true });
    expect(timers).toHaveLength(0);
  });

  it("three rapid position writes reconcile once, at the settled position", async () => {
    const position = { x: 0, elevation: 0 };
    const terrainAt = vi.fn((_s, p) => zones(p.x > 100));
    const { handlers, flush, deps } = setup({ pointOf: () => ({ x: position.x, y: 0, elevation: 0 }), terrainAt });
    const token = tokenOf(actorOf());
    for (const x of [50, 150, 20]) {
      position.x = x;
      handlers.updateToken(token, { x });
    }
    await flush();
    // the path crossed the submerged Region (x=150) but ended outside: no air left behind
    expect(terrainAt).toHaveBeenCalledTimes(1);
    expect(deps.createAir).not.toHaveBeenCalled();
  });

  it("createToken reconciles", async () => {
    const { handlers, flush, deps } = setup();
    handlers.createToken(tokenOf(actorOf()));
    await flush();
    expect(deps.createAir).toHaveBeenCalledTimes(1);
  });

  it("every Region and behavior hook reconciles each token of the scene once, even when two fire together", async () => {
    const a = tokenOf(actorOf(), { id: "a" });
    const b = tokenOf(actorOf(), { id: "b" });
    const scene = { id: "s1" };
    const { handlers, flush, deps } = setup({ tokensOf: () => [a, b] });
    handlers.createRegion({ parent: scene });
    handlers.updateRegionBehavior({ documentName: "RegionBehavior", parent: { parent: scene } });
    await flush();
    expect(deps.createAir).toHaveBeenCalledTimes(2);
  });

  it("deleteRegion stops Region-flagged air for a token no longer inside", async () => {
    const holder = tokenOf(actorOf({ effects: [airEffect(true)] }));
    const { handlers, flush, deps } = setup({ terrainAt: () => zones(), tokensOf: () => [holder] });
    handlers.deleteRegion({ parent: { id: "s1" } });
    await flush();
    expect(deps.restoreAir).toHaveBeenCalledTimes(1);
  });

  it("a throwing reconcile is caught and the other tokens still run", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = tokenOf(actorOf(), { id: "bad" });
    Object.defineProperty(bad, "actor", { get() { throw new Error("boom"); } });
    const good = tokenOf(actorOf(), { id: "good" });
    const { handlers, flush, deps } = setup({ tokensOf: () => [bad, good] });
    handlers.createRegion({ parent: { id: "s1" } });
    await flush();
    expect(deps.createAir).toHaveBeenCalledTimes(1);
  });
});
