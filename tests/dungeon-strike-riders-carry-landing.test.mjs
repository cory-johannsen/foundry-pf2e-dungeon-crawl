// tests/dungeon-strike-riders-carry-landing.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { recordGrab, clearGrab, setGrabCarry, setCarryFallApplier, setCarryLandingApplier } from "../scripts/dungeon-strike-riders.mjs";

// #2220: landing rules in settleCarry, driven through the real release (clearGrab): water shortens the fall
// by 20 ft (pf2e Falling), and a creature on the landing square is landed on (DC 15 Reflex).

function combatant(id, { elevation = 0, x = 300, y = 200, defeated = false, conditions = [], width = 1, height = 1 } = {}) {
  const actor = { uuid: `Actor.${id}`, conditions: conditions.map((slug) => ({ slug })), decreaseCondition: vi.fn(async () => {}) };
  const token = { id: `t-${id}`, x, y, width, height, elevation, update: vi.fn(async function (d) { Object.assign(this, d); }) };
  return { id, name: id, isDefeated: defeated, actor, token };
}
class FakeCollection extends Map { constructor(items) { super(items.map((i) => [i.id, i])); } [Symbol.iterator]() { return this.values(); } }

/** Live shape: Region `behaviors` is an EmbeddedCollection (`.contents`), behavior `system.kind`. */
const waterRegion = (inside = () => true) => ({ behaviors: { contents: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "water" } }] }, testPoint: inside });
const lavaRegion = () => ({ behaviors: [{ type: "pf2e-dungeon-crawl.terrain", system: { kind: "lava" } }], testPoint: () => true });

