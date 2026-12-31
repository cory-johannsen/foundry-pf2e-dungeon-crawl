// #4417 Task 1: the behaviour-preserving splits of npc-aura-enter-hooks.mjs (the entry tail, the turn-start half, the turn-end half). The rule modules are mocked
// here (a separate file from tests/npc-aura-enter-hooks.test.mjs, which runs them for real) so the CALL ORDER and ARGUMENTS can be asserted.
import { describe, it, expect, vi, beforeEach } from "vitest";

const calls = [];
vi.mock("../scripts/npc-aura-enter.mjs", () => ({
  loadAuraEnterTable: vi.fn(async () => calls.push(["loadAuraEnterTable"])),
  runAuraEntry: vi.fn(async (...a) => calls.push(["runAuraEntry", ...a])),
  runAuraTurnStart: vi.fn(async (...a) => calls.push(["runAuraTurnStart", ...a])),
  runAuraTurnEnd: vi.fn(async (...a) => calls.push(["runAuraTurnEnd", ...a])),
  releaseHeld: vi.fn(),
  writeImmunityWindow: vi.fn(),
}));
vi.mock("../scripts/aura-heal.mjs", () => ({
  loadAuraHealTable: vi.fn(async () => calls.push(["loadAuraHealTable"])),
  runAuraHealEnter: vi.fn(async (...a) => calls.push(["runAuraHealEnter", ...a])),
  runAuraHealTurnStart: vi.fn(async (...a) => calls.push(["runAuraHealTurnStart", ...a])),
}));
const hooks = await import("../scripts/npc-aura-enter-hooks.mjs");

const core = () => ({ isActiveGmClient: () => true, isModuleCombat: () => true, auraCenterOf: () => ({}), pf2eDistanceFeet: () => 5, rollNpcAbilitySave: vi.fn(), applyConditionWithReactions: vi.fn(), scheduleConditionRemoval: vi.fn(), recordNpcAbilityExpiry: vi.fn(), whisperGmContent: vi.fn() });
const names = () => calls.map((c) => c[0]);
let seq = 0;
const mkCombat = () => ({ id: `c${++seq}`, scene: { id: "s", grid: { size: 100, distance: 5 } }, round: 2, turn: 1, previous: { round: 2, turn: 0, combatantId: "p" }, combatant: { id: "cur" }, combatants: { get: (id) => ({ id }) } });
beforeEach(() => { calls.length = 0; globalThis.game = { time: { worldTime: 1 } }; });

describe("runAuraEntryChecks", () => {
  it("loads the table, runs the entry, loads the heal table, runs the heal entry, once each, with (combat, tokenDoc, before, deps)", async () => {
    const combat = mkCombat();
    const token = { id: "t" };
    const before = { x: 1, y: 2 };
    await hooks.runAuraEntryChecks(combat, token, before, core());
    expect(names()).toEqual(["loadAuraEnterTable", "runAuraEntry", "loadAuraHealTable", "runAuraHealEnter"]);
    const entry = calls.find((c) => c[0] === "runAuraEntry");
    const heal = calls.find((c) => c[0] === "runAuraHealEnter");
    expect(entry.slice(1, 4)).toEqual([combat, token, before]);
    expect(heal.slice(1, 4)).toEqual([combat, token, before]);
    expect(entry[4]).toBe(heal[4]); // one deps bag for both
    expect(typeof entry[4].isActiveGm).toBe("function");
  });
});

describe("runAuraEnterStartHalf / runAuraEnterEndHalf", () => {
  it("the start half pulls and heals for `current` and never runs a turn end", async () => {
    const combat = mkCombat();
    const current = { id: "cur" };
    await hooks.runAuraEnterStartHalf(combat, current, core());
    expect(names()).toEqual(["loadAuraEnterTable", "runAuraTurnStart", "loadAuraHealTable", "runAuraHealTurnStart"]);
    expect(calls.find((c) => c[0] === "runAuraTurnStart").slice(1, 3)).toEqual([combat, current]);
    expect(calls.find((c) => c[0] === "runAuraHealTurnStart").slice(1, 3)).toEqual([combat, current]);
    expect(names()).not.toContain("runAuraTurnEnd");
  });
  it("the end half runs only the turn end for `previous` with the { round, turn } meta", async () => {
    const combat = mkCombat();
    const previous = { id: "p" };
    await hooks.runAuraEnterEndHalf(combat, previous, core(), { round: 2, turn: 0 });
    expect(names()).toEqual(["loadAuraEnterTable", "runAuraTurnEnd"]);
    const end = calls.find((c) => c[0] === "runAuraTurnEnd");
    expect(end.slice(1, 3)).toEqual([combat, previous]);
    expect(end[4]).toEqual({ round: 2, turn: 0 });
  });
});

describe("production callers are unchanged in behaviour", () => {
  it("checkAuraEntry: runs the checks after noting the arrival, for the combat of the token's scene", async () => {
    const combat = mkCombat();
    globalThis.game = { combats: { contents: [combat] }, time: { worldTime: 1 } };
    const token = { id: "t", x: 100, y: 100, parent: combat.scene };
    hooks.rememberBeforeMove(token, { x: 200 });
    await hooks.checkAuraEntry(token, { x: 200 }, core());
    expect(names()).toEqual(["loadAuraEnterTable", "runAuraEntry", "loadAuraHealTable", "runAuraHealEnter"]);
    expect(calls[1].slice(1, 4)).toEqual([combat, token, { x: 100, y: 100 }]);
  });
  it("runAuraEnterTurnEvents: end, then start, then heal-start, in that order, with the combat's previous meta", async () => {
    const combat = mkCombat();
    await hooks.runAuraEnterTurnEvents(combat, { turn: 1 }, core());
    // the table loader is idempotent (cached once loaded), so each half loading it for itself is not an observable change; the order of the rule calls is
    expect(names().filter((n) => n !== "loadAuraEnterTable")).toEqual(["runAuraTurnEnd", "runAuraTurnStart", "loadAuraHealTable", "runAuraHealTurnStart"]);
    expect(names()[0]).toBe("loadAuraEnterTable");
    expect(calls.find((c) => c[0] === "runAuraTurnEnd")[4]).toEqual({ round: 2, turn: 0 });
  });
  it("runAuraEnterTurnEvents with no previous falls back to the combatant seen current last time (and records the new one)", async () => {
    const combat = mkCombat();
    combat.previous = null;
    await hooks.runAuraEnterTurnEvents(combat, { turn: 1 }, core()); // first time: nothing remembered, so no end
    expect(names()).not.toContain("runAuraTurnEnd");
    calls.length = 0;
    combat.combatant = { id: "next" };
    await hooks.runAuraEnterTurnEvents(combat, { turn: 2 }, core());
    expect(calls.find((c) => c[0] === "runAuraTurnEnd")[2].id).toBe("cur");
  });
  it("a throwing half is logged and does not throw out of runAuraEnterTurnEvents", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const combat = mkCombat();
    const bad = core();
    combat.combatants = { get: () => { throw new Error("boom"); } };
    await expect(hooks.runAuraEnterTurnEvents(combat, { turn: 1 }, bad)).resolves.toBeUndefined();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
