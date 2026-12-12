/**
 * #1857: the closed `gateDeactivated` kinetic predicate (the kinetic aura is off).
 */
import { describe, it, expect } from "vitest";
import { kineticRequiresHold, validateKineticRequires, parseStateRequirement, KINETIC_PREDICATE_TYPES } from "../scripts/kinetic-requires.mjs";

const GATE_OFF = [{ type: "gateDeactivated" }];
const state = (over = {}) => ({ isKineticist: true, elements: ["fire"], gateDepth: 0, auraActive: false, singleGate: false, junctionElements: [], junctionUsedThisRound: false, ...over });

describe("gateDeactivated (#1857)", () => {
  it("is a closed predicate type", () => {
    expect(KINETIC_PREDICATE_TYPES).toContain("gateDeactivated");
    expect(validateKineticRequires(GATE_OFF)).toBe(true);
  });
  it("holds for a kineticist with the aura off", () => {
    expect(kineticRequiresHold(GATE_OFF, { state: state({ auraActive: false }) })).toBe(true);
  });
  it("fails with the aura on", () => {
    expect(kineticRequiresHold(GATE_OFF, { state: state({ auraActive: true }) })).toBe(false);
  });
  it("fails for a non-kineticist and for a missing state (closed world)", () => {
    expect(kineticRequiresHold(GATE_OFF, { state: state({ isKineticist: false }) })).toBe(false);
    expect(kineticRequiresHold(GATE_OFF, {})).toBe(false);
  });
  it("parses the closed Requirements phrase with and without the period", () => {
    expect(parseStateRequirement("Your kinetic gate is deactivated.")).toEqual(GATE_OFF);
    expect(parseStateRequirement("your kinetic gate is deactivated")).toEqual(GATE_OFF);
  });
  it("does not disturb the aura phrase", () => {
    expect(parseStateRequirement("Your kinetic aura is active.")).toEqual([{ type: "auraActive" }]);
  });
});
