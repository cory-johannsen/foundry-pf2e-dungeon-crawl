import { describe, it, expect } from "vitest";
import { resolveFeatDC, sequenceRequirementsHold } from "../scripts/feat-action-sequences.mjs";
import { lastActionSatisfies } from "../scripts/npc-strike-shapes.mjs";

// #1118: DC resolver and last-action requirement predicates.

const classDc = (value) => ({ dc: { value } });
const caster = (...dcs) => ({ contents: dcs.map((v) => ({ statistic: { dc: { value: v } } })) });

describe("resolveFeatDC", () => {
  it("class: the actor's class DC (the highest of classDCs when there are several)", () => {
    expect(resolveFeatDC({ classDC: classDc(36) }, "class")).toBe(36);
    expect(resolveFeatDC({ classDC: classDc(30), classDCs: { a: classDc(30), b: classDc(34) } }, "class")).toBe(34);
    expect(resolveFeatDC({ system: { attributes: { classDC: { dc: 29 } } } }, "class")).toBe(29);
  });

  it("spell: the highest spell DC across spellcasting entries", () => {
    expect(resolveFeatDC({ spellcasting: caster(28, 41, 33) }, "spell")).toBe(41);
    expect(resolveFeatDC({ spellcasting: [{ statistic: { dc: { value: 22 } } }, { statistic: null }] }, "spell")).toBe(22);
  });

  it("higherOfClassSpell: the higher when both, whichever exists when only one, null when neither", () => {
    expect(resolveFeatDC({ classDC: classDc(36), spellcasting: caster(41) }, "higherOfClassSpell")).toBe(41);
    expect(resolveFeatDC({ classDC: classDc(44), spellcasting: caster(41) }, "higherOfClassSpell")).toBe(44);
    expect(resolveFeatDC({ classDC: classDc(36) }, "higherOfClassSpell")).toBe(36);
    expect(resolveFeatDC({ spellcasting: caster(41) }, "higherOfClassSpell")).toBe(41);
    expect(resolveFeatDC({}, "higherOfClassSpell")).toBeNull();
    expect(resolveFeatDC({ spellcasting: caster() }, "higherOfClassSpell")).toBeNull();
  });

  it("a fixed number resolves to itself; junk and NaN never become a DC", () => {
    expect(resolveFeatDC({}, 27)).toBe(27);
    expect(resolveFeatDC({}, undefined)).toBeNull();
    expect(resolveFeatDC({}, "class")).toBeNull();
    expect(resolveFeatDC({ classDC: classDc(NaN) }, "class")).toBeNull();
    expect(resolveFeatDC(null, "spell")).toBeNull();
    expect(resolveFeatDC({ classDC: classDc(36) }, "bogus")).toBeNull();
  });
});

describe("lastActionSatisfies: lastActionDealtDamage / lastActionWasStrike (#1118)", () => {
  const strike = { limb: "fist", targetId: "orc", hit: true, degree: "success", dealtDamage: true, damageTypes: ["fire"] };
  const last = { type: "strike", index: 0, strike };
  const dealt = [{ type: "lastActionDealtDamage" }];
  const same = [{ type: "lastActionDealtDamage", target: "same" }];

  it("lastActionDealtDamage: true after a damaging Strike", () => {
    expect(lastActionSatisfies(last, dealt)).toBe(true);
  });
  it("false with no record, after a miss, and after a non-Strike action", () => {
    expect(lastActionSatisfies(null, dealt)).toBe(false);
    expect(lastActionSatisfies({ ...last, strike: { ...strike, hit: false, dealtDamage: false } }, dealt)).toBe(false);
    expect(lastActionSatisfies({ type: "stride", index: 1, strike: null }, dealt)).toBe(false);
    expect(lastActionSatisfies({ type: "cast", index: 1, strike: null }, dealt)).toBe(false);
  });
  it('target: "same" needs the chosen target to be the creature that was damaged', () => {
    expect(lastActionSatisfies(last, same, { targetId: "orc" })).toBe(true);
    expect(lastActionSatisfies(last, same, { targetId: "goblin" })).toBe(false);
    expect(lastActionSatisfies(last, same)).toBe(false); // no chosen target to compare
  });
  it("lastActionWasStrike", () => {
    expect(lastActionSatisfies(last, [{ type: "lastActionWasStrike" }])).toBe(true);
    expect(lastActionSatisfies({ type: "multiStrike", index: 0, strike }, [{ type: "lastActionWasStrike" }])).toBe(true);
    expect(lastActionSatisfies({ type: "stride", index: 0, strike: null }, [{ type: "lastActionWasStrike" }])).toBe(false);
    expect(lastActionSatisfies(null, [{ type: "lastActionWasStrike" }])).toBe(false);
  });
  it("regression: the existing predicates are unchanged and an unknown one still fails", () => {
    expect(lastActionSatisfies(last, [{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: "fist" }])).toBe(true);
    expect(lastActionSatisfies(last, [{ type: "lastStrikeDamageType", value: "cold" }])).toBe(false);
    expect(lastActionSatisfies(last, [{ type: "somethingNew" }])).toBe(false);
  });
});

