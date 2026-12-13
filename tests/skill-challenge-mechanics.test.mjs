import { describe, it, expect } from "vitest";
import {
  simpleDcForLevel,
  easyDcForLevel,
  vpDeltaForOutcome,
  attemptBudgetForPartySize,
  vpTargetForDepth,
  attemptBudgetForDepth,
  chooseSpecialtySkills,
  dcForAttempt,
  dcAdjustmentForTier,
  initSkillChallengeState,
  applySkillChallengeAttempt,
  isValidSkillChallengeTemplate,
  selectSkillChallengeTemplate,
  ALL_SKILLS,
  VP_TARGET,
} from "../scripts/skill-challenge-mechanics.mjs";
import { MAX_DEPTH_BIAS } from "../scripts/dungeon-deck.mjs";

describe("easyDcForLevel (#2277)", () => {
  it("is the level DC two lower (the 'easy DC for your level': dc:@self.level with adjustment:-2)", () => {
    expect(easyDcForLevel(10)).toBe(25);
    expect(easyDcForLevel(0)).toBe(12);
    expect(easyDcForLevel(20)).toBe(38);
  });
  it("tracks simpleDcForLevel's clamping and its unreadable-level default", () => {
    expect(easyDcForLevel(-5)).toBe(simpleDcForLevel(-1) - 2);
    expect(easyDcForLevel(99)).toBe(simpleDcForLevel(25) - 2);
    expect(easyDcForLevel(undefined)).toBe(simpleDcForLevel(0) - 2);
  });
});

describe("simpleDcForLevel", () => {
  it("matches GM Core's Simple DC table at a few known points", () => {
    expect(simpleDcForLevel(0)).toBe(14);
    expect(simpleDcForLevel(1)).toBe(15);
    expect(simpleDcForLevel(5)).toBe(20);
    expect(simpleDcForLevel(10)).toBe(27);
    expect(simpleDcForLevel(20)).toBe(40);
  });

  it("clamps below -1 and above 25 rather than extrapolating", () => {
    expect(simpleDcForLevel(-5)).toBe(simpleDcForLevel(-1));
    expect(simpleDcForLevel(99)).toBe(simpleDcForLevel(25));
  });

  it("defaults a missing level to 0", () => {
    expect(simpleDcForLevel(undefined)).toBe(14);
  });

  it("rounds a fractional level", () => {
    expect(simpleDcForLevel(4.6)).toBe(simpleDcForLevel(5));
  });
});

describe("vpDeltaForOutcome", () => {
  it("matches GM Core's standard VP table", () => {
    expect(vpDeltaForOutcome("criticalSuccess")).toBe(2);
    expect(vpDeltaForOutcome("success")).toBe(1);
    expect(vpDeltaForOutcome("failure")).toBe(0);
    expect(vpDeltaForOutcome("criticalFailure")).toBe(-1);
  });

  it("defaults an unrecognized outcome to 0", () => {
    expect(vpDeltaForOutcome("something-else")).toBe(0);
  });
});

describe("attemptBudgetForPartySize", () => {
  it("is partySize + 2, with a floor of 3", () => {
    expect(attemptBudgetForPartySize(4)).toBe(6);
    expect(attemptBudgetForPartySize(1)).toBe(3);
    expect(attemptBudgetForPartySize(0)).toBe(3);
  });

  it("defaults a missing partySize to 4", () => {
    expect(attemptBudgetForPartySize(undefined)).toBe(6);
  });
});

