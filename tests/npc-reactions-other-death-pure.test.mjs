import { describe, it, expect } from "vitest";
import { subjectMatches, isLivingActor, parseHealingFormula, lifesenseRangeFeet, sceneIsShadowPlane } from "../scripts/npc-reactions-death.mjs";
import { reawakenEligible, dueReawakens } from "../scripts/npc-reactions-other-death.mjs";

const base = { sameSide: false, subjectAlive: true, squares: 1, distanceFt: 5, canSee: true, canSense: true };

describe("subjectMatches (#1019)", () => {
  it("relation", () => {
    expect(subjectMatches({ relation: "ally" }, base)).toBe(false);
    expect(subjectMatches({ relation: "ally" }, { ...base, sameSide: true })).toBe(true);
    expect(subjectMatches({ relation: "enemy" }, { ...base, sameSide: true })).toBe(false);
    expect(subjectMatches({ relation: "any" }, { ...base, sameSide: true })).toBe(true);
  });
  it("adjacency and feet range", () => {
    expect(subjectMatches({ relation: "any", within: "adjacent" }, { ...base, squares: 2 })).toBe(false);
    expect(subjectMatches({ relation: "any", within: { feet: 30 } }, { ...base, distanceFt: 30 })).toBe(true);
    expect(subjectMatches({ relation: "any", within: { feet: 30 } }, { ...base, distanceFt: 35 })).toBe(false);
  });
  it("alive, see and sense", () => {
    expect(subjectMatches({ relation: "any", alive: true }, { ...base, subjectAlive: false })).toBe(false);
    expect(subjectMatches({ relation: "any", perception: "see" }, { ...base, canSee: false })).toBe(false);
    expect(subjectMatches({ relation: "any", perception: "sense" }, { ...base, canSense: false })).toBe(false);
  });
  it("no filter never matches", () => {
    expect(subjectMatches(undefined, base)).toBe(false);
  });
});

describe("helpers (#1019)", () => {
  it("living", () => {
    expect(isLivingActor({ system: { traits: { value: ["humanoid"] } } })).toBe(true);
    expect(isLivingActor({ system: { traits: { value: ["undead"] } } })).toBe(false);
    expect(isLivingActor({ system: { traits: { value: ["construct"] } } })).toBe(false);
  });
  it("parses Soul Feast's healing from the real item text", () => {
    expect(parseHealingFormula({ system: { description: { value: "regaining @Damage[2d8[healing]] Hit Points." } } })).toBe("2d8");
    expect(parseHealingFormula({ system: { description: { value: "nothing" } } })).toBeNull();
  });
  it("reads a lifesense range", () => {
    expect(lifesenseRangeFeet({ system: { perception: { senses: [{ type: "darkvision" }, { type: "lifesense", range: 30 }] } } })).toBe(30);
    expect(lifesenseRangeFeet({ system: { perception: { senses: [] } } })).toBeNull();
  });
  it("shadow plane tag", () => {
    expect(sceneIsShadowPlane({ getFlag: (_m, k) => (k === "plane" ? "shadow" : undefined) })).toBe(true);
    expect(sceneIsShadowPlane({ getFlag: () => undefined })).toBe(false);
    expect(sceneIsShadowPlane(null)).toBe(false);
  });
  it("Reawaken! eligibility: willing and not already resurrected", () => {
    const npcSubject = (flag) => ({ actor: { type: "npc" }, token: { getFlag: () => flag } });
    expect(reawakenEligible({ subject: npcSubject(undefined), sameSide: true })).toBe(true);
    expect(reawakenEligible({ subject: npcSubject(undefined), sameSide: false })).toBe(false);
    expect(reawakenEligible({ subject: npcSubject("x"), sameSide: true })).toBe(false);
    expect(reawakenEligible({ subject: { actor: { type: "character" }, token: { getFlag: () => undefined } }, sameSide: false })).toBe(true);
  });
  it("due reawakens by (round, turn)", () => {
    const p = [{ dueAt: { round: 2, turn: 1 } }];
    expect(dueReawakens(p, 2, 0)).toEqual([]);
    expect(dueReawakens(p, 2, 1)).toHaveLength(1);
    expect(dueReawakens(p, 3, 0)).toHaveLength(1);
  });
});
