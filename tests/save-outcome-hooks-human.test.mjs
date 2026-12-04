import { describe, it, expect, vi, beforeEach } from "vitest";
import { onCombatantTurnStart, resetWarnOnce } from "../scripts/save-outcome-hooks.mjs";

// #1094: human-driven turn-start enforcement through the action tracker.
const MODULE = "pf2e-dungeon-crawl";
const marker = (id, saveOutcome, name = "Do a Jig!") => ({ id, name, flags: { [MODULE]: { saveOutcome } } });

function makeCombatant({ effects = [], agentControlled = false } = {}) {
  return {
    id: "c1", name: "Valeros", flags: { agentControlled },
    actor: { name: "Valeros", itemTypes: { effect: effects }, deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
}
function makeDeps(over = {}) {
  return {
    isAgentControlled: (c) => c.flags.agentControlled,
    initTurnState: () => ({ actionsRemaining: 3, mapIncrement: 0 }),
    setTurnState: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
    whisper: vi.fn(async () => {}),
    trackerActive: () => true,
    trackerVersion: () => "0.19.1",
    playerOwnersOf: () => ["u1"],
    whisperUsers: vi.fn(async () => {}),
    appendWastedActions: vi.fn(async () => ({ written: true, cost: 2 })),
    warn: vi.fn(),
    ...over,
  };
}
beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
  resetWarnOnce();
});
const waste = (n = 2) => [marker("e1", { kind: "wasteActions", n })];

describe("waste actions, human-driven (#1094)", () => {
  it("writes the tracker entry once, deletes the marker, whispers the owner, posts no card", async () => {
    const c = makeCombatant({ effects: waste() });
    const deps = makeDeps();
    await onCombatantTurnStart({}, c, deps);
    expect(deps.appendWastedActions).toHaveBeenCalledTimes(1);
    expect(deps.appendWastedActions).toHaveBeenCalledWith(c, { n: 2, label: "Wasted: Do a Jig!" });
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1"]);
    expect(deps.whisperUsers).toHaveBeenCalledWith(["u1"], expect.stringContaining("you must waste 2 actions"));
    expect(deps.announce).not.toHaveBeenCalled();
  });
  it("a repeated turn-start (duplicate) adds nothing and deletes the marker silently", async () => {
    const c = makeCombatant({ effects: waste() });
    const deps = makeDeps({ appendWastedActions: vi.fn(async () => ({ written: false, reason: "duplicate" })) });
    await onCombatantTurnStart({}, c, deps);
    expect(deps.whisperUsers).not.toHaveBeenCalled();
    expect(deps.announce).not.toHaveBeenCalled();
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1"]);
  });
  it("tracker inactive: public card, one warning across two calls", async () => {
    const deps = makeDeps({ trackerActive: () => false });
    for (let i = 0; i < 2; i++) await onCombatantTurnStart({}, makeCombatant({ effects: waste(1) }), deps);
    expect(deps.appendWastedActions).not.toHaveBeenCalled();
    expect(deps.announce).toHaveBeenCalledTimes(2);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("must waste 1 action"));
    expect(deps.warn).toHaveBeenCalledTimes(1);
  });
  it("write failure: card plus a GM whisper", async () => {
    const c = makeCombatant({ effects: waste() });
    const deps = makeDeps({ appendWastedActions: vi.fn(async () => ({ written: false, reason: "write-failed" })) });
    await onCombatantTurnStart({}, c, deps);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(deps.whisper).toHaveBeenCalledWith(expect.stringContaining("Valeros"));
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalled();
  });
  it("shape drift: card, and the warning names the tracker version", async () => {
    const deps = makeDeps({ appendWastedActions: vi.fn(async () => ({ written: false, reason: "shape" })) });
    await onCombatantTurnStart({}, makeCombatant({ effects: waste() }), deps);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(deps.warn).toHaveBeenCalledWith(expect.stringContaining("0.19.1"));
  });
  it("a character with no player owner keeps the card (tracker still written)", async () => {
    const deps = makeDeps({ playerOwnersOf: () => [] });
    await onCombatantTurnStart({}, makeCombatant({ effects: waste() }), deps);
    expect(deps.appendWastedActions).toHaveBeenCalledTimes(1);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("must waste 2 actions"));
    expect(deps.whisperUsers).not.toHaveBeenCalled();
  });
  it("AI-controlled path is unchanged", async () => {
    const c = makeCombatant({ agentControlled: true, effects: waste() });
    const deps = makeDeps();
    await onCombatantTurnStart({}, c, deps);
    expect(deps.setTurnState).toHaveBeenCalledWith({}, "c1", { actionsRemaining: 1, mapIncrement: 0 });
    expect(deps.appendWastedActions).not.toHaveBeenCalled();
    expect(deps.whisperUsers).not.toHaveBeenCalled();
  });
});

describe("restrict actions prompt, human-driven (#1094)", () => {
  const restrict = [marker("r1", { kind: "restrictActions", save: "fortitude", dc: 21, abilityName: "Drown" }, "Drown")];
  it("whispers the owners the permitted save and posts no card", async () => {
    const deps = makeDeps();
    await onCombatantTurnStart({}, makeCombatant({ effects: restrict }), deps);
    expect(deps.whisperUsers).toHaveBeenCalledWith(["u1"], expect.stringContaining("the only action you can take is a fortitude save (DC 21)"));
    expect(deps.announce).not.toHaveBeenCalled();
  });
  it("no owner: the existing card", async () => {
    const deps = makeDeps({ playerOwnersOf: () => [] });
    await onCombatantTurnStart({}, makeCombatant({ effects: restrict }), deps);
    expect(deps.announce).toHaveBeenCalledTimes(1);
    expect(deps.whisperUsers).not.toHaveBeenCalled();
  });
});
