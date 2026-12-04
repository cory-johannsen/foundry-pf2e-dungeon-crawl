// tests/area-move-set.test.mjs
import { describe, it, expect } from "vitest";
import { affectedSetInAura, sizeRank, actorTraitsOf, actorSizeOf } from "../scripts/area-move.mjs";
import { pf2eDistanceFeet } from "../scripts/dungeon-combat.mjs";

// #1104: the aura-affected set -- every non-defeated creature (allies
// included) other than the source inside the source's emanation, minus the
// reviewed targeting exclusions.

const G = 100;
const distanceFeet = (a, b) => pf2eDistanceFeet(a, b, G, 5);

function mk(id, gx, gy, { traits = [], size = "med", defeated = false, width = 1, height = 1, noTraits = false, noSize = false } = {}) {
  return {
    id,
    name: id,
    isDefeated: defeated,
    token: { x: gx * G, y: gy * G, width, height },
    actor: {
      system: { traits: { ...(noTraits ? {} : { value: traits }), ...(noSize ? {} : { size: { value: size } }) } },
    },
  };
}

const combatOf = (...combatants) => ({ combatants });
const ids = (r) => r.members.map((c) => c.id).sort();
const base = { radiusFeet: 20, distanceFeet };

describe("affectedSetInAura (#1104)", () => {
  it("includes creatures within the radius (edge to edge) and excludes farther ones", () => {
    const src = mk("src", 5, 5, { size: "lg", width: 2, height: 2 });
    const near = mk("near", 5, 9); // 3 squares below the source's lower edge (rows 5-6) = 15 ft
    const edge = mk("edge", 5, 10); // 4 squares = 20 ft: inside
    const far = mk("far", 5, 11); // 5 squares = 25 ft: outside
    expect(ids(affectedSetInAura(combatOf(src, near, edge, far), src, base))).toEqual(["edge", "near"]);
  });

  it("never includes the source or a defeated creature", () => {
    const src = mk("src", 5, 5);
    const dead = mk("dead", 6, 5, { defeated: true });
    const live = mk("live", 7, 5);
    expect(ids(affectedSetInAura(combatOf(src, dead, live), src, base))).toEqual(["live"]);
  });

  it("excludes creatures with an excluded trait (air) and keeps the rest", () => {
    const src = mk("src", 5, 5);
    const sylph = mk("sylph", 6, 5, { traits: ["air", "elemental"] });
    const orc = mk("orc", 7, 5, { traits: ["humanoid"] });
    expect(ids(affectedSetInAura(combatOf(src, sylph, orc), src, { ...base, excludeTraits: ["air"] }))).toEqual(["orc"]);
  });

  it("honors maxSize: a Large creature is skipped when maxSize is medium, a Small one is kept", () => {
    const src = mk("src", 5, 5);
    const small = mk("small", 6, 5, { size: "sm" });
    const med = mk("med", 7, 5, { size: "med" });
    const large = mk("large", 8, 5, { size: "lg", width: 2, height: 2 });
    expect(ids(affectedSetInAura(combatOf(src, small, med, large), src, { ...base, maxSize: "medium" }))).toEqual(["med", "small"]);
  });

  it("includes allies of the source by default (rules as written) and can be told to leave them", () => {
    const src = mk("src", 5, 5);
    const ally = mk("ally", 6, 5);
    const foe = mk("foe", 7, 5);
    const combat = combatOf(src, ally, foe);
    const isAlly = (a, b) => b.id === "ally";
    expect(ids(affectedSetInAura(combat, src, { ...base, isAlly }))).toEqual(["ally", "foe"]);
    expect(ids(affectedSetInAura(combat, src, { ...base, isAlly, includeAllies: false }))).toEqual(["foe"]);
  });

  it("skips a creature whose traits cannot be read, with a note (never guesses) -- only when traits are being filtered", () => {
    const src = mk("src", 5, 5);
    const odd = mk("odd", 6, 5, { noTraits: true });
    const ok = mk("ok", 7, 5);
    const filtered = affectedSetInAura(combatOf(src, odd, ok), src, { ...base, excludeTraits: ["air"] });
    expect(ids(filtered)).toEqual(["ok"]);
    expect(filtered.notes.join(" ")).toMatch(/odd/);
    expect(filtered.notes.join(" ")).toMatch(/traits/);
    // With no trait filter the unreadable traits don't matter.
    expect(ids(affectedSetInAura(combatOf(src, odd, ok), src, base))).toEqual(["odd", "ok"]);
  });

  it("skips a creature whose size cannot be read when maxSize applies, with a note", () => {
    const src = mk("src", 5, 5);
    const odd = mk("odd", 6, 5, { noSize: true });
    const r = affectedSetInAura(combatOf(src, odd), src, { ...base, maxSize: "medium" });
    expect(ids(r)).toEqual([]);
    expect(r.notes.join(" ")).toMatch(/odd.*size/);
  });

  it("reads traits from a Set-like actor.traits and size from the string forms", () => {
    expect([...actorTraitsOf({ traits: new Set(["air"]) })]).toEqual(["air"]);
    expect(actorTraitsOf({ system: {} })).toBeNull();
    expect(actorSizeOf({ system: { traits: { size: { value: "grg" } } } })).toBe("gargantuan");
    expect(actorSizeOf({ size: "medium" })).toBe("medium");
    expect(actorSizeOf({ system: { traits: { size: { value: "weird" } } } })).toBeNull();
    expect(sizeRank("tiny")).toBeLessThan(sizeRank("small"));
    expect(sizeRank("medium")).toBeLessThan(sizeRank("large"));
  });

  it("skips tokenless combatants", () => {
    const src = mk("src", 5, 5);
    const ghost = { id: "ghost", isDefeated: false, actor: {} };
    expect(ids(affectedSetInAura(combatOf(src, ghost), src, base))).toEqual([]);
  });
});
