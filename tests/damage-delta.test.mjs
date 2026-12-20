import { describe, it, expect } from "vitest";
import { hasDamageSignal, damageTakenIn } from "../scripts/damage-delta.mjs";

// #2020: damage absorbed entirely by temp HP counts as damage. Live shape (pf2e 8.7.2 applyDamage): the update options carry
// `damageTaken` (signed: positive for damage to HP and/or temp HP, negative for healing/undo); a hit fully absorbed by temp HP leaves
// `hp.value` unchanged, so the diff holds only `system.attributes.hp.temp`. A direct sheet edit carries no `damageTaken`.
const tempOnly = { system: { attributes: { hp: { temp: 2 } } } };
const hpDiff = { system: { attributes: { hp: { value: 6 } } } };

describe("hasDamageSignal", () => {
  it("is true for an HP-value diff and for a positive damageTaken beside a temp-only diff", () => {
    expect(hasDamageSignal(hpDiff, {})).toBe(true);
    expect(hasDamageSignal(tempOnly, { damageTaken: 4 })).toBe(true);
  });
  it("is false for a temp-only diff with no damageTaken (a direct edit), for healing and for nothing", () => {
    expect(hasDamageSignal(tempOnly, {})).toBe(false);
    expect(hasDamageSignal(tempOnly, { damageTaken: -5 })).toBe(false);
    expect(hasDamageSignal(tempOnly, { damageTaken: 0 })).toBe(false);
    expect(hasDamageSignal(undefined, undefined)).toBe(false);
    expect(hasDamageSignal({}, { damageTaken: "x" })).toBe(false);
  });
});

describe("damageTakenIn", () => {
  it("a temp-only hit reports damageTaken", () => {
    expect(damageTakenIn({ changes: tempOnly, options: { damageTaken: 4 }, before: 10, after: 10 })).toBe(4);
  });
  it("an HP hit with no damageTaken reports before minus after", () => {
    expect(damageTakenIn({ changes: hpDiff, options: {}, before: 10, after: 6 })).toBe(4);
  });
  it("damageTaken wins over a differing baseline", () => {
    expect(damageTakenIn({ changes: hpDiff, options: { damageTaken: 7 }, before: 10, after: 6 })).toBe(7);
  });
  it("healing, a raise, and bad inputs are 0 and never throw", () => {
    expect(damageTakenIn({ changes: hpDiff, options: { damageTaken: -5 }, before: 6, after: 10 })).toBe(0);
    expect(damageTakenIn({ changes: hpDiff, options: {}, before: 6, after: 10 })).toBe(0);
    expect(damageTakenIn({ changes: tempOnly, options: {}, before: 10, after: 10 })).toBe(0);
    expect(damageTakenIn({})).toBe(0);
    expect(damageTakenIn(undefined)).toBe(0);
    expect(damageTakenIn({ options: { damageTaken: NaN }, before: "a", after: null })).toBe(0);
  });
});
