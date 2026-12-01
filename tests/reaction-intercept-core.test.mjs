import { describe, it, expect } from "vitest";
import {
  decideAcBonus,
  decideShieldBlock,
  decideConditionNegation,
  hasPhysicalDamage,
} from "../scripts/reaction-intercept-core.mjs";
import { reactionDefById } from "../scripts/npc-reactions.mjs";

const opt = (id, ctx = {}) => ({ reactor: { id: `r-${id}` }, def: reactionDefById(id), ctx });

describe("decideAcBonus (#963)", () => {
  const wing = reactionDefById("wing-deflection") ?? null;
  it("only fires when the bonus turns the hit into a miss", () => {
    const o = opt("wing-deflection", { isPhysicalRanged: true });
    expect(wing?.kind).toBe("acBonus");
    const hit = { rollTotal: 18, dcValue: 18, natural: 12, outcome: "success" };
    const r = decideAcBonus([o], hit);
    expect(r.newDegree).toBe("failure");
    expect(r.bonus).toBe(2);
    expect(r.option.reactor.id).toBe("r-wing-deflection");
  });
  it("returns null when the hit survives the bonus", () => {
    const o = opt("wing-deflection");
    expect(decideAcBonus([o], { rollTotal: 25, dcValue: 18, natural: 12, outcome: "success" })).toBeNull();
  });
  it("returns null for a miss, a natural-20 that stays a hit, and no options", () => {
    const o = opt("wing-deflection");
    expect(decideAcBonus([o], { rollTotal: 10, dcValue: 18, natural: 3, outcome: "failure" })).toBeNull();
    expect(decideAcBonus([o], { rollTotal: 18, dcValue: 18, natural: 20, outcome: "criticalSuccess" })).toBeNull();
    expect(decideAcBonus([], { rollTotal: 18, dcValue: 18, outcome: "success" })).toBeNull();
  });
});

describe("decideShieldBlock (#963)", () => {
  const sb = () => opt("shield-block", { shieldHardness: 5 });
  it("blocks a physical weapon attack whose damage exceeds Hardness", () => {
    const r = decideShieldBlock([sb()], { itemType: "weapon", damageTypes: ["slashing"], incomingDamage: 9 });
    expect(r?.def.id).toBe("shield-block");
  });
  it("skips non-attacks, non-physical damage and damage within Hardness", () => {
    expect(decideShieldBlock([sb()], { itemType: "spell", damageTypes: ["slashing"], incomingDamage: 9 })).toBeNull();
    expect(decideShieldBlock([sb()], { itemType: "weapon", damageTypes: ["fire"], incomingDamage: 9 })).toBeNull();
    expect(decideShieldBlock([sb()], { itemType: "weapon", damageTypes: ["slashing"], incomingDamage: 4 })).toBeNull();
  });
  it("hasPhysicalDamage", () => {
    expect(hasPhysicalDamage(["fire", "piercing"])).toBe(true);
    expect(hasPhysicalDamage([])).toBe(false);
  });
});

describe("decideConditionNegation (#963)", () => {
  it("returns the negate option, ignoring other kinds", () => {
    const neg = { reactor: { id: "a" }, def: { id: "x", kind: "conditionNegate", priority: 1, policy: () => true }, ctx: {} };
    expect(decideConditionNegation([opt("shield-block"), neg])).toBe(neg);
    expect(decideConditionNegation([])).toBeNull();
  });
});
