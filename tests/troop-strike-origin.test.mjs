// #4384 Task 3: strikeOrigin, the one call the Strike executors make. Real Giant Ant Army pack data through tests/helpers/troop-fixture.mjs; the live
// shape of a troop is checked both ways: `combatant.tokens` holding every segment (#2530) and holding ONE entry with the others reachable only through
// `actor.otherSegments` (#3047, Oprak Firestorm Battalion).
import { describe, it, expect, vi } from "vitest";
import { strikeOrigin } from "../scripts/troop-strike-origin.mjs";
import { troopCombatant, plainCombatant, makeCombat } from "./helpers/troop-fixture.mjs";

const strikeOf = (name) => ({ slug: "jaws", label: "Jaws", item: { slug: "jaws", name: "Jaws" }, variants: [{ roll: vi.fn(), tag: name }] });
const withStrikes = (ant) => ant.actors.forEach((a, i) => { a.system.actions = [strikeOf(`seg${i}`)]; });
const base = () => {
  const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
  const ant = troopCombatant("ant", [[6, 0], [6, 4]]);
  withStrikes(ant);
  const combat = makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]);
  return { pc, ant, combat };
};
const deps = (over = {}) => ({ coverInputFor: vi.fn(() => ({})), coverBetween: vi.fn(() => ({ bonus: 0 })), isFlankingFrom: () => false, ...over });

describe("strikeOrigin", () => {
  it("a non-troop attacker: itself and its own strike, nothing asked", () => {
    const pc = plainCombatant("pc", 0, 0);
    const tgt = plainCombatant("t", 3, 0);
    const strike = strikeOf("x");
    const d = deps({ isFlankingFrom: vi.fn(() => true) });
    const r = strikeOrigin(makeCombat([pc, tgt], [pc.token, tgt.token]), pc, tgt, strike, d);
    expect(r.attacker).toBe(pc);
    expect(r.strike).toBe(strike);
    expect(d.isFlankingFrom).not.toHaveBeenCalled();
  });
  it("a troop whose SECOND segment flanks: the second segment's view and the second actor's own Strike", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps({ isFlankingFrom: (t) => t.id === "t-ant-1" }));
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
    expect(r.attacker.token).toBe(ant.tokens[1]);
    expect(r.attacker.actor).toBe(ant.actors[1]);
    expect(r.attacker.id).toBe("ant"); // everything else reads through to the real combatant
    expect(r.strike).toBe(ant.actors[1].system.actions[0]);
    expect(r.strike).not.toBe(own);
  });
  it("nothing flanks and cover is equal: the combatant and its own strike, as today", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps());
    expect(r.attacker).toBe(ant.combatant);
    expect(r.strike).toBe(own);
  });
  it("the FIRST (own) segment flanks: unchanged (no view, no swap)", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps({ isFlankingFrom: (t) => t.id === "t-ant-0" }));
    expect(r.attacker).toBe(ant.combatant);
    expect(r.strike).toBe(own);
  });
  it("no flank but the second segment has the least cover: it is picked for cover", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const ranks = { "t-ant-0": 2, "t-ant-1": 0 };
    const d = deps({ coverInputFor: vi.fn((_c, att) => ({ id: att.token.id })), coverBetween: vi.fn((i) => ({ bonus: ranks[i.id] })) });
    const r = strikeOrigin(combat, ant.combatant, pc, own, d);
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
    expect(r.strike).toBe(ant.actors[1].system.actions[0]);
  });
  it("the second actor has no matching Strike (data drift): the combatant's own Strike is rolled, but the cover/flank view is still the picked segment", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    ant.actors[1].system.actions = [];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps({ isFlankingFrom: (t) => t.id === "t-ant-1" }));
    expect(r.strike).toBe(own);
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
  });
  it("matches the segment's Strike by slug, else by item name", () => {
    const { pc, ant, combat } = base();
    const own = { slug: undefined, label: "Bite", item: { name: "Bite" }, variants: [{}] };
    ant.combatant.actor.system.actions = [own];
    const other = { label: "Bite", item: { name: "Bite" }, variants: [{}] };
    ant.actors[1].system.actions = [{ label: "Jaws", item: { slug: "jaws", name: "Jaws" }, variants: [{}] }, other];
    expect(strikeOrigin(combat, ant.combatant, pc, own, deps({ isFlankingFrom: (t) => t.id === "t-ant-1" })).strike).toBe(other);
  });
  it("LIVE shape #3047: combatant.tokens holds ONE entry, the other segment only via actor.otherSegments (its own token on actor.token)", () => {
    const { pc, ant, combat } = base();
    ant.actors.forEach((a, i) => { a.token = ant.tokens[i]; });
    Object.defineProperty(ant.combatant, "tokens", { get: () => [ant.tokens[0]] });
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps({ isFlankingFrom: (t) => t.id === "t-ant-1" }));
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
    expect(r.strike).toBe(ant.actors[1].system.actions[0]);
  });
  it("a one-segment troop is untouched", () => {
    const pc = plainCombatant("pc", 0, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[6, 0]]);
    withStrikes(ant);
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]), ant.combatant, pc, own, deps({ isFlankingFrom: () => true }));
    expect(r.attacker).toBe(ant.combatant);
  });
  it("a TROOP TARGET is still one segment: only the attacker side is picked", () => {
    const pc = plainCombatant("pc", 0, 0);
    const ant = troopCombatant("ant", [[6, 0], [6, 4]]);
    const own = pc.actor.system.actions = [strikeOf("pc")];
    const d = deps({ isFlankingFrom: vi.fn(() => true) });
    const r = strikeOrigin(makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]), pc, ant.combatant, own[0], d);
    expect(r.attacker).toBe(pc);
    expect(d.isFlankingFrom).not.toHaveBeenCalled();
  });
  it("any throw leaves the attack as it is today (never blocks the attack)", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps({ isFlankingFrom: () => { throw new Error("x"); }, coverInputFor: () => { throw new Error("y"); } }));
    expect(r.attacker).toBe(ant.combatant);
    expect(r.strike).toBe(own);
    expect(() => strikeOrigin(undefined, undefined, undefined, undefined, undefined)).not.toThrow();
  });
  it("matches the segment's Strike by slug even when the segment's item is named differently", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const renamed = { slug: "jaws", label: "Mandibles", item: { slug: "jaws", name: "Mandibles" }, variants: [{}] };
    ant.actors[1].system.actions = [renamed];
    expect(strikeOrigin(combat, ant.combatant, pc, own, deps({ isFlankingFrom: (t) => t.id === "t-ant-1" })).strike).toBe(renamed);
  });
  it("a throwing getter on the combatant (outside every callback) leaves the attack as it is", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const hostile = new Proxy(ant.combatant, { get(t, k) { if (k === "actor") throw new Error("boom"); return Reflect.get(t, k); } });
    const r = strikeOrigin(combat, hostile, pc, own, deps());
    expect(r.attacker).toBe(hostile);
    expect(r.strike).toBe(own);
  });
  it("the default flank test asks pf2e's Token#isFlanking of the segment's placeable with the target's placeable and the segment actor's reach", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const asked = [];
    ant.tokens[1].object = { isFlanking: (t, o) => (asked.push([t, o]), true) };
    ant.tokens[0].object = { isFlanking: () => false };
    pc.token.object = { id: "placeable-pc" };
    ant.actors[1].getReach = vi.fn(() => 10);
    const r = strikeOrigin(combat, ant.combatant, pc, own, { coverInputFor: () => ({}), coverBetween: () => ({ bonus: 0 }) });
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
    expect(asked).toEqual([[pc.token.object, { reach: 10 }]]);
    expect(ant.actors[1].getReach).toHaveBeenCalledWith({ action: "attack", weapon: ant.actors[1].system.actions[0].item });
  });
  it("a segment with no placeable (no canvas) does not flank", () => {
    const { pc, ant, combat } = base();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, { coverInputFor: () => ({}), coverBetween: () => ({ bonus: 0 }) });
    expect(r.attacker).toBe(ant.combatant);
  });
});

