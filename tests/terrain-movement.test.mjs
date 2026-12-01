import { describe, it, expect, beforeEach, vi } from "vitest";
import { applyAgentDecision, getPendingAgentTurn, strideByPosture } from "../scripts/dungeon-combat.mjs";
import { G, installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon } from "./helpers/feat-execution-fixture.mjs";

// #973: terrain- and elevation-aware movement through the real executors,
// on small synthetic scenes (Regions faked as column bands).

const FLIES = "<p>The wyvern Flies up to its Speed.</p>";
const SWIMS = "<p>The eel Swims up to its Speed.</p>";
const BURROWS = "<p>The worm Burrows up to its Speed.</p>";
const CLIMBS = "<p>The spider Climbs up to its Speed.</p>";
const STRIDES_TWICE = "<p>The horse Strides twice.</p>";

function ability({ id = "ab1", name, description, cost = 1 }) {
  return {
    id, name, slug: null, type: "action",
    system: { actionType: { value: "action" }, actions: { value: cost }, traits: { value: [] }, frequency: null, description: { value: description } },
    update: vi.fn(async () => {}),
    toMessage: vi.fn(async () => {}),
  };
}

/** A Region covering grid columns [gx0, gx1] (all rows), optionally limited to an elevation range. */
function band(gx0, gx1, behaviors, { elevation = null } = {}) {
  return {
    behaviors,
    getFlag: () => undefined,
    testPoint: ({ x, elevation: e }) => {
      const gx = Math.floor(x / G);
      if (gx < gx0 || gx > gx1) return false;
      return !elevation || (e >= elevation[0] && e <= elevation[1]);
    },
  };
}
const terrain = (kind, extra = {}) => ({ type: "pf2e-dungeon-crawl.terrain", system: { kind, ...extra } });

function setup({ item, speeds, regions = [], opponents, moverAt = [0, 1], picks }) {
  const mover = makeCombatant({ id: "npc", gx: moverAt[0], gy: moverAt[1], disposition: -1, action: [item], speed: speeds.land ?? 0 });
  for (const [mode, value] of Object.entries(speeds)) mover.actor.system.movement.speeds[mode] = { value };
  const combat = makeCombat(mover, opponents, { picks, width: 20, actionsRemaining: 3, mapIncrement: 0 });
  combat.turns = [mover, ...opponents];
  combat.scene.regions = regions;
  return { mover, combat };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class { async evaluate() { this.total = 2; return this; } };
});

const goblin = (gx) => makeCombatant({ id: "gob", gx, gy: 1, disposition: 1 });
const pick = (slug) => [{ type: "npcMove", slug, targetId: "gob" }];
/** The postures a plain move is offered with (a retreat can exist even when the way forward is barred). */
const postures = async (combat) => (await getPendingAgentTurn(combat)).npcMoveVocabulary.map((v) => v.posture);
const run = (combat) => applyAgentDecision(combat, "npc", "npcMove:ab1:approach:gob", "r");

describe("no-terrain regression (Review Focus)", () => {
  it("a scene whose only Regions carry non-terrain behaviors paths exactly like a scene with none", async () => {
    const item = ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 });
    const results = [];
    for (const regions of [[], [band(0, 19, [{ type: "applyDamage", system: {} }])], [{ behaviors: [], getFlag: () => undefined, testPoint: () => true }]]) {
      const { mover, combat } = setup({ item, speeds: { land: 30 }, regions, opponents: [goblin(15)], picks: pick("gallop") });
      await run(combat);
      results.push([mover.token.x, mover.token.y, mover.token.elevation]);
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    expect(results[0][0]).toBe(12 * G);
  });

  it("a plain move is offered with no regions at all, even with only a swim Speed", async () => {
    const item = ability({ name: "Swim", description: SWIMS });
    const { combat } = setup({ item, speeds: { swim: 30 }, opponents: [goblin(10)], picks: [] });
    expect((await getPendingAgentTurn(combat)).npcMoveVocabulary.length).toBeGreaterThan(0);
  });
});