describe("sequenceRequirementsHold", () => {
  const last = { type: "strike", index: 0, strike: { targetId: "orc", hit: true, dealtDamage: true, damageTypes: [] } };
  const target = { id: "orc" };

  it("no requirements always hold (even with no last-action record)", () => {
    expect(sequenceRequirementsHold({ requires: undefined, lastAction: null, target })).toBe(true);
    expect(sequenceRequirementsHold({ requires: [], lastAction: null, target })).toBe(true);
  });
  it("lastActionDealtDamage with target same reads the event log's last event (#1855)", () => {
    const requires = [{ type: "lastActionDealtDamage", target: "same" }];
    const strikeEvent = { kind: "strike", name: "fist", targetIds: ["orc"], damagedIds: ["orc"] };
    expect(sequenceRequirementsHold({ requires, lastEvent: strikeEvent, target })).toBe(true);
    expect(sequenceRequirementsHold({ requires, lastEvent: strikeEvent, target: { id: "goblin" } })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: null, target })).toBe(false);
  });
  it("any damaging action counts: a spell or ability that damaged the target holds (#1855)", () => {
    const requires = [{ type: "lastActionDealtDamage", target: "same" }];
    expect(sequenceRequirementsHold({ requires, lastEvent: { kind: "cast", targetIds: ["orc"], damagedIds: ["orc"] }, target })).toBe(true);
    expect(sequenceRequirementsHold({ requires, lastEvent: { kind: "ability", targetIds: ["orc", "imp"], damagedIds: ["imp", "orc"] }, target })).toBe(true);
  });
  it("a miss, a heal, a non-damaging cast or damage to someone else does not (#1855)", () => {
    const requires = [{ type: "lastActionDealtDamage", target: "same" }];
    expect(sequenceRequirementsHold({ requires, lastEvent: { kind: "strike", targetIds: ["orc"], damagedIds: [] }, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: { kind: "cast", targetIds: ["orc"], damagedIds: [] }, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: { kind: "cast", targetIds: ["orc"], damagedIds: ["goblin"] }, target })).toBe(false);
  });
  it("fails closed on a missing or malformed event, and ignores the Strike-only lastAction record (#1855)", () => {
    const requires = [{ type: "lastActionDealtDamage", target: "same" }];
    expect(sequenceRequirementsHold({ requires, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: undefined, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: {}, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: { damagedIds: "orc" }, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: { damagedIds: [null] }, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: "boom", target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastAction: last, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastEvent: { damagedIds: ["orc"] }, target: null })).toBe(false);
  });
  it("lastActionWasStrike still reads the lastAction record", () => {
    expect(sequenceRequirementsHold({ requires: [{ type: "lastActionWasStrike" }], lastAction: last, target })).toBe(true);
  });
  it("a weapon requirement is only as good as the caller's weapon check; unknown text is not offered", () => {
    const requires = [{ type: "weapon", melee: true }];
    expect(sequenceRequirementsHold({ requires, lastAction: last, target })).toBe(false);
    expect(sequenceRequirementsHold({ requires, lastAction: last, target, weaponMatches: (p) => p.melee === true })).toBe(true);
    expect(sequenceRequirementsHold({ requires: [{ type: "youAreStanding" }], lastAction: last, target })).toBe(false);
  });
  it("never throws", () => {
    expect(sequenceRequirementsHold({ requires: [{ type: "lastActionWasStrike" }], lastAction: undefined, target: null })).toBe(false);
    expect(sequenceRequirementsHold(undefined)).toBe(true);
  });
});