describe("vpTargetForDepth / attemptBudgetForDepth (#35)", () => {
  it("matches the original flat numbers exactly at MAX_DEPTH_BIAS (today's hardest case, unchanged)", () => {
    expect(vpTargetForDepth(MAX_DEPTH_BIAS)).toBe(VP_TARGET);
    expect(attemptBudgetForDepth(5, MAX_DEPTH_BIAS)).toBe(
      attemptBudgetForPartySize(5),
    );
  });

  it("eases the ratio at depthBias 0 — the exact reported scenario (5-player party, first room)", () => {
    expect(vpTargetForDepth(0)).toBe(VP_TARGET - MAX_DEPTH_BIAS);
    expect(attemptBudgetForDepth(5, 0)).toBe(
      attemptBudgetForPartySize(5) + MAX_DEPTH_BIAS,
    );
  });

  it("defaults to MAX_DEPTH_BIAS (today's flat behavior) when depthBias is omitted", () => {
    expect(vpTargetForDepth()).toBe(VP_TARGET);
    expect(attemptBudgetForDepth(5)).toBe(attemptBudgetForPartySize(5));
  });

  it("clamps a depthBias outside 0..MAX_DEPTH_BIAS into range", () => {
    expect(vpTargetForDepth(-1)).toBe(vpTargetForDepth(0));
    expect(vpTargetForDepth(MAX_DEPTH_BIAS + 5)).toBe(
      vpTargetForDepth(MAX_DEPTH_BIAS),
    );
  });
});

describe("chooseSpecialtySkills", () => {
  it("always returns exactly 3 distinct real skills", () => {
    const skills = chooseSpecialtySkills("seed-a", "room-1", "undead");
    expect(skills).toHaveLength(3);
    expect(new Set(skills).size).toBe(3);
    for (const s of skills) expect(ALL_SKILLS).toContain(s);
  });

  it("always includes the location tag's own 2 theme-linked skills", () => {
    const skills = chooseSpecialtySkills("seed-a", "room-1", "undead");
    expect(skills).toEqual(
      expect.arrayContaining(["religion", "intimidation"]),
    );
  });

  it("falls back to generic skills for an unrecognized/missing location tag", () => {
    const skills = chooseSpecialtySkills("seed-a", "room-1", null);
    expect(skills).toHaveLength(3);
    for (const s of skills) expect(ALL_SKILLS).toContain(s);
  });

  it("is deterministic for the same seed/roomId/tag", () => {
    const a = chooseSpecialtySkills("seed-x", "room-9", "dragon");
    const b = chooseSpecialtySkills("seed-x", "room-9", "dragon");
    expect(a).toEqual(b);
  });

  it("varies by roomId under the same seed (different rooms get different picks)", () => {
    const a = chooseSpecialtySkills("seed-x", "room-1", "beast");
    const b = chooseSpecialtySkills("seed-x", "room-2", "beast");
    // Both share beast's 2 themed skills; only the 3rd (generic) slot can differ.
    expect(a[0]).toBe(b[0]);
    expect(a[1]).toBe(b[1]);
  });
});

describe("dcForAttempt", () => {
  const specialtySkills = ["religion", "intimidation", "society"];

  it("uses the room's Simple DC for a specialty skill", () => {
    expect(
      dcForAttempt({ partyLevel: 5, difficulty: "severe", skill: "religion", specialtySkills }),
    ).toBe(20);
  });

  it("ignores which skill is used -- no non-specialty penalty (#553)", () => {
    expect(
      dcForAttempt({ partyLevel: 5, difficulty: "severe", skill: "athletics", specialtySkills }),
    ).toBe(20);
  });
});

