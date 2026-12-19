// #2494: Elemental Blast preference ranking (pure).
//
// Shapes: target IWR is read from a live NPC actor. Live (read-only query,
// 2026-12-18, a world NPC): `attributes.weaknesses` / `.resistances` /
// `.immunities` were Arrays of objects `{ type, value?, exceptions, ... }`.
// A Set of the same objects (older shape) is accepted too, and the compendium
// shape is the plain `{ type, value }` records from the pack source; all three
// are exercised. A Set of bare strings for immunities is "unverified live".
import { describe, it, expect } from "vitest";
import {
  damageTypeStanding,
  rankBlasts,
  ELEMENTAL_BLAST_VOCABULARY_CAP,
} from "../scripts/elemental-blast.mjs";

const live = (o) => ({ attributes: o });
const liveObj = (type, value) => ({ type, value, exceptions: [], definition: null, source: null, applyOnce: false });

describe("damageTypeStanding", () => {
  // verified live (read by the ops-verifier): class instances; "physical" as a resistance type (Hamatula: physical 10).
  class Resistance { constructor(type, value) { Object.assign(this, { type, value, exceptions: [], definition: null, source: null, doubleVs: [] }); } }
  it("a physical resistance covers bludgeoning, piercing and slashing, and nothing else (RAW), on class instances", () => {
    const t = live({ weaknesses: [], resistances: [new Resistance("physical", 10), new Resistance("poison", 10)], immunities: [] });
    for (const d of ["bludgeoning", "piercing", "slashing"]) expect(damageTypeStanding(t, d)).toBe("resisted");
    expect(damageTypeStanding(t, "fire")).toBe("neutral");
    expect(damageTypeStanding(t, "poison")).toBe("resisted");
  });
  it("an energy weakness or immunity covers the energy types", () => {
    expect(damageTypeStanding(live({ weaknesses: [new Resistance("energy", 5)], resistances: [], immunities: [] }), "cold")).toBe("weak");
    expect(damageTypeStanding(live({ weaknesses: [], resistances: [], immunities: [new Resistance("energy")] }), "sonic")).toBe("immune");
    expect(damageTypeStanding(live({ weaknesses: [], resistances: [], immunities: [new Resistance("energy")] }), "slashing")).toBe("neutral");
  });
  it("real NPC rows read live: Skeletal Giant resists slashing 5 (and is immune to mental); Plague Zombie is weak to vitality", () => {
    const giant = live({ weaknesses: [], resistances: ["cold", "electricity", "fire", "piercing", "slashing"].map((x) => new Resistance(x, 5)), immunities: ["death-effects", "bleed", "mental"].map((x) => new Resistance(x)) });
    expect(damageTypeStanding(giant, "slashing")).toBe("resisted");
    expect(damageTypeStanding(giant, "bludgeoning")).toBe("neutral");
    expect(damageTypeStanding(live({ weaknesses: [new Resistance("vitality", 10), new Resistance("slashing", 10)], resistances: [], immunities: [] }), "vitality")).toBe("weak");
  });
  it("weak (live Array of objects)", () => {
    const t = live({ weaknesses: [liveObj("fire", 5)], resistances: [], immunities: [] });
    expect(damageTypeStanding(t, "fire")).toBe("weak");
  });
  it("resisted (live Array)", () => {
    const t = live({ weaknesses: [], resistances: [liveObj("cold", 5)], immunities: [] });
    expect(damageTypeStanding(t, "cold")).toBe("resisted");
  });
  it("immune (live Array)", () => {
    const t = live({ weaknesses: [], resistances: [], immunities: [liveObj("electricity")] });
    expect(damageTypeStanding(t, "electricity")).toBe("immune");
  });
  it("immune (Set of objects)", () => {
    const t = live({ weaknesses: [], resistances: [], immunities: new Set([{ type: "fire" }]) });
    expect(damageTypeStanding(t, "fire")).toBe("immune");
  });
  it("immune (Set of bare strings, unverified live)", () => {
    const t = live({ weaknesses: [], resistances: [], immunities: new Set(["fire"]) });
    expect(damageTypeStanding(t, "fire")).toBe("immune");
  });
  it("weak and resisted as Sets", () => {
    const t = live({ weaknesses: new Set([{ type: "sonic", value: 3 }]), resistances: new Set([{ type: "acid", value: 3 }]), immunities: new Set() });
    expect(damageTypeStanding(t, "sonic")).toBe("weak");
    expect(damageTypeStanding(t, "acid")).toBe("resisted");
  });
  it("compendium shape (system.attributes) and neutral", () => {
    const t = { system: { attributes: { weaknesses: [{ type: "fire", value: 5 }], resistances: [], immunities: [] } } };
    expect(damageTypeStanding(t, "fire")).toBe("weak");
    expect(damageTypeStanding(t, "cold")).toBe("neutral");
  });
  it("missing actor or fields is neutral", () => {
    expect(damageTypeStanding(null, "fire")).toBe("neutral");
    expect(damageTypeStanding({}, "fire")).toBe("neutral");
    expect(damageTypeStanding(live({}), "fire")).toBe("neutral");
  });
});

