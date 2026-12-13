// tests/cat-fall-callers.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolveForcedMoveHazards, fallPhrase } from "../scripts/area-move.mjs";
import { catFallReduction } from "../scripts/cat-fall.mjs";
import { recordGrab, clearGrab, setGrabCarry, setCarryFallApplier } from "../scripts/dungeon-strike-riders.mjs";

// #2592: both fall call sites pass the faller's Cat Fall reduction and name it in the note.
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const pack = JSON.parse(readFileSync(`${PACKS}/feats/skill/level-1/cat-fall.json`, "utf8"));

class FakeCollection extends Map {
  [Symbol.iterator]() { return this.values(); }
}
/** Live shape: prepared feat (`slug` getter), Collection `items`, prepared `skills.acrobatics.rank`. */
const liveFeat = () => ({ ...structuredClone(pack), slug: "cat-fall", system: { ...structuredClone(pack.system), slug: null } });
const catActor = (rank) => ({ items: new FakeCollection([["f", liveFeat()]]), skills: { acrobatics: { rank } } });
/** Plain shape: pack item in an array. */
const plainCatActor = (rank) => ({ items: [structuredClone(pack)], skills: { acrobatics: { rank } } });
const noFeatActor = () => ({ items: new FakeCollection(), skills: { acrobatics: { rank: 4 } } });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("fallPhrase", () => {
  it("is the plain phrase without an adjustment or when nothing would have hurt anyway", () => {
    expect(fallPhrase(20)).toBe("falls 20 ft");
    expect(fallPhrase(20, { reduction: 0, landsOnFeet: false })).toBe("falls 20 ft");
    expect(fallPhrase(5, { reduction: 10, landsOnFeet: false })).toBe("falls 5 ft");
    expect(fallPhrase(5, { reduction: 0, landsOnFeet: true })).toBe("falls 5 ft");
  });
  it("names the reduction or the landing", () => {
    expect(fallPhrase(30, { reduction: 10, landsOnFeet: false })).toBe("falls 30 ft, treated as 20 ft by Cat Fall");
    expect(fallPhrase(100, { reduction: 0, landsOnFeet: true })).toBe("falls 100 ft but lands on its feet (Cat Fall)");
  });
});

describe("resolveForcedMoveHazards with a Cat Fall faller", () => {
  const steps = [{ gx: 1, gy: 1 }, { gx: 2, gy: 1 }];
  const run = async (actor, feet, { withDep = true } = {}) => {
    const target = { id: "t", name: "Badoink", token: {}, actor };
    const deps = {
      dropOffs: () => [{ gx: 2, gy: 1, feet }],
      applyFall: vi.fn(async () => {}),
      ...(withDep ? { fallReduction: (t) => catFallReduction(t.actor) } : {}),
    };
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    return { deps, notes: notes.join(" ") };
  };

  it("trained, 30 ft: 10 damage and Prone, with the Cat Fall note (live and plain shape)", async () => {
    for (const actor of [catActor(1), plainCatActor(1)]) {
      const { deps, notes } = await run(actor, 30);
      expect(deps.applyFall).toHaveBeenCalledWith(expect.anything(), { formula: "10", damage: 10, damageType: "bludgeoning", prone: true }, { feet: 30, cell: { gx: 2, gy: 1 } });
      expect(notes).toMatch(/Badoink falls 30 ft, treated as 20 ft by Cat Fall: 10 bludgeoning damage and lands Prone/);
    }
  });
  it("trained, 15 ft: no damage and no Prone applied", async () => {
    const { deps, notes } = await run(catActor(1), 15);
    expect(deps.applyFall).not.toHaveBeenCalled();
    expect(notes).toMatch(/Badoink falls 15 ft, treated as 5 ft by Cat Fall: no damage/);
  });
  it("legendary, 100 ft: nothing taken", async () => {
    const { deps, notes } = await run(catActor(4), 100);
    expect(deps.applyFall).not.toHaveBeenCalled();
    expect(notes).toMatch(/falls 100 ft but lands on its feet \(Cat Fall\): no damage/);
  });
  it("no feat, no actor or no dep: unchanged", async () => {
    for (const [actor, opts] of [[noFeatActor(), {}], [undefined, {}], [catActor(3), { withDep: false }]]) {
      const { deps, notes } = await run(actor, 30, opts);
      expect(deps.applyFall.mock.calls[0][1]).toEqual({ formula: "15", damage: 15, damageType: "bludgeoning", prone: true });
      expect(notes).toMatch(/Badoink falls 30 ft: 15 bludgeoning damage and lands Prone/);
    }
  });
  it("a throwing reduction reader falls normally", async () => {
    const target = { id: "t", name: "Badoink", token: {}, actor: {} };
    const deps = { dropOffs: () => [{ gx: 2, gy: 1, feet: 20 }], applyFall: vi.fn(async () => {}), fallReduction: () => { throw new Error("boom"); } };
    const notes = await resolveForcedMoveHazards({}, target, steps, deps);
    expect(deps.applyFall.mock.calls[0][1].damage).toBe(10);
    expect(notes.join(" ")).toMatch(/falls 20 ft: 10 bludgeoning/);
  });
});