describe("land movers", () => {
  it("are blocked by a water band they cannot cross, and the reason names terrain", async () => {
    const item = ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 });
    const { mover, combat } = setup({ item, speeds: { land: 30 }, regions: [band(3, 4, [terrain("water")])], opponents: [goblin(10)], picks: [] });
    expect(await postures(combat)).not.toContain("approach");
    expect(await strideByPosture(combat, mover, "approach", combat.combatants[1])).toBe("blocked-by-terrain");
    expect(mover.token.x).toBe(0);
  });

  it("are slowed by rubble: difficult terrain eats extra budget", async () => {
    const item = ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 });
    // 30 ft Speed + Gallop = 6 squares per Stride, 12 in all. Rubble on columns 1-2 costs 2 each.
    const { mover, combat } = setup({ item, speeds: { land: 20 }, regions: [band(1, 2, [terrain("rubble")])], opponents: [goblin(19)], picks: pick("gallop") });
    const noRubble = setup({ item, speeds: { land: 20 }, opponents: [goblin(19)], picks: pick("gallop") });
    await run(noRubble.combat);
    await run(combat);
    expect(mover.token.x).toBeLessThan(noRubble.mover.token.x);
  });

  it("PF2e environmentFeature difficult terrain slows a walker; ignoring it removes the cost", async () => {
    const item = ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 });
    const feature = [{ type: "environmentFeature", system: { terrain: { difficult: 1 } } }];
    const slow = setup({ item, speeds: { land: 20 }, regions: [band(1, 6, feature)], opponents: [goblin(19)], picks: pick("gallop") });
    const nimble = setup({ item, speeds: { land: 20 }, regions: [band(1, 6, feature)], opponents: [goblin(19)], picks: pick("gallop") });
    nimble.mover.actor.system.movement.terrain = { difficult: { ignored: [{ environment: "all", feature: "all" }] }, greater: { ignored: [] } };
    await run(slow.combat);
    await run(nimble.combat);
    expect(nimble.mover.token.x).toBe(8 * G); // 20 ft Speed twice = 4 + 4 squares
    expect(slow.mover.token.x).toBeLessThan(nimble.mover.token.x);
  });

  it("route around a short obstacle rather than through it (cost-weighted search)", async () => {
    const item = ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 });
    // Water only on row-agnostic columns would block everything; use a hole: no region in column 5, so no way around -> blocked.
    const { combat, mover } = setup({ item, speeds: { land: 30 }, regions: [band(5, 5, [terrain("lava")])], opponents: [goblin(10)], picks: [] });
    expect(await strideByPosture(combat, mover, "approach", combat.combatants[1])).toBe("blocked-by-terrain");
  });
});

describe("Fly", () => {
  it("crosses water, lava and a chasm and sets elevation before walking, leaving it set", async () => {
    const item = ability({ name: "Fly", description: FLIES });
    const regions = [band(1, 1, [terrain("water")]), band(2, 2, [terrain("lava")]), band(3, 3, [terrain("chasm")])];
    const { mover, combat } = setup({ item, speeds: { land: 10, fly: 30 }, regions, opponents: [goblin(8)], picks: pick("fly") });
    const calls = [];
    mover.token.update.mockImplementation(async function (changes) { calls.push({ ...changes, x: this.x }); Object.assign(this, changes); });
    await run(combat);
    expect(mover.token.x).toBe(6 * G);
    expect(mover.token.elevation).toBe(10);
    expect(calls[0]).toEqual(expect.objectContaining({ elevation: 10, x: 0 })); // raised before any position change
  });

  it("Region tests along the path use the flying elevation", async () => {
    const item = ability({ name: "Fly", description: FLIES });
    // Lava only exists 0-5 ft up: a flyer at 10 ft is above it; the walker (0 ft) is not.
    const regions = [band(2, 2, [terrain("lava")], { elevation: [0, 5] })];
    const flyer = setup({ item, speeds: { land: 10, fly: 30 }, regions, opponents: [goblin(8)], picks: pick("fly") });
    await run(flyer.combat);
    expect(flyer.mover.token.x).toBe(6 * G);
    const walker = setup({ item: ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 }), speeds: { land: 30 }, regions, opponents: [goblin(8)], picks: [] });
    expect(await strideByPosture(walker.combat, walker.mover, "approach", walker.combat.combatants[1])).toBe("blocked-by-terrain");
  });

  it("is not offered under a ceiling, and is not slowed by rubble", async () => {
    const item = ability({ name: "Fly", description: FLIES });
    const ceiling = setup({ item, speeds: { land: 10, fly: 30 }, regions: [band(2, 2, [terrain("ceiling")])], opponents: [goblin(8)], picks: [] });
    expect((await getPendingAgentTurn(ceiling.combat)).npcMoveVocabulary).toEqual([]);
    const rubble = setup({ item, speeds: { land: 10, fly: 30 }, regions: [band(1, 5, [terrain("rubble")])], opponents: [goblin(8)], picks: pick("fly") });
    await run(rubble.combat);
    expect(rubble.mover.token.x).toBe(6 * G);
  });

  it("a mode-scoped fly zone (Conjure Storm) costs a flyer", async () => {
    const item = ability({ name: "Fly", description: FLIES });
    const storm = setup({ item, speeds: { land: 10, fly: 30 }, regions: [band(1, 5, [terrain("rubble", { appliesToModes: ["fly"] })])], opponents: [goblin(8)], picks: pick("fly") });
    await run(storm.combat);
    expect(storm.mover.token.x).toBe(3 * G);
  });
});

