import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { TROOP_EFFECT_VERDICTS } from "../scripts/troop-effect-verdicts.mjs";

// #3489: the verdict record for every persistent effect creator (plan Task 2). A later change cannot drop a family silently.
const FAMILIES = [
  "castBuffSpellAndApply", "applyBaseManeuverOutcome (Disarm effect)", "applyNpcCheckHeal (tinker effect)",
  "executeGunslingerFeat (Cover Fire ranged penalty)", "executeGunslingerFeat (Cover Fire duck AC)", "executeGunslingerFeat (Final Shot aftermath)",
  "applyRevealingLight", "applyIronCommandExtraDamage", "afflictions createMarker", "mirrorImmunity (#1210)", "applyUntilHealed",
  "npc-ended-by-execute", "sound-mimicry", "false-foe", "withCoverBonus", "withSwallowOffGuard",
];

describe("TROOP_EFFECT_VERDICTS (#3489)", () => {
  it("has exactly one entry for every family, no more", () => {
    expect(TROOP_EFFECT_VERDICTS.map((v) => v.family).sort()).toEqual([...FAMILIES].sort());
  });
  it("gives every entry a file that exists, a verdict of wire or oneActor, and a reason", () => {
    for (const v of TROOP_EFFECT_VERDICTS) {
      expect(["wire", "oneActor"], v.family).toContain(v.verdict);
      expect(v.reason.length, v.family).toBeGreaterThan(20);
      expect(() => readFileSync(new URL(`../${v.file}`, import.meta.url)), v.family).not.toThrow();
    }
  });
  it("keeps the two transient wrappers one-actor", () => {
    for (const f of ["withCoverBonus", "withSwallowOffGuard"]) expect(TROOP_EFFECT_VERDICTS.find((v) => v.family === f).verdict).toBe("oneActor");
  });
  it("is frozen, entries included", () => {
    expect(Object.isFrozen(TROOP_EFFECT_VERDICTS)).toBe(true);
    expect(TROOP_EFFECT_VERDICTS.every((v) => Object.isFrozen(v))).toBe(true);
  });
  it("imports nothing (Foundry-free leaf)", () => {
    expect(readFileSync(new URL("../scripts/troop-effect-verdicts.mjs", import.meta.url), "utf8")).not.toMatch(/^\s*import\s/m);
  });
});