const b = (o) => ({ element: "fire", damageType: "fire", dieFaces: 6, melee: false, cost: 1, rangeFeet: 30, standing: "neutral", ...o });
const names = (l) => l.map((x) => x.id);

describe("rankBlasts", () => {
  const ctx = { adjacent: false, actionsRemaining: 3 };
  it("weak before neutral before resisted before immune", () => {
    const r = rankBlasts([
      b({ id: "i", standing: "immune" }), b({ id: "r", standing: "resisted" }),
      b({ id: "n", standing: "neutral" }), b({ id: "w", standing: "weak" }),
    ], ctx);
    expect(names(r)).toEqual(["w", "n", "r", "i"]);
  });
  it("larger die first at equal standing", () => {
    const r = rankBlasts([b({ id: "d6", dieFaces: 6 }), b({ id: "d8", dieFaces: 8 })], ctx);
    expect(names(r)).toEqual(["d8", "d6"]);
  });
  it("standing outranks die size", () => {
    const r = rankBlasts([b({ id: "d8imm", dieFaces: 8, standing: "immune" }), b({ id: "d6", dieFaces: 6 })], ctx);
    expect(names(r)).toEqual(["d6", "d8imm"]);
  });
  it("ranged first when not adjacent, melee first when adjacent", () => {
    const l = [b({ id: "m", melee: true }), b({ id: "r", melee: false })];
    expect(names(rankBlasts(l, { adjacent: false, actionsRemaining: 3 }))).toEqual(["r", "m"]);
    expect(names(rankBlasts(l, { adjacent: true, actionsRemaining: 3 }))).toEqual(["m", "r"]);
  });
  it("2-action first only when exactly 2 actions remain", () => {
    const l = [b({ id: "c1", cost: 1 }), b({ id: "c2", cost: 2 })];
    expect(names(rankBlasts(l, { adjacent: false, actionsRemaining: 2 }))).toEqual(["c2", "c1"]);
    expect(names(rankBlasts(l, { adjacent: false, actionsRemaining: 3 }))).toEqual(["c1", "c2"]);
    expect(names(rankBlasts([...l].reverse(), { adjacent: false, actionsRemaining: 3 }))).toEqual(["c1", "c2"]);
  });
  it("keeps input order on a full tie and does not mutate the input", () => {
    const l = [b({ id: "a" }), b({ id: "b" }), b({ id: "c" })];
    const copy = [...l];
    expect(names(rankBlasts(l, ctx))).toEqual(["a", "b", "c"]);
    expect(l).toEqual(copy);
  });
  it("exports a positive integer cap", () => {
    expect(ELEMENTAL_BLAST_VOCABULARY_CAP).toBe(8);
  });
});