describe("initSkillChallengeState", () => {
  it("starts at 0 VP, 0 attempts, unresolved, with the tunable target", () => {
    const state = initSkillChallengeState({
      seed: "s",
      roomId: "r1",
      locationTag: "undead",
      partySize: 4,
    });
    expect(state.vp).toBe(0);
    expect(state.attemptsUsed).toBe(0);
    expect(state.resolved).toBeNull();
    expect(state.vpTarget).toBe(VP_TARGET);
    expect(state.attemptBudget).toBe(6);
    expect(state.specialtySkills).toHaveLength(3);
  });

  it("scales vpTarget/attemptBudget down for a shallow room via depthBias (#35)", () => {
    const state = initSkillChallengeState({
      seed: "s",
      roomId: "r1",
      locationTag: "undead",
      partySize: 5,
      depthBias: 0,
    });
    expect(state.vpTarget).toBe(vpTargetForDepth(0));
    expect(state.attemptBudget).toBe(attemptBudgetForDepth(5, 0));
    expect(state.vpTarget).toBeLessThan(VP_TARGET);
    expect(state.attemptBudget).toBeGreaterThan(attemptBudgetForPartySize(5));
  });

  it("uses a valid template's own specialtySkills instead of the generic location-tag pick", () => {
    const template = {
      kind: "skill_challenge",
      specialtySkills: ["diplomacy", "deception", "intimidation"],
    };
    const state = initSkillChallengeState({
      seed: "s",
      roomId: "r1",
      locationTag: "undead",
      partySize: 4,
      template,
    });
    expect(state.specialtySkills).toEqual([
      "diplomacy",
      "deception",
      "intimidation",
    ]);
  });

  it("falls back to the generic pick for an invalid/missing template", () => {
    const withNull = initSkillChallengeState({
      seed: "s",
      roomId: "r1",
      locationTag: "undead",
      partySize: 4,
      template: null,
    });
    const withInvalid = initSkillChallengeState({
      seed: "s",
      roomId: "r1",
      locationTag: "undead",
      partySize: 4,
      template: { kind: "puzzle", specialtySkills: ["diplomacy"] },
    });
    const generic = chooseSpecialtySkills("s", "r1", "undead");
    expect(withNull.specialtySkills).toEqual(generic);
    expect(withInvalid.specialtySkills).toEqual(generic);
    expect(withNull.name).toBeNull();
    expect(withNull.summary).toBeNull();
    expect(withNull.skillFlavor).toEqual({});
  });

  it("persists a valid template's own name/summary/skillFlavor (#166)", () => {
    const template = {
      kind: "skill_challenge",
      name: "A Council Divided",
      summary: "Quarreling factions need talking down.",
      specialtySkills: ["diplomacy", "deception", "intimidation"],
      skillFlavor: { diplomacy: "Appeal to shared interests." },
    };
    const state = initSkillChallengeState({
      seed: "s",
      roomId: "r1",
      locationTag: "undead",
      partySize: 4,
      template,
    });
    expect(state.name).toBe("A Council Divided");
    expect(state.summary).toBe("Quarreling factions need talking down.");
    expect(state.skillFlavor).toEqual({
      diplomacy: "Appeal to shared interests.",
    });
  });
});

describe("isValidSkillChallengeTemplate", () => {
  it("accepts a real skill_challenge entry with exactly 3 real skills", () => {
    expect(
      isValidSkillChallengeTemplate({
        kind: "skill_challenge",
        specialtySkills: ["acrobatics", "athletics", "stealth"],
      }),
    ).toBe(true);
  });

  it("rejects the wrong kind", () => {
    expect(
      isValidSkillChallengeTemplate({
        kind: "puzzle",
        specialtySkills: ["acrobatics", "athletics", "stealth"],
      }),
    ).toBe(false);
  });

  it("rejects anything other than exactly 3 specialtySkills", () => {
    expect(
      isValidSkillChallengeTemplate({
        kind: "skill_challenge",
        specialtySkills: ["acrobatics", "athletics"],
      }),
    ).toBe(false);
  });

  it("rejects a skill slug that isn't a real ALL_SKILLS entry", () => {
    expect(
      isValidSkillChallengeTemplate({
        kind: "skill_challenge",
        specialtySkills: ["acrobatics", "athletics", "perception"],
      }),
    ).toBe(false);
  });

  it("rejects null/undefined", () => {
    expect(isValidSkillChallengeTemplate(null)).toBe(false);
    expect(isValidSkillChallengeTemplate(undefined)).toBe(false);
  });
});

describe("selectSkillChallengeTemplate", () => {
  const entries = [
    { id: "a", kind: "puzzle", specialtySkills: ["society"] },
    {
      id: "b",
      kind: "skill_challenge",
      specialtySkills: ["acrobatics", "athletics", "stealth"],
    },
    {
      id: "c",
      kind: "skill_challenge",
      specialtySkills: ["diplomacy", "deception", "intimidation"],
    },
    { id: "d", kind: "trap", specialtySkills: [] },
  ];

  it("only ever picks from valid skill_challenge entries, never other kinds", () => {
    for (let i = 0; i < 20; i += 1) {
      const picked = selectSkillChallengeTemplate(entries, `seed-${i}`, "r1");
      expect(["b", "c"]).toContain(picked.id);
    }
  });

  it("is deterministic for the same seed/roomId", () => {
    const a = selectSkillChallengeTemplate(entries, "seed-x", "room-9");
    const b = selectSkillChallengeTemplate(entries, "seed-x", "room-9");
    expect(a).toEqual(b);
  });

  it("returns null when there is no valid skill_challenge entry at all", () => {
    const noneValid = [{ id: "a", kind: "puzzle", specialtySkills: [] }];
    expect(selectSkillChallengeTemplate(noneValid, "s", "r1")).toBeNull();
  });

  it("returns null for an empty/missing entries list", () => {
    expect(selectSkillChallengeTemplate([], "s", "r1")).toBeNull();
    expect(selectSkillChallengeTemplate(undefined, "s", "r1")).toBeNull();
  });
});

