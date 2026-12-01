import { describe, it, expect } from "vitest";
import {
  improveOneDegree,
  degreeFor,
  better,
  worse,
  saveTraits,
  isHarmfulCondition,
  freeMindOutcome,
  saveReactionApplies,
  adjustGoldenLuck,
  adjustRealityTwist,
  adjustAbrogation,
  adjustCatsLuck,
  adjustShiftFate,
  adjustDistractingFrolic,
  adjustFreeMind,
  runSaveReaction,
} from "../scripts/npc-reactions-saves.mjs";

describe("improveOneDegree (#960)", () => {
  it.each([
    ["criticalFailure", "failure"],
    ["failure", "success"],
    ["success", "criticalSuccess"],
    ["criticalSuccess", "criticalSuccess"],
    ["bogus", "bogus"],
  ])("%s -> %s", (input, expected) => {
    expect(improveOneDegree(input)).toBe(expected);
  });
});

describe("degreeFor (#960, #931's degree arithmetic)", () => {
  it("computes a plain degree from total vs dc", () => {
    expect(degreeFor(20, 15, 10)).toBe("success");
    expect(degreeFor(25, 15, 10)).toBe("criticalSuccess");
    expect(degreeFor(5, 15, 10)).toBe("criticalFailure");
    expect(degreeFor(14, 15, 10)).toBe("failure");
  });
  it("shifts a natural 20 up one step and a natural 1 down one step", () => {
    expect(degreeFor(14, 15, 20)).toBe("success");
    expect(degreeFor(25, 15, 1)).toBe("success");
  });
});

describe("better / worse (#960)", () => {
  it("pick by total; ties keep the first", () => {
    expect(better({ total: 12 }, { total: 18 })).toEqual({ total: 18 });
    expect(worse({ total: 12 }, { total: 18 })).toEqual({ total: 12 });
    const a = { total: 5, id: "a" };
    expect(better(a, { total: 5, id: "b" })).toBe(a);
    expect(worse(a, { total: 5, id: "b" })).toBe(a);
  });
});

describe("saveTraits / isHarmfulCondition (#960)", () => {
  it("strips item:trait: prefixes and dedupes", () => {
    expect(saveTraits(["item:trait:mental", "mental", "Linguistic", "", null]).sort()).toEqual(["linguistic", "mental"]);
  });
  it("harmful conditions only", () => {
    expect(isHarmfulCondition("frightened")).toBe(true);
    expect(isHarmfulCondition("dying")).toBe(false);
    expect(isHarmfulCondition("wounded")).toBe(false);
    expect(isHarmfulCondition("hidden")).toBe(false);
  });
});

