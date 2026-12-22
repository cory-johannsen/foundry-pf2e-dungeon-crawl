// #3480: a troop is one creature, so a condition read sees every segment actor. Live shapes: `actor.conditions` is a ConditionCollection (an iterable of
// ConditionPF2e with .slug and .value), `otherSegments` an Array of the OTHER segments' actors ([] for a non-troop token, null with no active token),
// `system.traits.value` an Array holding "troop". The Array fixture is the lighter test shape; a getCondition-only actor is the older stub shape.
import { describe, it, expect } from "vitest";
import { troopHasCondition, troopConditionValue, actorIsDeafened } from "../scripts/troop-segments.mjs";
import { actorHasCondition, actorConditionValue } from "../scripts/combat-primitives.mjs";

class ConditionCollection extends Map {
  *[Symbol.iterator]() {
    yield* this.values();
  }
}
const cond = (slug, value = null) => ({ type: "condition", slug, value, system: { value: { value } } });
const collection = (...cs) => new ConditionCollection(cs.map((c) => [c.slug, c]));
const troopActor = (conds = [], others = [], over = {}) => ({ type: "npc", system: { traits: { value: ["troop"] } }, conditions: collection(...conds), otherSegments: others, ...over });
const plain = (conds = []) => ({ type: "npc", system: { traits: { value: [] } }, conditions: collection(...conds), otherSegments: [] });

describe("troopHasCondition / actorHasCondition", () => {
  it("prone on the second segment reads as prone from the first segment's actor, and the reverse", () => {
    const b = troopActor([cond("prone")]);
    const a = troopActor([], [b]);
    b.otherSegments = [a];
    expect(actorHasCondition(a, "prone")).toBe(true);
    expect(actorHasCondition(b, "prone")).toBe(true);
    expect(troopHasCondition(a, "prone")).toBe(true);
    expect(actorHasCondition(a, "blinded")).toBe(false);
  });
  it("every condition follows the rule (off-guard item, restrained, deafened)", () => {
    const other = troopActor([cond("off-guard"), cond("restrained"), cond("deafened")]);
    const me = troopActor([], [other]);
    for (const slug of ["off-guard", "restrained", "deafened"]) expect(actorHasCondition(me, slug), slug).toBe(true);
  });
  it("a non-troop reads its own conditions only, even if it carries otherSegments", () => {
    const stranger = troopActor([cond("prone")]);
    const solo = plain();
    solo.otherSegments = [stranger];
    expect(actorHasCondition(solo, "prone")).toBe(false);
    expect(actorHasCondition(plain([cond("prone")]), "prone")).toBe(true);
  });
  it("a troop with otherSegments [] or null reads exactly as before", () => {
    expect(actorHasCondition(troopActor([cond("prone")], []), "prone")).toBe(true);
    expect(actorHasCondition(troopActor([], null), "prone")).toBe(false);
    expect(actorHasCondition(troopActor([cond("prone")], null), "prone")).toBe(true);
  });
  it("the Array fixture shape and a getCondition-only actor still read", () => {
    expect(actorHasCondition({ type: "npc", system: { traits: { value: [] } }, conditions: [{ slug: "prone" }] }, "prone")).toBe(true);
    expect(actorHasCondition({ getCondition: (s) => (s === "prone" ? { slug: "prone" } : null) }, "prone")).toBe(true);
  });
  it("a read that throws returns false, never throws", () => {
    const boom = { type: "npc", system: { traits: { value: ["troop"] } }, get conditions() { throw new Error("no collection"); } };
    expect(actorHasCondition(boom, "prone")).toBe(false);
    expect(actorHasCondition(null, "prone")).toBe(false);
    expect(actorHasCondition(undefined, "prone")).toBe(false);
  });
});

describe("troopConditionValue / actorConditionValue", () => {
  it("frightened 1 on one segment and frightened 2 on another reads 2 from either", () => {
    const b = troopActor([cond("frightened", 2)]);
    const a = troopActor([cond("frightened", 1)], [b]);
    b.otherSegments = [a];
    expect(actorConditionValue(a, "frightened")).toBe(2);
    expect(actorConditionValue(b, "frightened")).toBe(2);
    expect(troopConditionValue(a, "frightened")).toBe(2);
  });
  it("absent is 0, a valueless present condition is 1, a non-troop reads its own", () => {
    expect(actorConditionValue(troopActor(), "frightened")).toBe(0);
    expect(actorConditionValue(troopActor([cond("prone")]), "prone")).toBe(1);
    const solo = plain([cond("frightened", 3)]);
    solo.otherSegments = [troopActor([cond("frightened", 4)])];
    expect(actorConditionValue(solo, "frightened")).toBe(3);
  });
  it("reads the system value when .value is absent, and getCondition-only actors", () => {
    expect(actorConditionValue(troopActor([{ slug: "frightened", system: { value: { value: 2 } } }]), "frightened")).toBe(2);
    expect(actorConditionValue({ getCondition: () => ({ value: 3 }) }, "frightened")).toBe(3);
  });
  it("never throws", () => {
    expect(actorConditionValue({ get conditions() { throw new Error("x"); } }, "frightened")).toBe(0);
    expect(actorConditionValue(null, "frightened")).toBe(0);
  });
});

describe("actorIsDeafened is the same read (#3402)", () => {
  it("deafened on the other segment counts; a non-troop does not borrow", () => {
    const other = troopActor([cond("deafened")]);
    expect(actorIsDeafened(troopActor([], [other]))).toBe(true);
    const solo = plain();
    solo.otherSegments = [other];
    expect(actorIsDeafened(solo)).toBe(false);
    expect(actorIsDeafened(null)).toBe(false);
  });
});
