// tests/dungeon-strike-riders-carry-fall.test.mjs
import { describe, it, expect, beforeEach, vi } from "vitest";
import { recordGrab, clearGrab, clearGrabsInvolving, setGrabCarry, carryFall, setCarryFallApplier } from "../scripts/dungeon-strike-riders.mjs";
import { fallDamage } from "../scripts/area-move.mjs";

// #1868: a carried creature released more than 5 ft above the elevation it gets back takes the
// base fall (half the distance, bludgeoning, Prone: pf2e Falling). Landing on a creature and soft
// landings are #2220 and not modelled.

function combatant(id, { conditions = [], elevation = 0 } = {}) {
  const actor = {
    uuid: `Actor.${id}`,
    conditions: conditions.map((slug) => ({ slug })),
    decreaseCondition: vi.fn(async function (slug) {
      this.conditions = this.conditions.filter((c) => c.slug !== slug);
    }),
  };
  const token = { elevation, update: vi.fn(async function (data) { Object.assign(this, data); }) };
  return { id, name: id, isDefeated: false, actor, token };
}

function makeCombat(combatants) {
  const flags = {};
  return { round: 2, combatants, getFlag: (_m, key) => flags[key], setFlag: vi.fn(async (_m, key, value) => { flags[key] = value; }) };
}

/** Live shape: `combat.combatants` is a Foundry Collection (a Map that iterates its VALUES). */
class FakeCollection extends Map {
  constructor(items) {
    super(items.map((i) => [i.id, i]));
  }
  [Symbol.iterator]() {
    return this.values();
  }
}

let whispers;
beforeEach(() => {
  setCarryFallApplier(null);
  whispers = [];
  globalThis.game = { messages: { contents: [] } };
  globalThis.ChatMessage = { create: vi.fn(async (m) => { whispers.push(m.content); }), getWhisperRecipients: () => [] };
  globalThis.foundry = { utils: { escapeHTML: (v) => v } };
});

async function aloft({ altitude = 30, restore = 0, list = [] , collection = false } = {}) {
  const roc = combatant("roc", { conditions: ["encumbered"] });
  const pc = combatant("pc", { conditions: ["grabbed"], elevation: altitude });
  const all = [roc, pc, ...list];
  const combat = makeCombat(collection ? new FakeCollection(all) : all);
  await recordGrab(combat, roc, pc, { limb: "Talon" });
  await setGrabCarry(combat, "roc", { mode: "fly", restoreElevation: restore, encumberedApplied: true });
  return { roc, pc, combat };
}

describe("carryFall (#1868)", () => {
  it.each([
    [30, 0, 30],
    [5, 0, 0],
    [6, 0, 6],
    [0, 30, 0],
    [40, 10, 30],
    [NaN, 0, 0],
    [undefined, 0, 0],
    [30, undefined, 0],
    [null, 0, 0],
  ])("(%s, %s) -> %s", (cur, restore, expected) => {
    expect(carryFall(cur, restore)).toBe(expected);
  });
});

describe("settleCarry fall (#1868)", () => {
  it("applies the base fall once, after the elevation is restored", async () => {
    const { pc, combat } = await aloft();
    const calls = [];
    setCarryFallApplier(async (_c, captive, fall, info) => {
      calls.push({ id: captive.id, fall, info, elevationAtCall: pc.token.elevation });
    });
    await clearGrab(combat, "roc");
    expect(calls).toHaveLength(1);
    expect(calls[0].id).toBe("pc");
    expect(calls[0].fall).toEqual(fallDamage(30));
    expect(calls[0].fall).toMatchObject({ damage: 15, damageType: "bludgeoning", prone: true });
    expect(calls[0].info).toEqual({ feet: 30 });
    expect(calls[0].elevationAtCall).toBe(0); // on the ground when hurt
    expect(pc.token.elevation).toBe(0);
  });

  it("works when combat.combatants is a Foundry Collection (live shape)", async () => {
    const { combat } = await aloft({ collection: true });
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await clearGrab(combat, "roc");
    expect(applier).toHaveBeenCalledTimes(1);
  });

  it("does nothing at 5 ft or less above the restore elevation, or at ground level", async () => {
    for (const altitude of [5, 0]) {
      const { combat } = await aloft({ altitude });
      const applier = vi.fn(async () => {});
      setCarryFallApplier(applier);
      await clearGrab(combat, "roc");
      expect(applier).not.toHaveBeenCalled();
      expect(whispers).toEqual([]);
    }
  });

  it("does nothing for a captive below its restore elevation", async () => {
    const { combat, pc } = await aloft({ altitude: 0, restore: 20 });
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await clearGrab(combat, "roc");
    expect(applier).not.toHaveBeenCalled();
    expect(pc.token.elevation).toBe(20);
  });

  it("measures against the restore elevation, not zero", async () => {
    const { combat } = await aloft({ altitude: 40, restore: 10 });
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await clearGrab(combat, "roc");
    expect(applier.mock.calls[0][3]).toEqual({ feet: 30 });
  });

  it("does nothing, without throwing, for a non-finite token elevation", async () => {
    const { combat, pc } = await aloft();
    pc.token.elevation = undefined;
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await expect(clearGrab(combat, "roc")).resolves.not.toThrow();
    expect(applier).not.toHaveBeenCalled();
  });

  it("applies nothing and reads nothing when the captive left the fight (restoreCaptive: false)", async () => {
    const { combat, pc } = await aloft();
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await clearGrabsInvolving(combat, "pc");
    expect(applier).not.toHaveBeenCalled();
    expect(pc.token.update).not.toHaveBeenCalled();
  });

  it("applies the fall when the carrier is the one that left the fight", async () => {
    const { combat } = await aloft();
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await clearGrabsInvolving(combat, "roc");
    expect(applier).toHaveBeenCalledTimes(1);
  });

  it("a throwing applier is logged, the GM is told to resolve by hand, and the release completes", async () => {
    const { combat, roc } = await aloft();
    setCarryFallApplier(async () => { throw new Error("boom"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await clearGrab(combat, "roc");
    err.mockRestore();
    expect(whispers.join("")).toContain("pc falls 30 ft (15 bludgeoning damage and Prone) -- resolve by hand.");
    expect(roc.actor.decreaseCondition).toHaveBeenCalledWith("encumbered", { forceRemove: true });
  });

  it("with no applier registered the GM gets the same note and the release completes", async () => {
    const { combat, roc } = await aloft();
    await clearGrab(combat, "roc");
    expect(whispers.join("")).toContain("pc falls 30 ft (15 bludgeoning damage and Prone) -- resolve by hand.");
    expect(roc.actor.decreaseCondition).toHaveBeenCalled();
  });

  it("a captive whose token is gone takes nothing", async () => {
    const { combat, pc } = await aloft();
    pc.token = null;
    const applier = vi.fn(async () => {});
    setCarryFallApplier(applier);
    await clearGrab(combat, "roc");
    expect(applier).not.toHaveBeenCalled();
    expect(whispers).toEqual([]);
  });

  it("a successful fall whispers the GM a one-line summary", async () => {
    const { combat } = await aloft();
    setCarryFallApplier(async () => {});
    await clearGrab(combat, "roc");
    expect(whispers.join("")).toContain("pc falls 30 ft: 15 bludgeoning damage and lands Prone.");
  });
});