describe("strikeOrigin: only a segment in reach may attack (#4435)", () => {
  const later = () => {
    const pc = plainCombatant("pc", 7, 0, { disposition: 1 });
    const ant = troopCombatant("ant", [[0, 0], [5, 0], [5, 4]]);
    withStrikes(ant);
    return { pc, ant, combat: makeCombat([pc, ant.combatant], [pc.token, ...ant.tokens]) };
  };
  const reaching = (...ids) => ({ reachingTokens: (tokens) => tokens.filter((t) => ids.includes(t.id)) });
  it("the target is in reach of the SECOND segment only: that segment attacks, even though the first is the fallback", () => {
    const { pc, ant, combat } = later();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps(reaching("t-ant-1")));
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
    expect(r.strike).toBe(ant.actors[1].system.actions[0]);
  });
  it("a flanking segment OUT of reach is not picked over an in-reach one", () => {
    const { pc, ant, combat } = later();
    const r = strikeOrigin(combat, ant.combatant, pc, ant.combatant.actor.system.actions[0], deps({ ...reaching("t-ant-1"), isFlankingFrom: (t) => t.id === "t-ant-2" }));
    expect(r.attacker.segmentTokenId).toBe("t-ant-1");
  });
  it("among several in-reach segments the flank/cover pick still applies", () => {
    const { pc, ant, combat } = later();
    const r = strikeOrigin(combat, ant.combatant, pc, ant.combatant.actor.system.actions[0], deps({ ...reaching("t-ant-1", "t-ant-2"), isFlankingFrom: (t) => t.id === "t-ant-2" }));
    expect(r.attacker.segmentTokenId).toBe("t-ant-2");
  });
  it("the primary alone in reach: unchanged (itself and its own Strike)", () => {
    const { pc, ant, combat } = later();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps(reaching("t-ant-0")));
    expect(r.attacker).toBe(ant.combatant);
    expect(r.strike).toBe(own);
  });
  it("no segment in reach (a stale pick): today's behaviour, never a block", () => {
    const { pc, ant, combat } = later();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps({ ...reaching(), isFlankingFrom: (t) => t.id === "t-ant-2" })); // a flanking segment exists, but none is in reach: no pick at all
    expect(r.attacker).toBe(ant.combatant);
    expect(r.strike).toBe(own);
  });
  it("a throwing reach filter: today's behaviour", () => {
    const { pc, ant, combat } = later();
    const own = ant.combatant.actor.system.actions[0];
    const r = strikeOrigin(combat, ant.combatant, pc, own, deps({ reachingTokens: () => { throw new Error("x"); } }));
    expect(r.attacker).toBe(ant.combatant);
  });
  it("without a reach filter the pick is as #4384 made it (every segment eligible)", () => {
    const { pc, ant, combat } = later();
    const r = strikeOrigin(combat, ant.combatant, pc, ant.combatant.actor.system.actions[0], deps({ isFlankingFrom: (t) => t.id === "t-ant-2" }));
    expect(r.attacker.segmentTokenId).toBe("t-ant-2");
  });
});
