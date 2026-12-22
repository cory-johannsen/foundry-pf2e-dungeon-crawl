// #3602: the four troop-wide readers. Live shape: a troop actor has the `troop` trait and `otherSegments` an Array of the other segments' actors;
// a condition is an item on ONE segment actor (`getCondition` returns it or null, `conditions` a Collection of items).
import { describe, it, expect } from "vitest";
import { troopPresent, selfConditionSlugs, carriedCondition, troopConditionValueOf } from "../scripts/combat-condition-reads.mjs";

const cond = (slug, value = null, flags = {}) => ({ slug, type: "condition", value, flags });
function seg(name, conditions = [], { troop = true, others = [] } = {}) {
  const a = { name, type: "npc", system: { traits: { value: troop ? ["troop"] : [] } }, conditions: new Map(conditions.map((c, i) => [`${name}${i}`, c])), itemTypes: { condition: conditions }, otherSegments: others };
  a.getCondition = (slug) => conditions.find((c) => c.slug === slug) ?? null;
  a.hasCondition = (slug) => !!a.getCondition(slug);
  return a;
}
const troopOf = (a, b) => { a.otherSegments = [b]; b.otherSegments = [a]; return [a, b]; };

describe("troopPresent", () => {
  it("Quickened on the second segment only is present for the first; a non-troop reads itself only", () => {
    const [a, b] = troopOf(seg("a"), seg("b", [cond("quickened")]));
    expect(troopPresent(a, "quickened")).toBe(true);
    expect(troopPresent(a, "prone")).toBe(false);
    const solo = seg("solo", [], { troop: false });
    solo.otherSegments = [seg("x", [cond("quickened")])]; // a non-troop never reads siblings
    expect(troopPresent(solo, "quickened")).toBe(false);
    expect(troopPresent(seg("s2", [cond("prone")], { troop: false }), "prone")).toBe(true);
  });
  it("an unreadable actor is false, or throws with rethrow", () => {
    expect(troopPresent(null, "prone")).toBe(false);
    const bad = seg("bad");
    bad.getCondition = () => { throw new Error("gone"); };
    bad.conditions = null;
    bad.itemTypes = { condition: [] };
    expect(troopPresent(bad, "prone")).toBe(false);
    expect(() => troopPresent(bad, "prone", { rethrow: true })).toThrow("gone");
  });
});

describe("selfConditionSlugs", () => {
  it("is the union across segments, once each, the actor's own first; a non-troop gets exactly its own", () => {
    const [a] = troopOf(seg("a", [cond("prone"), cond("frightened", 1)]), seg("b", [cond("frightened", 2), cond("quickened")]));
    expect(selfConditionSlugs(a)).toEqual(["prone", "frightened", "quickened"]);
    expect(selfConditionSlugs(seg("n", [cond("slowed", 1)], { troop: false }))).toEqual(["slowed"]);
    expect(selfConditionSlugs(null)).toEqual([]);
    expect(selfConditionSlugs(seg("odd", [cond("prone"), { type: "condition" }], { troop: false }))).toEqual(["prone"]); // an item with no slug is skipped
    const bad = seg("bad");
    bad.itemTypes = null;
    bad.conditions = { values() { throw new Error("broken"); } };
    expect(selfConditionSlugs(bad)).toEqual([]);
    expect(() => selfConditionSlugs(bad, { rethrow: true })).toThrow("broken");
  });
});

describe("carriedCondition", () => {
  it("returns the sibling segment's item with its source flags intact", () => {
    const flagged = cond("frightened", 1, { "pf2e-dungeon-crawl": { sourceFamily: "fear", sourceActor: "caster" } });
    const [a] = troopOf(seg("a"), seg("b", [flagged]));
    expect(carriedCondition(a, "frightened")).toBe(flagged);
    expect(carriedCondition(a, "prone")).toBeNull();
    expect(carriedCondition(null, "prone")).toBeNull();
  });
  it("prefers the actor's own item, and rethrows on request", () => {
    const own = cond("frightened", 1);
    const [a] = troopOf(seg("a", [own]), seg("b", [cond("frightened", 3)]));
    expect(carriedCondition(a, "frightened")).toBe(own);
    const bad = seg("bad");
    bad.getCondition = () => { throw new Error("nope"); };
    bad.itemTypes = { condition: [] };
    bad.conditions = null;
    expect(carriedCondition(bad, "x")).toBeNull();
    expect(() => carriedCondition(bad, "x", { rethrow: true })).toThrow("nope");
  });
});

describe("troopConditionValueOf", () => {
  it("is the maximum across segments (2 for frightened 1 and 2), 1 for a valueless present one, 0 for none", () => {
    const [a] = troopOf(seg("a", [cond("frightened", 1), cond("prone")]), seg("b", [cond("frightened", 2)]));
    expect(troopConditionValueOf(a, "frightened")).toBe(2);
    expect(troopConditionValueOf(a, "prone")).toBe(1);
    expect(troopConditionValueOf(a, "slowed")).toBe(0);
    expect(troopConditionValueOf(null, "slowed")).toBe(0);
    expect(troopConditionValueOf(seg("n", [cond("slowed", 3)], { troop: false }), "slowed")).toBe(3);
  });
  it("a throwing segment reads 0, or throws with rethrow", () => {
    const bad = seg("bad");
    bad.getCondition = () => { throw new Error("x"); };
    bad.itemTypes = { condition: [] };
    bad.conditions = null;
    expect(troopConditionValueOf(bad, "frightened")).toBe(0);
    expect(() => troopConditionValueOf(bad, "frightened", { rethrow: true })).toThrow("x");
  });
});
