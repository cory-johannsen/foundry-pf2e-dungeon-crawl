import { describe, it, expect, vi, beforeEach } from "vitest";

const announce = vi.fn(async () => {});
vi.mock("../scripts/skill-critical-failure-flavor.mjs", () => ({
  announceSkillCriticalFailure: (...a) => announce(...a),
}));

import { rollSkillChallengeAttempt } from "../scripts/skill-challenge.mjs";
import { rollPuzzleStageAttempt } from "../scripts/puzzle.mjs";

function install(outcome) {
  globalThis.game = {
    user: { flags: { pf2e: { settings: { showCheckDialogs: true } } }, update: vi.fn(async () => {}) },
    settings: { get: () => true, set: vi.fn(async () => {}) },
    messages: { contents: [{ flags: { pf2e: { context: { outcome } } } }] },
  };
}
const actor = (n) => ({ name: n, skills: { diplomacy: { roll: vi.fn(async () => {}) } } });

beforeEach(() => announce.mockClear());

describe("#604 critical-failure flavor wiring", () => {
  for (const [label, fn] of [["skill challenge", rollSkillChallengeAttempt], ["puzzle stage", rollPuzzleStageAttempt]]) {
    it(`${label}: announces on criticalFailure`, async () => {
      install("criticalFailure");
      const r = await fn(actor("Alice"), "diplomacy", 20);
      expect(announce).toHaveBeenCalledWith("Alice", "diplomacy");
      expect(r).toEqual({ outcome: "criticalFailure", dc: 20, skill: "diplomacy" });
    });
    it(`${label}: no announce otherwise`, async () => {
      for (const o of ["failure", "success", "criticalSuccess"]) {
        install(o);
        await fn(actor("Alice"), "diplomacy", 20);
      }
      expect(announce).not.toHaveBeenCalled();
    });
  }
});
