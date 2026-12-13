import { describe, it, expect } from "vitest";
import {
  decideAcBonus,
  decideShieldBlock,
  decideConditionNegation,
  decideSaveAdjustment,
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

// #1392: deterministic save-outcome decision. Options have the live collector shape
// (collectSaveReactionOptions): { reactor, def, ctx: { item, event, saverIsAllyOfReactor, subject } }.
describe("decideSaveAdjustment (#1392)", () => {
  const sopt = (id, over = {}) => ({ reactor: { id: `r-${id}` }, def: reactionDefById(id), ctx: { item: {}, saverIsAllyOfReactor: true, ...over } });
  const failure = { outcome: "failure", total: 12, natural: 6, dc: 20, saveSlug: "reflex", traits: [] };

  it("Golden Luck improves a failed save one degree", () => {
    const r = decideSaveAdjustment([sopt("golden-luck")], failure);
    expect(r).toMatchObject({ newDegree: "success" });
    expect(r.option.def.id).toBe("golden-luck");
    expect(decideSaveAdjustment([sopt("golden-luck")], { ...failure, outcome: "criticalFailure" }).newDegree).toBe("failure");
  });

  it("returns null when the degree cannot improve (a success for Golden Luck, a critical success for anything)", () => {
    expect(decideSaveAdjustment([sopt("golden-luck")], { ...failure, outcome: "success", total: 22 })).toBeNull();
    expect(decideSaveAdjustment([sopt("golden-luck"), sopt("reality-twist")], { ...failure, outcome: "criticalSuccess", total: 40 })).toBeNull();
  });

  it("never picks a reroll or counteract reaction (those stay on #1035's Check.roll path)", () => {
    const rerolls = ["cats-luck", "shift-fate", "distracting-frolic", "capture-spell", "reflect-spell"].map((id) => sopt(id));
    expect(decideSaveAdjustment(rerolls, { ...failure, traits: ["mental"] })).toBeNull();
  });

  it("prefers the higher priority among eligible options", () => {
    const r = decideSaveAdjustment([sopt("free-mind"), sopt("golden-luck")], { ...failure, traits: ["mental"] });
    expect(r.option.def.id).toBe("golden-luck");
  });

  it("skips a higher-priority option that does not change the degree and takes the next that does", () => {
    // Reality Twist (priority 9) only acts on a critical failure; Free Mind's +4 turns 14 vs 15 into a success,
    // which Free Mind itself raises to a critical success ("if the ally rolls a success, they get a critical success").
    const r = decideSaveAdjustment([sopt("reality-twist"), sopt("free-mind")], { ...failure, total: 14, dc: 15, traits: ["mental"] });
    expect(r.option.def.id).toBe("free-mind");
    expect(r.newDegree).toBe("criticalSuccess");
  });

  it("Free Mind turns a success on a mental save into a critical success; Abrogation needs the linguistic trait", () => {
    const success = { ...failure, outcome: "success", total: 22, dc: 20, traits: ["mental"] };
    expect(decideSaveAdjustment([sopt("free-mind")], success).newDegree).toBe("criticalSuccess");
    expect(decideSaveAdjustment([sopt("abrogation-of-consequences")], { ...success, traits: [] })).toBeNull();
    expect(decideSaveAdjustment([sopt("abrogation-of-consequences")], { ...success, traits: ["linguistic"] }).newDegree).toBe("criticalSuccess");
  });

  it("a character-derived saveBonus row (Leshy Superstition) recomputes the total with its bonus", () => {
    const def = { id: "character-derived-x", kind: "saveBonus", priority: 5, bonus: 1, bonusType: "circumstance", triggers: ["saveRolled"], policy: () => true };
    const ev = { ...failure, total: 14, dc: 15, traits: ["arcane"] };
    const r = decideSaveAdjustment([{ reactor: { id: "r" }, def, ctx: {} }], ev);
    expect(r).toMatchObject({ newDegree: "success" });
    expect(r.total).toBe(15);
    expect(decideSaveAdjustment([{ reactor: { id: "r" }, def, ctx: {} }], { ...ev, total: 12 })).toBeNull();
  });

  it("returns null for no options, no event, and options that throw", () => {
    expect(decideSaveAdjustment([], failure)).toBeNull();
    expect(decideSaveAdjustment(undefined, failure)).toBeNull();
    expect(decideSaveAdjustment([sopt("golden-luck")], null)).toBeNull();
    expect(decideSaveAdjustment([{ reactor: {}, def: null, ctx: {} }], failure)).toBeNull();
  });
});
