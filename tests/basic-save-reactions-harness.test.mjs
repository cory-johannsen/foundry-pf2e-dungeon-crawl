// #4328: the harness itself: it asserts an offer for an enemy pairing, plain for a same-side one, and it THROWS when the offer is suppressed (a vacuous table test is caught).
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import "../scripts/dungeon-combat.mjs"; // registers the combat seams applyBasicSaveDamage reaches
import { applyBasicSaveDamage } from "../scripts/combat-spell-executors.mjs";
import { makeReactionWorld, WIRED_ROWS } from "./helpers/basic-save-reaction-world.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

const roll = () => ({ total: 12, instances: [], formula: "2d6", alter: vi.fn(async () => roll()) });
beforeEach(() => { installGlobals(); });
afterEach(() => vi.restoreAllMocks());

describe("makeReactionWorld (#4328)", () => {
  it("an enemy pairing is offered once and lands once", async () => {
    const w = makeReactionWorld(); w.install();
    await applyBasicSaveDamage(roll(), "failure", w.defender, w.attacker, { rollOptions: ["area-damage"] });
    w.expectOfferedOnce({ outcome: "failure" });
    w.uninstall();
  });
  it("a same-side pairing is plain", async () => {
    const w = makeReactionWorld({ sameSide: true }); w.install();
    await applyBasicSaveDamage(roll(), "failure", w.defender, w.attacker);
    w.expectPlainOnce();
    w.uninstall();
  });
  it("with the offer suppressed (reactions: false) expectOfferedOnce THROWS: a vacuous table test is caught", async () => {
    const w = makeReactionWorld(); w.install();
    await applyBasicSaveDamage(roll(), "failure", w.defender, w.attacker, { reactions: false });
    expect(() => w.expectOfferedOnce()).toThrow();
    w.uninstall();
  });
  it("a call that never reaches applyDamage fails expectPlainOnce too", () => {
    const w = makeReactionWorld(); w.install();
    expect(() => w.expectPlainOnce()).toThrow();
    w.uninstall();
  });
  it("the wired rows come from the inventory (27 of them)", () => { expect(WIRED_ROWS).toHaveLength(27); expect(new Set(WIRED_ROWS).size).toBe(27); });
});
