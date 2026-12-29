// #4159: a fixed reduction (Defend Our Union) reaches pf2e as typed temporary resistances, not a per-instance all-damage resistance.
import { describe, it, expect, vi } from "vitest";
import { applyDamageWithAllyResistance, applyDamageWithProtection } from "../scripts/dungeon-combat.mjs";

const rulesOf = (actor) => actor.created.map((src) => src.system.rules);

function stubActor({ failCreate = false } = {}) {
  const actor = {
    created: [],
    createEmbeddedDocuments: vi.fn(async (_t, srcs) => {
      if (failCreate) throw new Error("no");
      actor.created.push(...srcs);
      return srcs.map((_, i) => ({ id: `e${i}` }));
    }),
    applyDamage: vi.fn(async () => {}),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
  };
  return actor;
}
// LIVE shape: DamageRoll.instances is a getter returning DamageInstance objects.
function liveRoll(parts) {
  const insts = parts.map(([type, total]) => ({ type, total }));
  return { total: insts.reduce((a, i) => a + i.total, 0), get instances() { return insts; } };
}
const plainRoll = (parts) => ({ total: parts.reduce((a, [, t]) => a + t, 0), instances: parts.map(([type, total]) => ({ type, total })) });

describe("applyDamageWithAllyResistance with a fixed reduction (#4159)", () => {
  for (const [label, make] of [["live (getter) roll", liveRoll], ["plain roll", plainRoll]]) {
    it(`20 fire + 5 cold at 16 creates one fire-16 rule, applies once, deletes (${label})`, async () => {
      const actor = stubActor();
      const args = { damage: make([["fire", 20], ["cold", 5]]) };
      await applyDamageWithAllyResistance(actor, args, 0, 16);
      expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "fire", value: 16 }]]);
      expect(actor.applyDamage).toHaveBeenCalledTimes(1);
      expect(actor.applyDamage).toHaveBeenCalledWith(args);
      expect(actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e0"]);
    });
  }
  it("30 on the same hit covers both types fully", async () => {
    const actor = stubActor();
    await applyDamageWithAllyResistance(actor, { damage: liveRoll([["fire", 20], ["cold", 5]]) }, 0, 30);
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "fire", value: 20 }, { key: "Resistance", type: "cold", value: 5 }]]);
  });
  it("two fire instances are summed first: one fire-5 rule", async () => {
    const actor = stubActor();
    await applyDamageWithAllyResistance(actor, { damage: liveRoll([["fire", 3], ["fire", 4]]) }, 0, 5);
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "fire", value: 5 }]]);
  });
  it("a numeric damage is one instance: an all-damage rule of the reduction", async () => {
    const actor = stubActor();
    await applyDamageWithAllyResistance(actor, { damage: 12 }, 0, 5);
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "all-damage", value: 5 }]]);
  });
  it("a roll whose instances getter throws is one instance too", async () => {
    const actor = stubActor();
    const roll = { total: 12, get instances() { throw new Error("boom"); } };
    await applyDamageWithAllyResistance(actor, { damage: roll }, 0, 5);
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "all-damage", value: 5 }]]);
  });
  it("a champion's resistance and a reduction share one effect", async () => {
    const actor = stubActor();
    await applyDamageWithAllyResistance(actor, { damage: liveRoll([["fire", 20]]) }, 7, 16);
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "all-damage", value: 7 }, { key: "Resistance", type: "fire", value: 16 }]]);
  });
  it("a champion's resistance alone is unchanged", async () => {
    const actor = stubActor();
    await applyDamageWithAllyResistance(actor, { damage: liveRoll([["fire", 20]]) }, 7);
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "all-damage", value: 7 }]]);
  });
  for (const bad of [0, -2, NaN, undefined]) {
    it(`reduction ${bad} with no resistance is a plain applyDamage`, async () => {
      const actor = stubActor();
      await applyDamageWithAllyResistance(actor, { damage: liveRoll([["fire", 20]]) }, 0, bad);
      expect(actor.created).toHaveLength(0);
      expect(actor.applyDamage).toHaveBeenCalledTimes(1);
    });
  }
  it("a failed effect creation still applies the damage unreduced", async () => {
    const actor = stubActor({ failCreate: true });
    const args = { damage: liveRoll([["fire", 20]]) };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await applyDamageWithAllyResistance(actor, args, 0, 16);
    err.mockRestore();
    expect(actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(actor.applyDamage).toHaveBeenCalledWith(args);
    expect(actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a critical-outcome hit still passes the reduction through", async () => {
    globalThis.game = { combat: { round: 1, turn: 0 } };
    const actor = stubActor();
    actor.id = "a1";
    await applyDamageWithAllyResistance(actor, { damage: liveRoll([["fire", 20]]), outcome: "criticalSuccess" }, 0, 16);
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "fire", value: 16 }]]);
  });
});

describe("applyDamageWithProtection carries protection.reduction (#4159)", () => {
  it("passes reduction to the effect", async () => {
    const actor = stubActor();
    await applyDamageWithProtection(actor, { damage: liveRoll([["fire", 20], ["cold", 5]]) }, { reduction: 16 });
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "fire", value: 16 }]]);
  });
  it("negate still skips the damage", async () => {
    const actor = stubActor();
    await applyDamageWithProtection(actor, { damage: liveRoll([["fire", 20]]) }, { negate: true, reduction: 16 });
    expect(actor.applyDamage).not.toHaveBeenCalled();
  });
  it("resistance alone behaves as before", async () => {
    const actor = stubActor();
    await applyDamageWithProtection(actor, { damage: liveRoll([["fire", 20]]) }, { resistance: 7 });
    expect(rulesOf(actor)).toEqual([[{ key: "Resistance", type: "all-damage", value: 7 }]]);
  });
});