let whispers, flags;
beforeEach(() => {
  setCarryFallApplier(null);
  setCarryLandingApplier(null);
  whispers = [];
  flags = {};
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async (m) => { whispers.push(m.content); }), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function aloft({ altitude = 30, regions, others = [], collection = true, noScene = false } = {}) {
  const roc = combatant("roc", { conditions: ["encumbered"], x: 900, y: 900 });
  const pc = combatant("pc", { conditions: ["grabbed"], elevation: altitude });
  const all = [roc, pc, ...others];
  const combat = {
    round: 2,
    combatants: collection ? new FakeCollection(all) : all,
    scene: noScene ? undefined : { grid: { size: 100 }, regions: { contents: regions ?? [] } },
    getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
  await recordGrab(combat, roc, pc, { limb: "Talon" });
  await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
  return { roc, pc, combat };
}

describe("water softens the fall (#2220)", () => {
  it("a 30 ft drop over water is treated as 10 ft: 5 damage and Prone", async () => {
    const { combat } = await aloft({ regions: [waterRegion()] });
    const fallApplier = vi.fn(async () => {});
    setCarryFallApplier(fallApplier);
    await clearGrab(combat, "roc");
    expect(fallApplier).toHaveBeenCalledTimes(1);
    expect(fallApplier.mock.calls[0][2]).toMatchObject({ damage: 5, damageType: "bludgeoning", prone: true });
    expect(whispers.join("")).toContain("soft landing: water, fall reduced by 20 ft");
  });

  it("a 15 ft drop over water does no damage and no Prone", async () => {
    const { combat, pc } = await aloft({ altitude: 15, regions: [waterRegion()] });
    const fallApplier = vi.fn(async () => {});
    setCarryFallApplier(fallApplier);
    await clearGrab(combat, "roc");
    expect(fallApplier).not.toHaveBeenCalled();
    expect(pc.token.elevation).toBe(0);
    expect(whispers.join("")).toContain("soft landing: water");
    expect(whispers.join("")).toContain("no damage");
  });

  it("a landing outside the water Region, over another kind, or over no Region is the plain #1868 fall", async () => {
    for (const regions of [[waterRegion(() => false)], [lavaRegion()], []]) {
      const { combat } = await aloft({ regions });
      const fallApplier = vi.fn(async () => {});
      setCarryFallApplier(fallApplier);
      await clearGrab(combat, "roc");
      expect(fallApplier.mock.calls[0][2]).toMatchObject({ damage: 15, prone: true });
      expect(whispers.join("")).not.toContain("soft landing");
      whispers.length = 0;
    }
  });

  it("a scene with no readable Regions falls back to the unreduced fall", async () => {
    const { combat } = await aloft({ noScene: true });
    const fallApplier = vi.fn(async () => {});
    setCarryFallApplier(fallApplier);
    await clearGrab(combat, "roc");
    expect(fallApplier.mock.calls[0][2]).toMatchObject({ damage: 15 });
  });

  it("reads the terrain at the restore elevation, not the carried one", async () => {
    const testPoint = vi.fn(() => true);
    const { combat } = await aloft({ regions: [waterRegion(testPoint)] });
    setCarryFallApplier(async () => {});
    await clearGrab(combat, "roc");
    expect(testPoint).toHaveBeenCalledWith({ x: 350, y: 250, elevation: 0 });
  });
});

describe("landing on a creature (#2220)", () => {
  it("passes the occupant and the faller's computed fall to the landing applier, after the faller's own fall", async () => {
    const gob = combatant("gob");
    const { combat, pc } = await aloft({ others: [gob] });
    const order = [];
    setCarryFallApplier(async () => { order.push("fall"); });
    const landing = vi.fn(async () => { order.push("landing"); });
    setCarryLandingApplier(landing);
    await clearGrab(combat, "roc");
    expect(order).toEqual(["fall", "landing"]);
    const [c, faller, occupant, fall] = landing.mock.calls[0];
    expect(c).toBe(combat);
    expect(faller).toBe(pc);
    expect(occupant).toBe(gob);
    expect(fall).toMatchObject({ damage: 15 });
  });

  it("uses the soft-landing-reduced damage (30 ft over water: 5)", async () => {
    const gob = combatant("gob");
    const { combat } = await aloft({ others: [gob], regions: [waterRegion()] });
    setCarryFallApplier(async () => {});
    const landing = vi.fn(async () => {});
    setCarryLandingApplier(landing);
    await clearGrab(combat, "roc");
    expect(landing.mock.calls[0][3]).toMatchObject({ damage: 5 });
  });

  it("nobody is landed on: no occupant, another elevation, defeated, another square, or a zero-damage fall", async () => {
    const cases = [
      { others: [] },
      { others: [combatant("up", { elevation: 10 })] },
      { others: [combatant("dead", { defeated: true })] },
      { others: [combatant("away", { x: 700 })] },
      { others: [combatant("gob")], altitude: 15, regions: [waterRegion()] },
    ];
    for (const c of cases) {
      const { combat } = await aloft(c);
      setCarryFallApplier(async () => {});
      const landing = vi.fn(async () => {});
      setCarryLandingApplier(landing);
      await clearGrab(combat, "roc");
      expect(landing).not.toHaveBeenCalled();
    }
  });

  it("works with combatants as a plain array too", async () => {
    const { combat } = await aloft({ others: [combatant("gob")], collection: false });
    setCarryFallApplier(async () => {});
    const landing = vi.fn(async () => {});
    setCarryLandingApplier(landing);
    await clearGrab(combat, "roc");
    expect(landing).toHaveBeenCalledTimes(1);
  });

  it("a throwing landing applier is logged, the GM is told to resolve by hand, and the release stands", async () => {
    const { combat, roc, pc } = await aloft({ others: [combatant("gob")] });
    setCarryFallApplier(async () => {});
    setCarryLandingApplier(async () => { throw new Error("boom"); });
    await clearGrab(combat, "roc");
    expect(whispers.join("")).toContain("gob");
    expect(whispers.join("")).toContain("resolve by hand");
    expect(pc.token.elevation).toBe(0);
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
  });

  it("with no landing applier registered the GM gets a resolve-by-hand note naming the occupant", async () => {
    const { combat } = await aloft({ others: [combatant("gob")] });
    setCarryFallApplier(async () => {});
    await clearGrab(combat, "roc");
    expect(whispers.join("")).toContain("gob");
    expect(whispers.join("")).toContain("resolve by hand");
  });

  it("a failed faller fall does not stop the occupant being handled", async () => {
    const { combat } = await aloft({ others: [combatant("gob")] });
    setCarryFallApplier(async () => { throw new Error("boom"); });
    const landing = vi.fn(async () => {});
    setCarryLandingApplier(landing);
    await clearGrab(combat, "roc");
    expect(landing).toHaveBeenCalledTimes(1);
  });
});

describe("with Cat Fall (#2592 seam) (#2220)", () => {
  const data = checkPf2eDataDir();
  const pack = data.missing ? null : (requirePf2eDataDir(), JSON.parse(readFileSync(`${data.packsDir}/feats/skill/level-1/cat-fall.json`, "utf8")));
  // Live shape: prepared feat with a `slug` getter, Collection items, prepared skills.acrobatics.rank.
  class PairCollection extends Map { [Symbol.iterator]() { return this.values(); } }
  const catActor = (rank) => ({ items: new PairCollection([["f", { ...structuredClone(pack), slug: "cat-fall", system: { ...structuredClone(pack.system), slug: null } }]]), skills: { acrobatics: { rank } } });

  it.skipIf(data.missing)("the water reduction adds to Cat Fall's: trained (10) + water (20) turns 40 ft into 10 ft", async () => {
    const { combat, pc } = await aloft({ altitude: 40, regions: [waterRegion()] });
    Object.assign(pc.actor, catActor(1));
    const fallApplier = vi.fn(async () => {});
    setCarryFallApplier(fallApplier);
    await clearGrab(combat, "roc");
    expect(fallApplier.mock.calls[0][2]).toMatchObject({ damage: 5 });
  });

  it.skipIf(data.missing)("a legendary Acrobat lands on its feet over water too and lands on nobody", async () => {
    const { combat, pc } = await aloft({ altitude: 60, regions: [waterRegion()], others: [combatant("gob")] });
    Object.assign(pc.actor, catActor(4));
    const fallApplier = vi.fn(async () => {});
    setCarryFallApplier(fallApplier);
    const landing = vi.fn(async () => {});
    setCarryLandingApplier(landing);
    await clearGrab(combat, "roc");
    expect(fallApplier).not.toHaveBeenCalled();
    expect(landing).not.toHaveBeenCalled();
  });
});
