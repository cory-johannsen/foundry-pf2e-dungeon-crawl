import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #4370: the real module.mjs `updateCombat` turn-start chain. When the delayed blast that detonates at the start of a turn decides the fight, the combat is over (the re-check deletes it), so
// none of the later turn-start steps (the stamp flag write, turnStart feats, the AI turn) may run: live they wrote to the deleted combat ("The Combat <id> does not exist in combats",
// "#2166: recording the turn-start stamp failed"). Drives the real handler with the chain's later steps recorded; the blast's own geometry is tested in dungeon-combat-death-reactions.
const calls = [];
function stubFoundry() {
  const hooks = { on: {}, once: {} };
  globalThis.Hooks = { on: (n, fn) => ((hooks.on[n] ??= []).push(fn), 1), once: (n, fn) => ((hooks.once[n] ??= []).push(fn), 1), callAll: () => {}, call: () => {} };
  delete globalThis.game;
  globalThis.foundry = {
    applications: { api: { ApplicationV2: class { render() {} }, HandlebarsApplicationMixin: (B) => B, DialogV2: class {} }, apps: {}, ux: {}, sheets: {}, instances: new Map() },
    utils: {}, data: { fields: {} }, documents: {},
  };
  return hooks;
}
const wire = ({ detonated, resolved, throwsOnDetonate = false }) => {
  vi.doMock("../scripts/dungeon-combat.mjs", async (importOriginal) => ({
    ...(await importOriginal()),
    detonateDuePendingBlasts: vi.fn(async () => { calls.push("detonate"); if (throwsOnDetonate) throw new Error("boom"); return detonated; }),
    maybeResolveCombat: vi.fn(async () => { calls.push("resolve"); return resolved; }),
    runImprisonedTurnStart: vi.fn(async () => { calls.push("imprisoned"); return false; }),
    sweepSummonLifetimes: vi.fn(async () => { calls.push("summons"); }),
    autoPlayCombatantTurnIfDue: vi.fn(() => { calls.push("autoplay"); }),
  }));
  vi.doMock("../scripts/turn-start-feat-trigger.mjs", async (importOriginal) => ({ ...(await importOriginal()), emitTurnStart: vi.fn(async () => { calls.push("emitTurnStart"); }) }));
};
async function turnChange(combatIsPresent) {
  const hooks = stubFoundry();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await import("../scripts/module.mjs");
  globalThis.game = { users: { activeGM: { isSelf: true } }, combats: { has: () => combatIsPresent }, messages: { contents: [] }, time: { worldTime: 0 } };
  const combat = { id: "c1", round: 2, turn: 0, getFlag: () => undefined, setFlag: async () => {}, combatants: [], scene: { id: "s" } };
  for (const fn of hooks.on.updateCombat ?? []) { try { await fn(combat, { turn: 0 }); } catch { /* the other updateCombat handlers need more of the world */ } }
}
describe("the turn-start chain stops when the blast ended the combat (#4370)", () => {
  beforeEach(() => { vi.resetModules(); calls.length = 0; });
  afterEach(() => { for (const k of ["Hooks", "game", "foundry"]) delete globalThis[k]; vi.restoreAllMocks(); vi.doUnmock("../scripts/dungeon-combat.mjs"); vi.doUnmock("../scripts/turn-start-feat-trigger.mjs"); });

  it("the blast resolved the combat: no later turn-start step runs", async () => {
    wire({ detonated: true, resolved: { outcome: "victory", dungeonSlot: null, scene: null } });
    await turnChange(false);
    expect(calls).toContain("resolve");
    for (const later of ["imprisoned", "summons", "emitTurnStart", "autoplay"]) expect(calls, later).not.toContain(later);
  }, 60_000);
  it("the re-check resolved the combat while its record is still listed: the chain stops all the same", async () => {
    wire({ detonated: true, resolved: { outcome: "victory", dungeonSlot: null, scene: null } });
    await turnChange(true);
    for (const later of ["imprisoned", "summons", "emitTurnStart", "autoplay"]) expect(calls, later).not.toContain(later);
  }, 60_000);
  it("the combat is gone though this re-check resolved nothing (another path ended it): the chain still stops", async () => {
    wire({ detonated: true, resolved: null });
    await turnChange(false);
    for (const later of ["imprisoned", "summons", "emitTurnStart", "autoplay"]) expect(calls, later).not.toContain(later);
  }, 60_000);
  it("the blast did not decide the fight: the chain continues through the turn start", async () => {
    wire({ detonated: true, resolved: null });
    await turnChange(true);
    expect(calls).toEqual(expect.arrayContaining(["resolve", "imprisoned", "summons", "emitTurnStart", "autoplay"]));
  }, 60_000);
  it("no blast due: the chain is unchanged and never re-checks", async () => {
    wire({ detonated: false, resolved: null });
    await turnChange(true);
    expect(calls).not.toContain("resolve");
    expect(calls).toContain("emitTurnStart");
  }, 60_000);
  it("a detonation that throws still re-checks the held combat", async () => {
    wire({ detonated: true, resolved: null, throwsOnDetonate: true });
    await turnChange(true);
    expect(calls).toContain("resolve");
  }, 60_000);
});