describe("per-reaction eligibility and adjustments (#960)", () => {
  it("Golden Luck improves a failure/critical failure and never a success (defense in depth)", () => {
    expect(adjustGoldenLuck({ outcome: "failure" }).outcome).toBe("success");
    expect(adjustGoldenLuck({ outcome: "criticalFailure" }).outcome).toBe("failure");
    expect(adjustGoldenLuck({ outcome: "success" })).toEqual({ outcome: "success", note: null });
    expect(saveReactionApplies("golden-luck", { outcome: "success" })).toBe(false);
    expect(saveReactionApplies("golden-luck", { outcome: "failure" })).toBe(true);
  });
  it("Reality Twist softens only a critical failure", () => {
    expect(adjustRealityTwist({ outcome: "criticalFailure" }).outcome).toBe("failure");
    expect(adjustRealityTwist({ outcome: "failure" }).outcome).toBe("failure");
    expect(saveReactionApplies("reality-twist", { outcome: "failure" })).toBe(false);
    expect(saveReactionApplies("reality-twist", { outcome: "criticalFailure" })).toBe(true);
  });
  it("Abrogation needs the linguistic trait and touches only success / critical failure", () => {
    const t = ["linguistic"];
    expect(adjustAbrogation({ outcome: "success", traits: t }).outcome).toBe("criticalSuccess");
    expect(adjustAbrogation({ outcome: "criticalFailure", traits: t }).outcome).toBe("failure");
    expect(adjustAbrogation({ outcome: "failure", traits: t }).outcome).toBe("failure");
    expect(adjustAbrogation({ outcome: "success", traits: [] })).toBeNull();
    expect(saveReactionApplies("abrogation-of-consequences", { outcome: "success", traits: ["item:trait:linguistic"] })).toBe(true);
    expect(saveReactionApplies("abrogation-of-consequences", { outcome: "failure", traits: t })).toBe(false);
  });
  it("Cat's Luck: Reflex only, keeps the better degree, keeps the original on a worse reroll", () => {
    const base = { outcome: "failure", saveSlug: "reflex", dc: 20, total: 15 };
    const good = adjustCatsLuck(base, { reroll: { total: 25 } });
    expect(good.outcome).toBe("success");
    expect(good.newRoll.total).toBe(25);
    const bad = adjustCatsLuck({ ...base, outcome: "criticalFailure", total: 5 }, { reroll: { total: 2 } });
    expect(bad.outcome).toBe("criticalFailure");
    expect(adjustCatsLuck({ ...base, saveSlug: "will" }, { reroll: { total: 25 } })).toBeNull();
    expect(saveReactionApplies("cats-luck", { ...base, saveSlug: "fortitude" })).toBe(false);
    expect(saveReactionApplies("cats-luck", { ...base, outcome: "success" })).toBe(false);
  });
  it("Cat's Luck prefers the system's own reroll outcome", () => {
    const r = adjustCatsLuck({ outcome: "failure", saveSlug: "reflex", dc: 20, total: 15 }, { reroll: { total: 14, natural: 20, outcome: "success" } });
    expect(r.outcome).toBe("success");
  });
  it("Shift Fate: the lower roll for an opponent of the reactor, the higher for an ally", () => {
    const rolls = { first: { total: 12, outcome: "failure" }, second: { total: 18, outcome: "success" } };
    const foe = adjustShiftFate({ saverIsAllyOfReactor: false, dc: 15, outcome: "failure" }, rolls);
    expect(foe.chosen.total).toBe(12);
    expect(foe.outcome).toBe("failure");
    const friend = adjustShiftFate({ saverIsAllyOfReactor: true, dc: 15, outcome: "failure" }, rolls);
    expect(friend.chosen.total).toBe(18);
    expect(friend.outcome).toBe("success");
  });
  it("Distracting Frolic needs a mental or illusion effect and takes the better roll", () => {
    const rolls = { first: { total: 10, outcome: "failure" }, second: { total: 16, outcome: "success" } };
    expect(adjustDistractingFrolic({ traits: ["mental"], dc: 15 }, rolls).chosen.total).toBe(16);
    expect(adjustDistractingFrolic({ traits: ["illusion"], dc: 15 }, rolls).outcome).toBe("success");
    expect(adjustDistractingFrolic({ traits: [], dc: 15 }, rolls)).toBeNull();
    expect(saveReactionApplies("distracting-frolic", { outcome: "failure", traits: ["fire"] })).toBe(false);
  });
  it("Free Mind adds +4 and turns a success into a critical success", () => {
    expect(freeMindOutcome({ outcome: "success", total: 17, dc: 15 })).toBe("criticalSuccess");
    expect(freeMindOutcome({ outcome: "failure", total: 12, dc: 15 })).toBe("criticalSuccess"); // 16 vs 15 -> success -> critical
    expect(freeMindOutcome({ outcome: "failure", total: 8, dc: 15 })).toBe("failure"); // 12 vs 15
    expect(freeMindOutcome({ outcome: "criticalSuccess", total: 30, dc: 15 })).toBe("criticalSuccess");
    expect(adjustFreeMind({ traits: ["mental"], total: 17, dc: 15, outcome: "success" }).outcome).toBe("criticalSuccess");
    expect(adjustFreeMind({ traits: [], total: 17, dc: 15, outcome: "success" })).toBeNull();
  });
  it("Free Mind is only worth using when +4 improves the degree", () => {
    expect(saveReactionApplies("free-mind", { outcome: "success", total: 17, dc: 15, traits: ["mental"] })).toBe(true);
    expect(saveReactionApplies("free-mind", { outcome: "criticalSuccess", total: 30, dc: 15, traits: ["mental"] })).toBe(false);
    expect(saveReactionApplies("free-mind", { outcome: "failure", total: 5, dc: 20, traits: ["mental"] })).toBe(false);
    expect(saveReactionApplies("free-mind", { outcome: "success", total: 17, dc: 15, traits: ["fire"] })).toBe(false);
  });
});

describe("runSaveReaction (#960)", () => {
  const event = { outcome: "failure", saveSlug: "reflex", dc: 20, total: 15, natural: 8, traits: [], saverIsAllyOfReactor: false };
  it("runs a no-roll reaction without calling reroll", async () => {
    let called = 0;
    const r = await runSaveReaction("golden-luck", event, { reroll: async () => (called++, null) });
    expect(r.outcome).toBe("success");
    expect(called).toBe(0);
  });
  it("rolls once for Cat's Luck and returns the adjusted outcome", async () => {
    let called = 0;
    const r = await runSaveReaction("cats-luck", event, { reroll: async () => (called++, { total: 28, natural: 17, outcome: "success" }) });
    expect(called).toBe(1);
    expect(r.outcome).toBe("success");
  });
  it("returns null (nothing spent) when the reroll cannot be made", async () => {
    expect(await runSaveReaction("cats-luck", event, { reroll: async () => null })).toBeNull();
    expect(await runSaveReaction("shift-fate", event, {})).toBeNull();
  });
  it("Shift Fate against an opponent keeps the lower of the two rolls", async () => {
    const r = await runSaveReaction("shift-fate", { ...event, outcome: "success", total: 22 }, { reroll: async () => ({ total: 10, outcome: "failure" }) });
    expect(r.outcome).toBe("failure");
  });
  it("unknown ids do nothing", async () => {
    expect(await runSaveReaction("nope", event, {})).toBeNull();
  });
});
