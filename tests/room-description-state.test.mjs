import { describe, it, expect } from "vitest";
import {
  getRunState,
  ensureNarrativeState,
  ensureSkillChallenge,
  ensurePuzzleState,
  applySkillChallengeCustomization,
  applyNarrativeCustomization,
  getPendingSkillChallengeCustomization,
  getPendingNarrativeCustomization,
  cleanPlayerDescription,
  roomPlayerDescription,
  markDescriptionShown,
} from "../scripts/dungeon-runner.mjs";
import { initSkillChallengeState } from "../scripts/skill-challenge-mechanics.mjs";
import { initPuzzleState } from "../scripts/puzzle-mechanics.mjs";

function stub(rooms) {
  let store = { dungeonRuns: { s: { rooms, history: [], edges: {} } } };
  return {
    get: (m, k) => store[k],
    set: (m, k, v) => {
      store = { ...store, [k]: v };
    },
  };
}
const TEMPLATE = {
  kind: "skill_challenge",
  specialtySkills: ["acrobatics", "athletics", "stealth"],
  name: "N",
  summary: "GM only",
  playerDescription: "X",
};
const SP = {
  archetype: "lore",
  name: "The Example",
  summary: "GM only",
  playerDescription: "  What you see.  ",
};

describe("#1267 state", () => {
  it("initSkillChallengeState copies playerDescription and flags unshown", () => {
    const s = initSkillChallengeState({ seed: "a", roomId: "r", locationTag: "x", partySize: 4, template: TEMPLATE });
    expect(s.playerDescription).toBe("X");
    expect(s.descriptionShown).toBe(false);
    const g = initSkillChallengeState({ seed: "a", roomId: "r", locationTag: "x", partySize: 4 });
    expect(g.playerDescription).toBeNull();
  });
  it("initPuzzleState carries playerDescription and descriptionShown", () => {
    const p = initPuzzleState({ hintChecks: [{ skill: "Arcana", dc: 10, hint: "h" }], playerDescription: "P" });
    expect(p.playerDescription).toBe("P");
    expect(p.descriptionShown).toBe(false);
  });
  it("ensureNarrativeState copies (cleaned) playerDescription or null", async () => {
    const settingsRef = stub({ r: { id: "r", kind: "narrative" } });
    await ensureNarrativeState("s", "r", { setpiece: SP }, { settingsRef });
    const n = getRunState("s", { settingsRef }).rooms.r.narrative;
    expect(n.playerDescription).toBe("What you see.");
    expect(n.descriptionShown).toBe(false);
    const ref2 = stub({ r: { id: "r", kind: "narrative" } });
    await ensureNarrativeState("s", "r", { setpiece: { ...SP, playerDescription: undefined } }, { settingsRef: ref2 });
    expect(getRunState("s", { settingsRef: ref2 }).rooms.r.narrative.playerDescription).toBeNull();
  });
  it("cleanPlayerDescription trims, caps and rejects blanks", () => {
    expect(cleanPlayerDescription("  New text  ")).toBe("New text");
    expect(cleanPlayerDescription("a".repeat(700))).toHaveLength(600);
    for (const v of ["", "   ", 5, null, undefined]) expect(cleanPlayerDescription(v)).toBeNull();
  });
  it("applySkillChallengeCustomization / applyNarrativeCustomization clean and keep", async () => {
    const settingsRef = stub({ r: { id: "r", kind: "skill_challenge" } });
    await ensureSkillChallenge("s", "r", { seed: "a", locationTag: "x", partySize: 4, depthBias: 1, template: TEMPLATE }, { settingsRef });
    await applySkillChallengeCustomization("s", "r", { playerDescription: "  New text  " }, { settingsRef });
    expect(getRunState("s", { settingsRef }).rooms.r.challenge.playerDescription).toBe("New text");
    await applySkillChallengeCustomization("s", "r", { playerDescription: "a".repeat(700) }, { settingsRef });
    expect(getRunState("s", { settingsRef }).rooms.r.challenge.playerDescription).toHaveLength(600);
    await applySkillChallengeCustomization("s", "r", { playerDescription: "  " }, { settingsRef });
    expect(getRunState("s", { settingsRef }).rooms.r.challenge.playerDescription).toHaveLength(600);

    const ref2 = stub({ r: { id: "r", kind: "narrative" } });
    await ensureNarrativeState("s", "r", { setpiece: SP }, { settingsRef: ref2 });
    await applyNarrativeCustomization("s", "r", { playerDescription: "  Fresh " }, { settingsRef: ref2 });
    expect(getRunState("s", { settingsRef: ref2 }).rooms.r.narrative.playerDescription).toBe("Fresh");
    await applyNarrativeCustomization("s", "r", { playerDescription: 7 }, { settingsRef: ref2 });
    expect(getRunState("s", { settingsRef: ref2 }).rooms.r.narrative.playerDescription).toBe("Fresh");
  });
  it("pending reads include playerDescription", async () => {
    const settingsRef = stub({ r: { id: "r", kind: "skill_challenge" } });
    await ensureSkillChallenge("s", "r", { seed: "a", locationTag: "x", partySize: 4, depthBias: 1, template: TEMPLATE }, { settingsRef });
    expect(getPendingSkillChallengeCustomization("s", { settingsRef }).playerDescription).toBe("X");
    const ref2 = stub({ r: { id: "r", kind: "narrative" } });
    await ensureNarrativeState("s", "r", { setpiece: SP }, { settingsRef: ref2 });
    expect(getPendingNarrativeCustomization("s", { settingsRef: ref2 }).playerDescription).toBe("What you see.");
  });
});