describe("applyCarryFall (a carried creature released from height) with a Cat Fall captive", () => {
  let whispers;
  beforeEach(() => {
    setCarryFallApplier(null);
    whispers = [];
    globalThis.game = { messages: { contents: [] } };
    globalThis.ChatMessage = { create: vi.fn(async (m) => { whispers.push(m.content); }), getWhisperRecipients: () => [] };
    globalThis.foundry = { utils: { escapeHTML: (v) => v } };
  });
  const combatant = (id, actor, elevation = 0) => ({ id, name: id, isDefeated: false, actor, token: { elevation, update: vi.fn(async function (d) { Object.assign(this, d); }) } });
  const plainActor = (id, extra = {}) => ({ uuid: `Actor.${id}`, conditions: [], decreaseCondition: vi.fn(async () => {}), ...extra });
  async function release(captiveActor, altitude) {
    const roc = combatant("roc", plainActor("roc", { conditions: [{ slug: "encumbered" }] }));
    const pc = combatant("pc", captiveActor, altitude);
    const flags = {};
    const combat = { round: 2, combatants: [roc, pc], getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }) };
    await recordGrab(combat, roc, pc, { limb: "Talon" });
    await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: 0, encumberedApplied: true });
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await clearGrab(combat, "roc");
    return { applier };
  }
  const withCat = (actor, cat) => ({ ...actor, items: cat.items, skills: cat.skills });

  it("trained, 30 ft: the reduced fall is applied and named", async () => {
    const { applier } = await release(withCat(plainActor("pc"), catActor(1)), 30);
    expect(applier).toHaveBeenCalledTimes(1);
    expect(applier.mock.calls[0][2]).toEqual({ formula: "10", damage: 10, damageType: "bludgeoning", prone: true });
    expect(whispers.join(" ")).toMatch(/pc falls 30 ft, treated as 20 ft by Cat Fall: 10 bludgeoning damage and lands Prone/);
  });
  it("trained, 15 ft: nothing applied, the GM is told no damage", async () => {
    const { applier } = await release(withCat(plainActor("pc"), catActor(1)), 15);
    expect(applier).not.toHaveBeenCalled();
    expect(whispers.join(" ")).toMatch(/pc falls 15 ft, treated as 5 ft by Cat Fall: no damage/);
  });
  it("legendary: lands on its feet at any height", async () => {
    const { applier } = await release(withCat(plainActor("pc"), catActor(4)), 120);
    expect(applier).not.toHaveBeenCalled();
    expect(whispers.join(" ")).toMatch(/lands on its feet \(Cat Fall\): no damage/);
  });
  it("no feat: unchanged (full fall, no Cat Fall words); a 5 ft drop stays silent", async () => {
    const full = await release(withCat(plainActor("pc"), { items: new FakeCollection(), skills: { acrobatics: { rank: 4 } } }), 30);
    expect(full.applier.mock.calls[0][2].damage).toBe(15);
    expect(whispers.join(" ")).not.toMatch(/Cat Fall/);
    whispers.length = 0;
    const short = await release(plainActor("pc"), 5);
    expect(short.applier).not.toHaveBeenCalled();
    expect(whispers).toEqual([]);
  });
});
