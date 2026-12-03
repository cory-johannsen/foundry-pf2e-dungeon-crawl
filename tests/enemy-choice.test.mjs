import { describe, it, expect } from "vitest";
import {
  ENEMY_CHOICE_SCORES,
  unableToChoose,
  ironCommandDice,
  ironCommandExtraSpiritDamage,
  glimpseEnemyPolicy,
  ironCommandEnemyPolicy,
  chooseEnemyOutcomeByPolicy,
} from "../scripts/enemy-choice.mjs";

describe("ENEMY_CHOICE_SCORES", () => {
  it("is frozen with the documented constants", () => {
    expect(Object.isFrozen(ENEMY_CHOICE_SCORES)).toBe(true);
    expect(ENEMY_CHOICE_SCORES.glimpseEnfeeblePenalty).toBe(6);
    expect(ENEMY_CHOICE_SCORES.ironCommandKneelPenalty).toBe(5);
  });
});

describe("unableToChoose", () => {
  it("is true for the mindless trait", () => {
    expect(unableToChoose({ traits: ["mindless"], conditions: [] })).toBe(true);
  });
  it.each(["unconscious", "paralyzed", "dead"])("is true for %s", (c) => {
    expect(unableToChoose({ traits: [], conditions: [c] })).toBe(true);
  });
  it("is false for a normal enemy", () => {
    expect(unableToChoose({ traits: ["humanoid"], conditions: ["prone"] })).toBe(false);
    expect(unableToChoose({})).toBe(false);
    expect(unableToChoose(null)).toBe(false);
  });
});

describe("ironCommandDice / extra spirit damage", () => {
  it.each([
    [1, 1], [4, 1], [5, 2], [8, 2], [9, 3], [11, 3], [12, 4], [15, 4],
    [16, 5], [18, 5], [19, 6], [20, 6],
    [0, 1], [-3, 1], [NaN, 1], [undefined, 1],
  ])("level %s -> %sd6", (level, dice) => {
    expect(ironCommandDice(level)).toBe(dice);
  });
  it.each([[1, 1], [8, 1], [9, 2], [15, 2], [16, 3], [20, 3]])(
    "level %s -> +%s spirit",
    (level, extra) => {
      expect(ironCommandExtraSpiritDamage(level)).toBe(extra);
    },
  );
});

describe("glimpseEnemyPolicy", () => {
  it("repents below the penalty and refuses at the boundary", () => {
    expect(glimpseEnemyPolicy({ forfeitedDamage: 5, unable: false })).toBe("repent");
    expect(glimpseEnemyPolicy({ forfeitedDamage: 6, unable: false })).toBe("refuse");
  });
  it("refuses when unable", () => {
    expect(glimpseEnemyPolicy({ forfeitedDamage: 0, unable: true })).toBe("refuse");
  });
});

describe("ironCommandEnemyPolicy", () => {
  it("refuses at level 1 (3.5 <= 5)", () => {
    expect(ironCommandEnemyPolicy({ level: 1 })).toBe("refuse");
  });
  it("kneels at level 5 (7 > 5)", () => {
    expect(ironCommandEnemyPolicy({ level: 5 })).toBe("kneel");
  });
  it("refuses at level 5 when resistant (3.5)", () => {
    expect(ironCommandEnemyPolicy({ level: 5, mentalResistant: true })).toBe("refuse");
  });
  it("refuses at level 5 when immune (0)", () => {
    expect(ironCommandEnemyPolicy({ level: 5, mentalImmune: true })).toBe("refuse");
  });
  it("kneels at level 19", () => {
    expect(ironCommandEnemyPolicy({ level: 19 })).toBe("kneel");
  });
  it("refuses when unable", () => {
    expect(ironCommandEnemyPolicy({ level: 19, unable: true })).toBe("refuse");
  });
});

describe("chooseEnemyOutcomeByPolicy", () => {
  it("dispatches on the reaction", () => {
    expect(
      chooseEnemyOutcomeByPolicy({ reaction: "glimpse-of-redemption", forfeitedDamage: 1 }),
    ).toEqual({ choice: "repent", source: "policy" });
    expect(
      chooseEnemyOutcomeByPolicy({ reaction: "iron-command", level: 19 }),
    ).toEqual({ choice: "kneel", source: "policy" });
  });
  it("returns refuse for an unknown reaction without throwing", () => {
    expect(chooseEnemyOutcomeByPolicy({ reaction: "nope" })).toEqual({
      choice: "refuse",
      source: "policy",
    });
    expect(chooseEnemyOutcomeByPolicy()).toEqual({ choice: "refuse", source: "policy" });
  });
});