describe("#1267 roomPlayerDescription", () => {
  it("reads per kind, persisted over setpiece, never summary", () => {
    expect(roomPlayerDescription({ kind: "puzzle", puzzle: { playerDescription: "p" } })).toBe("p");
    expect(roomPlayerDescription({ kind: "skill_challenge", challenge: { playerDescription: "c" } })).toBe("c");
    expect(roomPlayerDescription({ kind: "narrative", narrative: { playerDescription: "n" } })).toBe("n");
    expect(roomPlayerDescription({ kind: "puzzle", puzzle: { playerDescription: "p" } }, { playerDescription: "t" })).toBe("p");
    expect(roomPlayerDescription({ kind: "puzzle", puzzle: {} }, { playerDescription: "t" })).toBe("t");
    expect(roomPlayerDescription({ kind: "narrative", narrative: { summary: "secret" } })).toBeNull();
    expect(roomPlayerDescription({ kind: "puzzle", puzzle: { playerDescription: "  " } })).toBeNull();
    expect(roomPlayerDescription({ kind: "treasure" })).toBeNull();
    expect(roomPlayerDescription(null)).toBeNull();
  });
});

describe("#1267 markDescriptionShown", () => {
  const room = () => ({ r: { id: "r", kind: "narrative", narrative: { playerDescription: "d", descriptionShown: false } } });
  it("true once, then false", async () => {
    const settingsRef = stub(room());
    expect(await markDescriptionShown("s", "r", "narrative", { settingsRef })).toBe(true);
    expect(await markDescriptionShown("s", "r", "narrative", { settingsRef })).toBe(false);
    expect(getRunState("s", { settingsRef }).rooms.r.narrative.descriptionShown).toBe(true);
  });
  it("concurrent callers: exactly one wins", async () => {
    const settingsRef = stub(room());
    const r = await Promise.all([
      markDescriptionShown("s", "r", "narrative", { settingsRef }),
      markDescriptionShown("s", "r", "narrative", { settingsRef }),
      markDescriptionShown("s", "r", "narrative", { settingsRef }),
    ]);
    expect(r.filter(Boolean)).toHaveLength(1);
  });
  it("false without a description, unknown room/run/kind", async () => {
    const settingsRef = stub({ r: { id: "r", kind: "narrative", narrative: { descriptionShown: false } } });
    expect(await markDescriptionShown("s", "r", "narrative", { settingsRef })).toBe(false);
    expect(getRunState("s", { settingsRef }).rooms.r.narrative.descriptionShown).toBe(false);
    expect(await markDescriptionShown("s", "nope", "narrative", { settingsRef })).toBe(false);
    expect(await markDescriptionShown("zz", "r", "narrative", { settingsRef })).toBe(false);
    expect(await markDescriptionShown("s", "r", "trap", { settingsRef })).toBe(false);
  });
  it("a failed persist releases the claim so a retry can win", async () => {
    let fail = true;
    let store = { dungeonRuns: { s: { rooms: room() } } };
    const settingsRef = {
      get: (m, k) => store[k],
      set: (m, k, v) => {
        if (fail) throw new Error("boom");
        store = { ...store, [k]: v };
      },
    };
    await expect(markDescriptionShown("s", "r", "narrative", { settingsRef })).rejects.toThrow("boom");
    fail = false;
    expect(await markDescriptionShown("s", "r", "narrative", { settingsRef })).toBe(true);
  });
  it("works for puzzle and skill_challenge keys", async () => {
    const settingsRef = stub({
      p: { id: "p", kind: "puzzle", puzzle: { playerDescription: "d", descriptionShown: false } },
      c: { id: "c", kind: "skill_challenge", challenge: { playerDescription: "d", descriptionShown: false } },
    });
    expect(await markDescriptionShown("s", "p", "puzzle", { settingsRef })).toBe(true);
    expect(await markDescriptionShown("s", "c", "skill_challenge", { settingsRef })).toBe(true);
  });
});