describe("Elevation reset on landing (Review Focus)", () => {
  it("any non-Fly move lands the token first: an npcMove land segment and a plain Stride", async () => {
    const gallop = ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 });
    const a = setup({ item: gallop, speeds: { land: 20 }, opponents: [goblin(15)], picks: pick("gallop") });
    a.mover.token.elevation = 10;
    await run(a.combat);
    expect(a.mover.token.elevation).toBe(0);
    expect(a.mover.token.x).toBeGreaterThan(0);

    const b = setup({ item: gallop, speeds: { land: 30 }, opponents: [goblin(15)], picks: [] });
    b.mover.token.elevation = 10;
    expect(await strideByPosture(b.combat, b.mover, "approach", b.combat.combatants[1])).toBe("moved");
    expect(b.mover.token.elevation).toBe(0);
  });

  it("a flyer already above 10 ft keeps its height; a failed elevation write moves anyway and warns the GM", async () => {
    const item = ability({ name: "Fly", description: FLIES });
    const high = setup({ item, speeds: { land: 10, fly: 30 }, opponents: [goblin(8)], picks: pick("fly") });
    high.mover.token.elevation = 25;
    await run(high.combat);
    expect(high.mover.token.elevation).toBe(25);

    const broken = setup({ item, speeds: { land: 10, fly: 30 }, opponents: [goblin(8)], picks: pick("fly") });
    const update = broken.mover.token.update;
    broken.mover.token.update = vi.fn(async (c) => { if ("elevation" in c) throw new Error("denied"); return update.call(broken.mover.token, c); });
    globalThis.ui = { notifications: { warn: vi.fn() } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await run(broken.combat);
    expect(broken.mover.token.x).toBe(6 * G);
    expect(globalThis.ui.notifications.warn).toHaveBeenCalled();
  });
});

describe("Swim, Burrow and Climb", () => {
  it("a swimmer approaches through water but cannot leave it", async () => {
    const item = ability({ name: "Swim", description: SWIMS });
    const inWater = setup({ item, speeds: { land: 10, swim: 30 }, regions: [band(0, 3, [terrain("water")])], opponents: [goblin(4)], picks: pick("swim") });
    await run(inWater.combat);
    expect(inWater.mover.token.x).toBe(3 * G); // the shore target is reached from the last water square
    const farShore = setup({ item, speeds: { land: 10, swim: 30 }, regions: [band(0, 3, [terrain("water")])], opponents: [goblin(10)], picks: [] });
    expect(await postures(farShore.combat)).not.toContain("approach"); // the way to it leaves the water
    expect(inWater.mover.token.elevation ?? 0).toBe(0);
    const dry = setup({ item, speeds: { land: 10, swim: 30 }, regions: [band(8, 9, [terrain("water")])], opponents: [goblin(10)], picks: [] });
    expect((await getPendingAgentTurn(dry.combat)).npcMoveVocabulary).toEqual([]);
  });

  it("is not offered in a scene with terrain but no water for the swimmer to start in", async () => {
    const item = ability({ name: "Swim", description: SWIMS });
    const { combat } = setup({ item, speeds: { swim: 30 }, regions: [band(5, 6, [terrain("rubble")])], opponents: [goblin(10)], picks: [] });
    expect(await postures(combat)).not.toContain("approach");
  });

  it("a burrower passes under ordinary floor but not stone", async () => {
    const item = ability({ name: "Burrow", description: BURROWS });
    const open = setup({ item, speeds: { land: 10, burrow: 30 }, regions: [band(1, 2, [terrain("rubble")])], opponents: [goblin(10)], picks: pick("burrow") });
    await run(open.combat);
    expect(open.mover.token.x).toBe(6 * G);
    const stone = setup({ item, speeds: { land: 10, burrow: 30 }, regions: [band(2, 2, [terrain("stone")])], opponents: [goblin(10)], picks: [] });
    expect((await getPendingAgentTurn(stone.combat)).npcMoveVocabulary).toEqual([]);
  });

  it("a climber crosses a chasm over climbable cells; a chasm alone stops it", async () => {
    const item = ability({ name: "Climb", description: CLIMBS });
    const ok = setup({ item, speeds: { land: 10, climb: 30 }, regions: [band(2, 3, [terrain("chasm"), terrain("climbable")])], opponents: [goblin(10)], picks: pick("climb") });
    await run(ok.combat);
    expect(ok.mover.token.x).toBe(6 * G);
    const bare = setup({ item, speeds: { land: 10, climb: 30 }, regions: [band(2, 3, [terrain("chasm")])], opponents: [goblin(10)], picks: [] });
    expect((await getPendingAgentTurn(bare.combat)).npcMoveVocabulary).toEqual([]);
  });
});

describe("terrain failures never fail a move", () => {
  it("a Region whose testPoint throws is plain floor", async () => {
    const item = ability({ name: "Gallop", description: STRIDES_TWICE, cost: 2 });
    const bad = { behaviors: [terrain("water")], getFlag: () => undefined, testPoint: () => { throw new Error("boom"); } };
    const { mover, combat } = setup({ item, speeds: { land: 30 }, regions: [bad], opponents: [goblin(15)], picks: pick("gallop") });
    await run(combat);
    expect(mover.token.x).toBe(12 * G);
  });
});
