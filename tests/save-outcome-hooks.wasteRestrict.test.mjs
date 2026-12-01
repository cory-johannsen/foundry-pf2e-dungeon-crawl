import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  onCombatantTurnStart,
  restrictCandidates,
  executeEscapeSave,
} from "../scripts/save-outcome-hooks.mjs";

// #987: wasteActions / restrictActions enforcement at turn start.

const MODULE = "pf2e-dungeon-crawl";
const marker = (id, saveOutcome, name = "Do a Jig!: waste 1 action") => ({ id, name, flags: { [MODULE]: { saveOutcome } } });

function makeCombatant({ effects = [], agentControlled = true } = {}) {
  const deleteEmbeddedDocuments = vi.fn(async () => {});
  return {
    id: "c1",
    name: "Goblin",
    flags: { agentControlled },
    actor: { name: "Goblin", itemTypes: { effect: effects }, deleteEmbeddedDocuments },
  };
}

function makeDeps(combatant) {
  return {
    isAgentControlled: (c) => c.flags.agentControlled,
    initTurnState: () => ({ actionsRemaining: 3, mapIncrement: 0 }),
    setTurnState: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("wasteActions enforcement (#987, re-check AI control at the target's own turn start)", () => {
  it("reduces an AI-controlled combatant's actionsRemaining by n, clamped at 0, and consumes the marker effect", async () => {
    const c = makeCombatant({ effects: [marker("e1", { kind: "wasteActions", n: 2 })] });
    const deps = makeDeps(c);
    await onCombatantTurnStart({}, c, deps);
    expect(deps.setTurnState).toHaveBeenCalledWith({}, "c1", { actionsRemaining: 1, mapIncrement: 0 });
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1"]);
    expect(deps.announce).not.toHaveBeenCalled();

    const c2 = makeCombatant({ effects: [marker("e1", { kind: "wasteActions", n: 2 }), marker("e2", { kind: "wasteActions", n: 2 })] });
    const deps2 = makeDeps(c2);
    await onCombatantTurnStart({}, c2, deps2);
    expect(deps2.setTurnState.mock.calls[0][2].actionsRemaining).toBe(0);
  });

  it("posts a reminder and consumes the marker for a human-driven combatant, without touching actionsRemaining", async () => {
    const c = makeCombatant({ agentControlled: false, effects: [marker("e1", { kind: "wasteActions", n: 1 })] });
    const deps = makeDeps(c);
    await onCombatantTurnStart({}, c, deps);
    expect(deps.setTurnState).not.toHaveBeenCalled();
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("must waste 1 action"));
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["e1"]);
  });

  it("checks control at the target's OWN turn start, not when the ability was used", async () => {
    // Marker created while the target was AI-controlled; a human took over since.
    const c = makeCombatant({ agentControlled: true, effects: [marker("e1", { kind: "wasteActions", n: 1 })] });
    c.flags.agentControlled = false;
    const deps = makeDeps(c);
    await onCombatantTurnStart({}, c, deps);
    expect(deps.setTurnState).not.toHaveBeenCalled();
    expect(deps.announce).toHaveBeenCalledTimes(1);
  });

  it("does nothing, and never throws, without a marker or when a collaborator fails", async () => {
    const c = makeCombatant();
    const deps = makeDeps(c);
    await onCombatantTurnStart({}, c, deps);
    expect(deps.setTurnState).not.toHaveBeenCalled();
    const bad = makeCombatant({ effects: [marker("e1", { kind: "wasteActions", n: 1 })] });
    const badDeps = { ...makeDeps(bad), setTurnState: vi.fn(async () => { throw new Error("x"); }) };
    await expect(onCombatantTurnStart({}, bad, badDeps)).resolves.toBeUndefined();
  });
});

describe("restrictActions enforcement (#987)", () => {
  const restriction = { kind: "restrictActions", save: "fortitude", dc: 26, abilityName: "Drown", endsOn: "saveSuccess" };
  const candidates = [
    { id: "strike:a", type: "strike", cost: 1 },
    { id: "seek", type: "seek", cost: 1 },
    { id: "endTurn", type: "endTurn", cost: 0 },
  ];

  it("filters an AI-controlled target's candidate list down to the single permitted escape-save candidate (plus ending the turn)", () => {
    const c = makeCombatant({ effects: [marker("r1", restriction, "Drown: only action")] });
    const out = restrictCandidates(candidates, c.actor);
    expect(out.map((x) => x.id)).toEqual(["saveOutcomeEscape", "endTurn"]);
    expect(out[0]).toEqual(expect.objectContaining({ type: "saveOutcomeEscape", cost: 1, save: "fortitude", dc: 26, effectId: "r1" }));
    // no action left to spend: only ending the turn
    expect(restrictCandidates(candidates.slice(-1), c.actor, 0).map((x) => x.id)).toEqual(["endTurn"]);
  });

  it("the escape save, on success, removes the restriction effect; on failure it stays", async () => {
    const c = makeCombatant({ effects: [marker("r1", restriction)] });
    const candidate = restrictCandidates(candidates, c.actor)[0];
    const fail = await executeEscapeSave(c, candidate, { rollSave: vi.fn(async () => "failure") });
    expect(fail).toEqual({ performed: true, outcome: "failure", text: "still restricted" });
    expect(c.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    const rolled = vi.fn(async () => "criticalSuccess");
    const ok = await executeEscapeSave(c, candidate, { rollSave: rolled });
    expect(rolled).toHaveBeenCalledWith(c, { save: "fortitude", dc: 26 });
    expect(ok.text).toBe("escaped");
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["r1"]);
  });

  it("falls back to the normal candidate list if the effect marker is unreadable", () => {
    const broken = { itemTypes: { get effect() { throw new Error("unreadable"); } } };
    expect(restrictCandidates(candidates, broken)).toBe(candidates);
    const noSave = makeCombatant({ effects: [marker("r1", { kind: "restrictActions" })] });
    expect(restrictCandidates(candidates, noSave.actor)).toBe(candidates);
  });

  it("reminds a human-driven target instead", async () => {
    const c = makeCombatant({ agentControlled: false, effects: [marker("r1", restriction)] });
    const deps = makeDeps(c);
    await onCombatantTurnStart({}, c, deps);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("no action except a fortitude save (DC 26) against Drown"));
    expect(c.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("an escape save whose marker is gone is not performed", async () => {
    const c = makeCombatant();
    expect(await executeEscapeSave(c, { effectId: "gone", save: "fortitude" }, { rollSave: vi.fn() })).toEqual({ performed: false });
  });
});
