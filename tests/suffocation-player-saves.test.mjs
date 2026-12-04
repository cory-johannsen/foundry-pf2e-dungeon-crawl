import { describe, it, expect, vi, beforeEach } from "vitest";
import { onCombatantTurnEnd } from "../scripts/save-outcome-hooks.mjs";
import { buildSuffocationCard, onSuffocationCardClick } from "../scripts/breath-hooks.mjs";
import { resolveSuffocationRoll } from "../scripts/save-outcome-hooks.mjs";

// #1095: GM-confirmed suffocation saves for player characters.

const MODULE = "pf2e-dungeon-crawl";

function marker(checks = 0, extra = {}) {
  return {
    id: "suf",
    flags: { [MODULE]: { saveOutcome: { kind: "suffocating", checks, ...extra } } },
    update: vi.fn(async function (d) {
      const k = `flags.${MODULE}.saveOutcome.checks`;
      if (k in d) this.flags[MODULE].saveOutcome.checks = d[k];
    }),
  };
}

function makeCombatant({ type = "character", effect = marker() } = {}) {
  return {
    id: "c1",
    name: "Pc",
    tokenId: "tok",
    actor: { id: "a1", name: "Pc", type, itemTypes: { effect: [effect] }, getCondition: () => null, deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
}

function makeDeps(over = {}) {
  return {
    isAgentControlled: () => false,
    attackedOrCast: () => false,
    startSuffocating: vi.fn(async () => {}),
    rollSave: vi.fn(async () => "failure"),
    applyDamage: vi.fn(async () => {}),
    kill: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
    whisper: vi.fn(async () => {}),
    whisperCard: vi.fn(async () => {}),
    suffocationConfirm: () => true,
    ...over,
  };
}

const combat = { id: "cb1" };

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("player suffocation turn-end (#1095)", () => {
  it("with the setting on, posts exactly one GM card and rolls nothing", async () => {
    const c = makeCombatant();
    const deps = makeDeps();
    await onCombatantTurnEnd(combat, c, deps);
    expect(deps.whisperCard).toHaveBeenCalledTimes(1);
    const [html, flags] = deps.whisperCard.mock.calls[0];
    expect(html).toContain('data-action="roll"');
    expect(html).toContain("DC 20");
    expect(flags).toEqual({ actorId: "a1", tokenId: "tok", combatId: "cb1", checks: 0, dc: 20 });
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.applyDamage).not.toHaveBeenCalled();
  });
  it("with the setting off, rolls at once like a monster", async () => {
    const e = marker(1);
    const c = makeCombatant({ effect: e });
    const deps = makeDeps({ suffocationConfirm: () => false });
    await onCombatantTurnEnd(combat, c, deps);
    expect(deps.whisperCard).not.toHaveBeenCalled();
    expect(deps.rollSave).toHaveBeenCalledWith(c, { save: "fortitude", dc: 25 });
    expect(deps.applyDamage).toHaveBeenCalledWith(c, "2d10");
    expect(e.update).toHaveBeenCalledWith({ [`flags.${MODULE}.saveOutcome.checks`]: 2 });
  });
  it("monster/NPC suffocation is unchanged (rolls, no card)", async () => {
    const c = makeCombatant({ type: "npc" });
    const deps = makeDeps();
    await onCombatantTurnEnd(combat, c, deps);
    expect(deps.whisperCard).not.toHaveBeenCalled();
    expect(deps.rollSave).toHaveBeenCalled();
    expect(deps.applyDamage).toHaveBeenCalledWith(c, "1d10");
  });
});

describe("buildSuffocationCard", () => {
  it("carries both buttons", () => {
    const html = buildSuffocationCard({ name: "Pc", dc: 25, checks: 1 });
    expect(html).toContain('data-action="roll"');
    expect(html).toContain('data-action="skip"');
    expect(html).toContain("DC 25");
  });
});

describe("onSuffocationCardClick", () => {
  function setup({ checks = 0, cardChecks = checks, resolved = false, rollSave } = {}) {
    const e = marker(checks);
    const c = makeCombatant({ effect: e });
    const message = { id: "m", getFlag: vi.fn(() => ({ actorId: "a1", tokenId: "tok", combatId: "cb1", checks: cardChecks, dc: 20, resolved })) };
    const deps = makeDeps({
      ...(rollSave ? { rollSave } : {}),
      findCombatant: vi.fn(() => c),
      resolveSuffocationRoll,
      resolveCard: vi.fn(async () => {}),
    });
    return { e, c, message, deps };
  }

  it("Roll applies (checks+1)d10 on failure and advances checks", async () => {
    const { e, c, message, deps } = setup({ checks: 2 });
    expect(await onSuffocationCardClick({ action: "roll", message, deps })).toBe("rolled");
    expect(deps.applyDamage).toHaveBeenCalledWith(c, "3d10");
    expect(e.flags[MODULE].saveOutcome.checks).toBe(3);
    expect(deps.resolveCard).toHaveBeenCalled();
  });
  it("a critical failure marks the character dead", async () => {
    const { c, message, deps } = setup({ rollSave: vi.fn(async () => "criticalFailure") });
    expect(await onSuffocationCardClick({ action: "roll", message, deps })).toBe("rolled");
    expect(deps.kill).toHaveBeenCalledWith(c);
  });
  it("a success without escape just advances", async () => {
    const { e, message, deps } = setup({ rollSave: vi.fn(async () => "success") });
    await onSuffocationCardClick({ action: "roll", message, deps });
    expect(deps.applyDamage).not.toHaveBeenCalled();
    expect(e.flags[MODULE].saveOutcome.checks).toBe(1);
  });
  it("Skip does not advance checks and posts the public note", async () => {
    const { e, message, deps } = setup();
    expect(await onSuffocationCardClick({ action: "skip", message, deps })).toBe("skipped");
    expect(e.update).not.toHaveBeenCalled();
    expect(deps.rollSave).not.toHaveBeenCalled();
    expect(deps.announce).toHaveBeenCalledWith(expect.stringContaining("suffocation save was skipped (GM to resolve)"));
    expect(deps.resolveCard).toHaveBeenCalled();
  });
  it("an already-resolved card, or one for an older checks value, is stale", async () => {
    const a = setup({ resolved: true });
    expect(await onSuffocationCardClick({ action: "roll", message: a.message, deps: a.deps })).toBe("stale");
    const b = setup({ checks: 2, cardChecks: 1 });
    expect(await onSuffocationCardClick({ action: "roll", message: b.message, deps: b.deps })).toBe("stale");
    expect(a.deps.rollSave).not.toHaveBeenCalled();
    expect(b.deps.rollSave).not.toHaveBeenCalled();
  });
  it("a throwing or empty roll returns retry and keeps the card", async () => {
    const t = setup({ rollSave: vi.fn(async () => { throw new Error("x"); }) });
    expect(await onSuffocationCardClick({ action: "roll", message: t.message, deps: t.deps })).toBe("retry");
    expect(t.deps.resolveCard).not.toHaveBeenCalled();
    const n = setup({ rollSave: vi.fn(async () => null) });
    expect(await onSuffocationCardClick({ action: "roll", message: n.message, deps: n.deps })).toBe("retry");
    expect(n.deps.resolveCard).not.toHaveBeenCalled();
  });
});