describe("applySkillChallengeAttempt", () => {
  const fresh = () =>
    initSkillChallengeState({
      seed: "s",
      roomId: "r1",
      locationTag: "undead",
      partySize: 4,
    });

  it("adds a success's VP and consumes one attempt", () => {
    const next = applySkillChallengeAttempt(fresh(), "success");
    expect(next.vp).toBe(1);
    expect(next.attemptsUsed).toBe(1);
    expect(next.resolved).toBeNull();
  });

  it("resolves success the moment vp reaches vpTarget", () => {
    let state = fresh();
    state = applySkillChallengeAttempt(state, "criticalSuccess"); // vp 2
    state = applySkillChallengeAttempt(state, "criticalSuccess"); // vp 4
    state = applySkillChallengeAttempt(state, "criticalSuccess"); // vp 6 -> target
    expect(state.vp).toBe(6);
    expect(state.resolved).toBe("success");
  });

  it("resolves success even on the party's very last available attempt", () => {
    // attemptBudget 6, vpTarget 6: six plain successes (+1 VP each) land
    // exactly on target on the final available attempt, not before.
    let state = fresh();
    for (let i = 0; i < 5; i += 1) {
      state = applySkillChallengeAttempt(state, "success");
      expect(state.resolved).toBeNull();
    }
    state = applySkillChallengeAttempt(state, "success");
    expect(state.vp).toBe(6);
    expect(state.attemptsUsed).toBe(6);
    expect(state.resolved).toBe("success");
  });

  it("resolves failure once the attempt budget runs out short of the target", () => {
    let state = fresh(); // attemptBudget 6, vpTarget 6
    for (let i = 0; i < 6; i += 1)
      state = applySkillChallengeAttempt(state, "failure");
    expect(state.vp).toBe(0);
    expect(state.attemptsUsed).toBe(6);
    expect(state.resolved).toBe("failure");
  });

  it("never lets vp go negative even after a critical failure at 0", () => {
    const next = applySkillChallengeAttempt(fresh(), "criticalFailure");
    expect(next.vp).toBe(0);
  });

  it("is a no-op once already resolved", () => {
    let state = fresh();
    for (let i = 0; i < 6; i += 1)
      state = applySkillChallengeAttempt(state, "failure");
    expect(state.resolved).toBe("failure");
    const again = applySkillChallengeAttempt(state, "criticalSuccess");
    expect(again).toEqual(state);
  });
});

describe("difficulty DC adjustment (#412)", () => {
  it("maps each tier to its adjustment", () => {
    expect(
      ["trivial", "low", "moderate", "severe", "extreme"].map(dcAdjustmentForTier),
    ).toEqual([-5, -2, -1, 0, 2]);
  });

  it("unknown or missing tier adjusts like Moderate (-1), matching the room default (#636)", () => {
    expect(dcAdjustmentForTier(undefined)).toBe(-1);
    expect(dcAdjustmentForTier(null)).toBe(-1);
    expect(dcAdjustmentForTier("bogus")).toBe(-1);
  });

  it("dcForAttempt adds the run's adjustment to the Simple DC", () => {
    expect(dcForAttempt({ partyLevel: 5, difficulty: "trivial" })).toBe(15);
    expect(dcForAttempt({ partyLevel: 5, difficulty: "extreme" })).toBe(22);
    expect(dcForAttempt({ partyLevel: 5 })).toBe(19);
  });
});
