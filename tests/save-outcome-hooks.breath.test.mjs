import { describe, it, expect, vi, beforeEach } from "vitest";
import { onCombatantTurnEnd, suffocationDc, suffocationDamageFormula } from "../scripts/save-outcome-hooks.mjs";

// #987: Remaining Air tracking and suffocation checks at turn end.

const MODULE = "pf2e-dungeon-crawl";

function effect(id, saveOutcome, extra = {}) {
  return {
    id,
    name: id,
    flags: { [MODULE]: { saveOutcome } },
    system: { badge: { value: extra.air ?? 0 } },
    update: vi.fn(async () => {}),
  };
}

function makeCombatant({ effects = [], type = "npc", conditions = [] } = {}) {
  return {
    id: "c1",
    name: "Victim",
    actor: {
      name: "Victim",
      type,
      itemTypes: { effect: effects },
      getCondition: (s) => (conditions.includes(s) ? {} : null),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
    },
  };
}

function makeDeps(over = {}) {
  return {
    isAgentControlled: () => true,
    attackedOrCast: vi.fn(() => false),
    startSuffocating: vi.fn(async () => {}),
    rollSave: vi.fn(async () => "failure"),
    applyDamage: vi.fn(async () => {}),
    kill: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
    whisper: vi.fn(async () => {}),
    ...over,
  };
}

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("breath/suffocation turn-end hook (#987)", () => {
  it("decrements the air badge by 1 at end of turn, or 2 if the creature attacked or cast a spell", async () => {
    const air = effect("air", { kind: "remainingAir" }, { air: 7 });
    const c = makeCombatant({ effects: [air] });
    await onCombatantTurnEnd({}, c, makeDeps());
    expect(air.update).toHaveBeenCalledWith({ "system.badge.value": 6 });
    const air2 = effect("air", { kind: "remainingAir" }, { air: 7 });
    await onCombatantTurnEnd({}, makeCombatant({ effects: [air2] }), makeDeps({ attackedOrCast: () => true }));
    expect(air2.update).toHaveBeenCalledWith({ "system.badge.value": 5 });
  });

  it("applies Unconscious and starts suffocating when the badge reaches 0, removing the air effect", async () => {
    const air = effect("air", { kind: "remainingAir" }, { air: 1 });
    const c = makeCombatant({ effects: [air] });
    const deps = makeDeps();
    await onCombatantTurnEnd({}, c, deps);
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["air"]);
    expect(deps.startSuffocating).toHaveBeenCalledWith(c);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("runs out of air"));
    // 2 lost from 1 left is clamped, not negative-looped
    const air2 = effect("air", { kind: "remainingAir" }, { air: 1 });
    const deps2 = makeDeps({ attackedOrCast: () => true });
    await onCombatantTurnEnd({}, makeCombatant({ effects: [air2] }), deps2);
    expect(deps2.startSuffocating).toHaveBeenCalled();
  });

  it("escalates DC and damage together on each check (DC +5, +1d10), and increments the check count", async () => {
    expect([0, 1, 2].map(suffocationDc)).toEqual([20, 25, 30]);
    expect([0, 1, 2].map(suffocationDamageFormula)).toEqual(["1d10", "2d10", "3d10"]);
    for (const checks of [0, 2]) {
      const marker = effect("s", { kind: "suffocating", checks, escape: null });
      const deps = makeDeps();
      await onCombatantTurnEnd({}, makeCombatant({ effects: [marker] }), deps);
      expect(deps.rollSave).toHaveBeenCalledWith(expect.anything(), { save: "fortitude", dc: 20 + 5 * checks });
      expect(deps.applyDamage).toHaveBeenCalledWith(expect.anything(), `${checks + 1}d10`);
      expect(marker.update).toHaveBeenCalledWith({ [`flags.${MODULE}.saveOutcome.checks`]: checks + 1 });
    }
  });

  it("a critical failure on the suffocation save is fatal", async () => {
    const marker = effect("s", { kind: "suffocating", checks: 0 });
    const deps = makeDeps({ rollSave: vi.fn(async () => "criticalFailure") });
    const c = makeCombatant({ effects: [marker] });
    await onCombatantTurnEnd({}, c, deps);
    expect(deps.kill).toHaveBeenCalledWith(c);
    expect(deps.applyDamage).not.toHaveBeenCalled();
  });

  it("a successful save with an escape ends suffocation; without one, suffocation continues undamaged", async () => {
    const escape = effect("s", { kind: "suffocating", checks: 1, escape: { save: "fortitude", dc: 26 } });
    const c = makeCombatant({ effects: [escape] });
    const deps = makeDeps({ rollSave: vi.fn(async () => "success") });
    await onCombatantTurnEnd({}, c, deps);
    expect(c.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["s"]);
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("can breathe again"));

    const plain = effect("s", { kind: "suffocating", checks: 1, escape: null });
    const deps2 = makeDeps({ rollSave: vi.fn(async () => "success") });
    const c2 = makeCombatant({ effects: [plain] });
    await onCombatantTurnEnd({}, c2, deps2);
    expect(c2.actor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(deps2.applyDamage).not.toHaveBeenCalled();
    expect(plain.update).toHaveBeenCalled();
  });

  it("a human-driven character gets a GM confirmation card, not an automatic roll (#1095)", async () => {
    const marker = effect("s", { kind: "suffocating", checks: 0 });
    const c = makeCombatant({ type: "character", effects: [marker] });
    const deps = makeDeps({ isAgentControlled: () => false, whisperCard: vi.fn(async () => {}) });
    await onCombatantTurnEnd({}, c, deps);
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.whisperCard).toHaveBeenCalledWith(expect.stringContaining("DC 20 Fortitude save"), expect.objectContaining({ checks: 0, dc: 20 }));
  });

  it("whileGrabbed ties the air effect to the grabbed/restrained condition", async () => {
    const air = effect("air", { kind: "remainingAir", whileGrabbed: true }, { air: 5 });
    const free = makeCombatant({ effects: [air] });
    await onCombatantTurnEnd({}, free, makeDeps());
    expect(free.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["air"]);
    expect(air.update).not.toHaveBeenCalled();

    const air2 = effect("air", { kind: "remainingAir", whileGrabbed: true }, { air: 5 });
    const held = makeCombatant({ effects: [air2], conditions: ["restrained"] });
    await onCombatantTurnEnd({}, held, makeDeps());
    expect(air2.update).toHaveBeenCalledWith({ "system.badge.value": 4 });
  });

  it("never throws when a collaborator fails", async () => {
    const marker = effect("s", { kind: "suffocating", checks: 0 });
    const deps = makeDeps({ rollSave: vi.fn(async () => { throw new Error("x"); }) });
    await expect(onCombatantTurnEnd({}, makeCombatant({ effects: [marker] }), deps)).resolves.toBeUndefined();
  });
});
