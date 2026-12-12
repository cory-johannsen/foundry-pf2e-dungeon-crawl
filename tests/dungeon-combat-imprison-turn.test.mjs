import { describe, it, expect, beforeEach, vi } from "vitest";
import { runImprisonedTurnStart } from "../scripts/dungeon-combat.mjs";
import { REMOVED_FROM_PLAY_FLAG } from "../scripts/feat-action-sequences.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1855: an imprisoned creature's turn is skipped and its end-of-turn Will
// save is run for it, PC and NPC alike.

function setup({ type = "npc", saveOutcome = "failure", flag = {}, remaining = 60, defeated = false, noMarker = false } = {}) {
  const imprisoner = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "character" });
  const foe = makeCombatant({ id: "opp", gx: 1, gy: 1, disposition: 1, type });
  foe.isDefeated = defeated;
  const marker = {
    id: "mk1",
    name: "Effect: Imprison Foe (removed from play)",
    flags: { [MODULE_ID]: { agentSelfEffect: true, [REMOVED_FROM_PLAY_FLAG]: { restoreHidden: false, tokenUuid: foe.token.uuid, dc: 41, imprisonerId: "atk", space: { x: 100, y: 100 }, ...flag } } },
    system: { duration: { value: 1, unit: "minutes", expiry: "turn-start", sustained: false } },
    remainingDuration: { remaining },
    update: vi.fn(async () => {}),
  };
  const effects = noMarker ? [] : [marker];
  foe.actor.itemTypes.effect = effects;
  foe.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    for (const id of ids) effects.splice(effects.findIndex((e) => e.id === id), 1);
    return [];
  });
  foe.actor.saves = {
    will: {
      roll: vi.fn(async () => {
        game.messages.contents.push({ flags: { pf2e: { context: { outcome: saveOutcome } } }, rolls: [{ total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] }] });
        return { total: 20, dice: [{ faces: 20, results: [{ result: 12, active: true }] }] };
      }),
    },
  };
  const combat = makeCombat(imprisoner, [foe], { picks: [] });
  combat.turns = [imprisoner, foe];
  combat.combatant = foe;
  combat.round = 2;
  combat.turn = 1;
  combat.nextTurn = vi.fn(async () => {});
  for (const c of [imprisoner, foe]) c.parent = combat;
  return { imprisoner, foe, combat, marker, effects };
}

beforeEach(() => {
  installGlobals();
  globalThis.game.users = { activeGM: { isSelf: true } };
  globalThis.game.settings = { get: () => undefined };
});

describe("runImprisonedTurnStart (#1855)", () => {
  it.each(["npc", "character"])("a %s target gets one Will save at the marker's DC, one card, and the turn advances once", async (type) => {
    const { foe, combat } = setup({ type });
    expect(await runImprisonedTurnStart(combat)).toBe(true);
    expect(foe.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(foe.actor.saves.will.roll.mock.calls[0][0].dc.value).toBe(41);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0].content).toMatch(/opp/);
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });

  it("a success lowers the marker's duration by 6 s (one round)", async () => {
    const { combat, marker } = setup({ saveOutcome: "success" });
    await runImprisonedTurnStart(combat);
    expect(marker.update).toHaveBeenCalledTimes(1);
    expect(marker.update.mock.calls[0][0]["system.duration"]).toMatchObject({ value: 9, unit: "rounds" });
  });

  it("a success with 6 s or less left ends the marker", async () => {
    const { foe, combat, marker, effects } = setup({ saveOutcome: "success", remaining: 6 });
    await runImprisonedTurnStart(combat);
    expect(marker.update).not.toHaveBeenCalled();
    expect(foe.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["mk1"]);
    expect(effects).toHaveLength(0);
  });

  it("a critical success deletes the marker", async () => {
    const { foe, combat, effects } = setup({ saveOutcome: "criticalSuccess" });
    await runImprisonedTurnStart(combat);
    expect(foe.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["mk1"]);
    expect(effects).toHaveLength(0);
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });

  it.each(["failure", "criticalFailure"])("a %s leaves the marker alone and still skips the turn", async (saveOutcome) => {
    const { foe, combat, marker } = setup({ saveOutcome });
    await runImprisonedTurnStart(combat);
    expect(marker.update).not.toHaveBeenCalled();
    expect(foe.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });

  it("a second updateCombat for the same turn does nothing more (no second save, no second nextTurn)", async () => {
    const { foe, combat } = setup();
    await runImprisonedTurnStart(combat);
    await runImprisonedTurnStart(combat);
    expect(foe.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
  });

  it("a later turn of the same combatant rolls again", async () => {
    const { foe, combat } = setup();
    await runImprisonedTurnStart(combat);
    combat.round = 3;
    await runImprisonedTurnStart(combat);
    expect(foe.actor.saves.will.roll).toHaveBeenCalledTimes(2);
  });

  it("a marker made before this change (no dc) skips the turn without a save and says so to the GM", async () => {
    const { foe, combat } = setup({ flag: { dc: undefined } });
    expect(await runImprisonedTurnStart(combat)).toBe(true);
    expect(foe.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n")).toMatch(/save is unavailable/i);
  });

  it("a combatant with no removed-from-play marker is untouched", async () => {
    const { foe, combat } = setup({ noMarker: true });
    expect(await runImprisonedTurnStart(combat)).toBe(false);
    expect(foe.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(combat.nextTurn).not.toHaveBeenCalled();
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });

  it("a defeated imprisoned combatant is not rolled for and the turn is not touched", async () => {
    const { foe, combat } = setup({ defeated: true });
    expect(await runImprisonedTurnStart(combat)).toBe(false);
    expect(foe.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(combat.nextTurn).not.toHaveBeenCalled();
  });

  it("only the active GM client runs it", async () => {
    globalThis.game.users = { activeGM: { isSelf: false } };
    const { foe, combat } = setup();
    expect(await runImprisonedTurnStart(combat)).toBe(false);
    expect(foe.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(combat.nextTurn).not.toHaveBeenCalled();
  });

  it("never throws: a failing save is logged and the turn is still skipped", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { foe, combat } = setup();
    foe.actor.saves.will.roll = vi.fn(async () => { throw new Error("roll failed"); });
    await expect(runImprisonedTurnStart(combat)).resolves.toBe(true);
    expect(combat.nextTurn).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});

describe("module wiring (#1855)", () => {
  it("the updateCombat hook runs the imprisoned turn start before auto-play", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    const at = src.indexOf("runImprisonedTurnStart(combat)");
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(src.indexOf("autoPlayCombatantTurnIfDue(combat);", at));
  });
});
