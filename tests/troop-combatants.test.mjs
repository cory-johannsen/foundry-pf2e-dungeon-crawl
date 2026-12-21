// #3495: pure troop grouping. Live shapes: token flag is an OBJECT {id, linked?}; combatant flag is the id STRING.
import { describe, it, expect } from "vitest";
import { groupTroopTokens, troopFlagFor, troopIdOf, troopKeyOf, combatantForToken, mergeFlags } from "../scripts/troop-combatants.mjs";

const seg = (id, troop, extra = {}) => ({ id, flags: { pf2e: troop ? { troop } : {} }, ...extra });
const gob = (id) => ({ id, flags: {} });
const oprak = () => [1, 2, 3, 4].map((n) => seg(`s${n}`, { id: "oprak-1" }));
const collection = (arr) => ({ find: (f) => arr.find(f), filter: (f) => arr.filter(f), get: (id) => arr.find((x) => x.id === id), [Symbol.iterator]: () => arr[Symbol.iterator]() });

describe("groupTroopTokens", () => {
  it("keeps the first of four segments, then the goblin, in order", () => {
    const out = groupTroopTokens([...oprak(), gob("g")], "sc");
    expect(out.map((t) => t.id)).toEqual(["s1", "g"]);
  });
  it("one-segment troop and non-troop shapes pass through", () => {
    expect(groupTroopTokens([seg("a", { id: "x" }), gob("b")], "sc").map((t) => t.id)).toEqual(["a", "b"]);
    const plain = [gob("a"), gob("b"), { id: "c" }, { id: "d", flags: { pf2e: { troop: null } } }];
    expect(groupTroopTokens(plain, "sc").map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("keeps one token per troop id", () => {
    const out = groupTroopTokens([seg("a", { id: "oprak-1" }), seg("b", { id: "oprak-2" }), seg("c", { id: "oprak-1" }), seg("d", { id: "oprak-2" })], "sc");
    expect(out.map((t) => t.id)).toEqual(["a", "b"]);
  });
  it("same id, linked vs unlinked, are distinct groups (pf2e key)", () => {
    const out = groupTroopTokens([seg("a", { id: "o", linked: "L1" }), seg("b", { id: "o" }), seg("c", { id: "o", linked: "L1" }), seg("d", { id: "o" })], "sc");
    expect(out.map((t) => t.id)).toEqual(["a", "b"]);
    expect(troopKeyOf(seg("x", { id: "o" }), "sc")).toBe("o_sc");
    expect(troopKeyOf(seg("x", { id: "o", linked: "L1" }), "sc")).toBe("o_L1");
    expect(troopKeyOf(gob("g"), "sc")).toBeNull();
  });
  it("accepts a Collection-like input and a getFlag-only token", () => {
    expect(groupTroopTokens(collection([...oprak(), gob("g")]), "sc").map((t) => t.id)).toEqual(["s1", "g"]);
    const gf = { id: "z", getFlag: (m, k) => (m === "pf2e" && k === "troop" ? { id: "t" } : undefined) };
    expect(troopIdOf(gf)).toBe("t");
  });
  it("never throws on junk", () => {
    expect(groupTroopTokens(null, "sc")).toEqual([]);
    expect(troopIdOf(null)).toBeNull();
    expect(troopIdOf({ flags: { pf2e: { troop: "oprak-1" } } })).toBeNull(); // a string on a token is not the live token shape
  });
});

describe("troopFlagFor / mergeFlags", () => {
  it("fragment for a troop, empty otherwise", () => {
    expect(troopFlagFor(seg("a", { id: "oprak-1" }))).toEqual({ pf2e: { troop: "oprak-1" } });
    expect(troopFlagFor(gob("g"))).toEqual({});
  });
  it("deep merges, never overwrites a sibling namespace or mutates inputs", () => {
    const a = { m: { agentControlled: true } };
    const b = { pf2e: { troop: "x" } };
    expect(mergeFlags(a, b)).toEqual({ m: { agentControlled: true }, pf2e: { troop: "x" } });
    expect(mergeFlags({ pf2e: { a: 1 } }, { pf2e: { troop: "x" } })).toEqual({ pf2e: { a: 1, troop: "x" } });
    expect(a).toEqual({ m: { agentControlled: true } });
  });
});

describe("combatantForToken", () => {
  const anchor = { id: "c1", tokenId: "s1", sceneId: "sc", flags: { pf2e: { troop: "oprak-1" } } };
  const goblin = { id: "c2", tokenId: "g", sceneId: "sc", flags: {} };
  const list = [anchor, goblin];
  for (const [label, make] of [["Array", (a) => a], ["Collection-like", collection]]) {
    it(`${label}: anchor by tokenId, non-anchor segment by troop flag string, stranger null`, () => {
      const combat = { combatants: make(list) };
      expect(combatantForToken(combat, seg("s1", { id: "oprak-1" }))).toBe(anchor);
      expect(combatantForToken(combat, seg("s3", { id: "oprak-1" }, { parent: { id: "sc" } }))).toBe(anchor);
      expect(combatantForToken(combat, seg("s9", { id: "oprak-2" }))).toBeNull();
      expect(combatantForToken(combat, gob("zzz"))).toBeNull();
      expect(combatantForToken(combat, gob("g"))).toBe(goblin);
    });
  }
  it("a different scene does not match", () => {
    const combat = { combatants: list };
    expect(combatantForToken(combat, seg("s3", { id: "oprak-1" }, { parent: { id: "other" } }))).toBeNull();
  });
  it("never throws", () => {
    expect(combatantForToken(null, seg("a", { id: "x" }))).toBeNull();
    expect(combatantForToken({ combatants: list }, null)).toBeNull();
  });
});

describe('combatantForToken with a token that has no id', () => {
  it('matches no combatant, even one that has no tokenId either (the summon test mock shape)', () => {
    const combat = { combatants: [{ id: 'c1' }, { id: 'c2', flags: {} }] };
    expect(combatantForToken(combat, {})).toBeNull();
    expect(combatantForToken(combat, { id: null })).toBeNull();
  });
});
