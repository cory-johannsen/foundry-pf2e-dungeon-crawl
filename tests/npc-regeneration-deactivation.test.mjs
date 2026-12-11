// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ activeGm: vi.fn(() => true) }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}),
  attackReactionsInFlight: new Map(),
  collectConditionReactionOptions: () => [],
  collectDefensiveReactionOptions: () => [],
  collectSaveReactionOptions: () => [],
  commitSaveRerollReaction: async () => true,
  executeAcBonusReaction: async () => ({}),
  executeConditionReaction: async () => ({}),
  executeShieldBlock: async () => ({}),
  getReactionUsed: () => false,
  isActiveGmClient: () => mocks.activeGm(),
  isExcludedFromAutoPlay: () => true,
  isModuleApplyingCondition: () => false,
  isModuleCombat: () => true,
  partyActorIds: () => new Set(),
  resolveAllyProtection: async () => ({ resistance: 0, negate: false, after: null }),
  applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)),
  rollNpcSelfSave: async () => "success",
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));
const mod = await import("../scripts/reaction-intercept.mjs");
const regen = await import("../scripts/npc-regeneration.mjs");

// #1671: listed damage deactivates regeneration BEFORE it is applied; the mark expires at the end of the creature's next turn.
const MODULE = "pf2e-dungeon-crawl";
const rule = (over = {}) => ({ key: "FastHealing", type: "regeneration", value: 20, deactivatedBy: ["fire", "acid"], ignored: false, ...over });
const roll = (...types) => ({ total: 10, instances: types.map((type) => ({ type })) });

function troll(over = {}) {
  const a = {
    id: "troll", name: "Troll", type: "npc", rules: [rule()], flags: {},
    setFlag: vi.fn(async (m, k, v) => { (a.flags[m] ??= {})[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete a.flags[m]?.[k]; }),
    ...over,
  };
  return a;
}
const phaseOf = (a) => a.flags[MODULE]?.regeneration?.phase;

describe("markDeactivated (#1671)", () => {
  it("marks pending on listed damage of an active NPC", async () => {
    const a = troll();
    await expect(regen.markDeactivated(a, roll("fire"))).resolves.toBe(true);
    expect(phaseOf(a)).toBe("pending");
  });
  it("does not mark for unlisted damage, a bare number, a character, no rule, or an ignored rule", async () => {
    for (const [a, d] of [
      [troll(), roll("bludgeoning")],
      [troll(), 12],
      [troll(), -8],
      [troll({ type: "character" }), roll("fire")],
      [troll({ rules: [] }), roll("fire")],
      [troll({ rules: [rule({ ignored: true })] }), roll("fire")],
      [troll({ rules: [rule({ type: "fast-healing", deactivatedBy: undefined })] }), roll("fire")],
    ]) {
      await expect(regen.markDeactivated(a, d)).resolves.toBe(false);
      expect(a.setFlag).not.toHaveBeenCalled();
    }
  });
  it("a second listed hit while still pending changes nothing", async () => {
    const a = troll({ flags: { [MODULE]: { regeneration: { phase: "pending" } } } });
    await expect(regen.markDeactivated(a, roll("acid"))).resolves.toBe(false);
    expect(a.setFlag).not.toHaveBeenCalled();
    expect(phaseOf(a)).toBe("pending");
  });
  it("a listed hit during the creature's own deactivated turn restarts the mark (it lasts through its NEXT turn)", async () => {
    const a = troll({ flags: { [MODULE]: { regeneration: { phase: "turn" } } } });
    await expect(regen.markDeactivated(a, roll("fire"))).resolves.toBe(true);
    expect(phaseOf(a)).toBe("pending");
    await regen.advanceDeactivation(a, "endTurn"); // the turn it was hit on ends: still off
    expect(phaseOf(a)).toBe("pending");
    await regen.advanceDeactivation(a, "startTurn");
    await regen.advanceDeactivation(a, "endTurn");
    expect(regen.isRegenerationActive(a)).toBe(true);
  });
  it("an unlisted hit during the deactivated turn leaves the mark alone", async () => {
    const a = troll({ flags: { [MODULE]: { regeneration: { phase: "turn" } } } });
    await expect(regen.markDeactivated(a, roll("bludgeoning"))).resolves.toBe(false);
    expect(phaseOf(a)).toBe("turn");
  });
  it("never throws (a failing write returns false)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = troll({ setFlag: vi.fn(async () => { throw new Error("nope"); }) });
    await expect(regen.markDeactivated(a, roll("fire"))).resolves.toBe(false);
    await expect(regen.markDeactivated(null, roll("fire"))).resolves.toBe(false);
  });
});

describe("advanceDeactivation (#1671)", () => {
  it("pending -> turn at the start of the creature's next turn, cleared at its end", async () => {
    const a = troll();
    await regen.markDeactivated(a, roll("fire"));
    await regen.advanceDeactivation(a, "endTurn"); // the turn it was damaged on ends: still pending
    expect(phaseOf(a)).toBe("pending");
    await regen.advanceDeactivation(a, "startTurn");
    expect(phaseOf(a)).toBe("turn");
    expect(regen.isRegenerationActive(a)).toBe(false);
    await regen.advanceDeactivation(a, "startTurn");
    expect(phaseOf(a)).toBe("turn");
    await regen.advanceDeactivation(a, "endTurn");
    expect(phaseOf(a)).toBeUndefined();
    expect(regen.isRegenerationActive(a)).toBe(true);
  });
  it("damage taken on its own turn lasts through its following turn", async () => {
    const a = troll();
    await regen.advanceDeactivation(a, "startTurn"); // own turn begins, nothing marked
    await regen.markDeactivated(a, roll("acid")); // hit during that turn
    await regen.advanceDeactivation(a, "endTurn"); // that turn ends
    expect(phaseOf(a)).toBe("pending");
    await regen.advanceDeactivation(a, "startTurn");
    await regen.advanceDeactivation(a, "endTurn");
    expect(regen.isRegenerationActive(a)).toBe(true);
  });
  it("does nothing for a character, an unmarked actor, or a thrown write", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = troll({ type: "character", flags: { [MODULE]: { regeneration: { phase: "pending" } } } });
    await regen.advanceDeactivation(c, "startTurn");
    expect(c.setFlag).not.toHaveBeenCalled();
    const a = troll();
    await regen.advanceDeactivation(a, "endTurn");
    expect(a.unsetFlag).not.toHaveBeenCalled();
    const bad = troll({ flags: { [MODULE]: { regeneration: { phase: "turn" } } }, unsetFlag: vi.fn(async () => { throw new Error("x"); }) });
    await expect(regen.advanceDeactivation(bad, "endTurn")).resolves.toBeUndefined();
    await expect(regen.advanceDeactivation(null, "endTurn")).resolves.toBeUndefined();
  });
});

describe("clearRegenerationAtCombatEnd (#1671)", () => {
  it("clears the mark on every NPC combatant, skipping the rest", async () => {
    const marked = troll({ flags: { [MODULE]: { regeneration: { phase: "pending" } } } });
    const clean = troll();
    await regen.clearRegenerationAtCombatEnd({ combatants: [{ actor: marked }, { actor: clean }, { actor: null }] });
    expect(phaseOf(marked)).toBeUndefined();
    expect(clean.unsetFlag).not.toHaveBeenCalled();
    await expect(regen.clearRegenerationAtCombatEnd(null)).resolves.toBeUndefined();
  });
});

describe("applyDamage wrapper marks before the damage (#1671)", () => {
  let order;
  let original;
  let wrapped;
  let actor;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.activeGm.mockReturnValue(true);
    order = [];
    actor = troll({
      setFlag: vi.fn(async (m, k, v) => { order.push("mark"); (actor.flags[m] ??= {})[k] = v; }),
    });
    original = vi.fn(async () => { order.push("damage"); return "ok"; });
    const documentClass = { prototype: { applyDamage: original } };
    mod.installApplyDamageWrapper({ documentClass });
    wrapped = documentClass.prototype.applyDamage;
    globalThis.game = { combats: { contents: [] }, settings: { get: vi.fn(() => true) }, users: {}, user: { isGM: true }, system: { version: "8.5.0" } };
    globalThis.foundry = { utils: { randomID: () => "x", escapeHTML: (s) => s } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [] };
    globalThis.ui = { notifications: { warn: vi.fn() } };
    mod.resetInterceptionState({ verified: true });
  });

  it("writes the mark before the original applyDamage runs, for fire damage", async () => {
    await expect(wrapped.call(actor, { damage: roll("fire"), token: {} })).resolves.toBe("ok");
    expect(order).toEqual(["mark", "damage"]);
    expect(phaseOf(actor)).toBe("pending");
  });
  it("does not mark for bludgeoning damage, a bare number or a healing application", async () => {
    await wrapped.call(actor, { damage: roll("bludgeoning"), token: {} });
    await wrapped.call(actor, { damage: 12, token: {} });
    await wrapped.call(actor, { damage: -8, token: {}, skipIWR: true });
    expect(order).toEqual(["damage", "damage", "damage"]);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
  it("a second listed hit does not extend the mark", async () => {
    await wrapped.call(actor, { damage: roll("fire"), token: {} });
    await wrapped.call(actor, { damage: roll("acid"), token: {} });
    expect(actor.setFlag).toHaveBeenCalledTimes(1);
  });
  it("the damage still applies, unchanged, when the mark write throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    actor.setFlag = vi.fn(async () => { throw new Error("db down"); });
    const args = { damage: roll("fire"), token: {} };
    await expect(wrapped.call(actor, args)).resolves.toBe("ok");
    expect(original.mock.calls[0][0]).toBe(args);
  });
  it("a creature killed by the listed hit is defeated normally: the hit applies and nothing else runs", async () => {
    await wrapped.call(actor, { damage: roll("fire"), token: {} });
    expect(original).toHaveBeenCalledTimes(1);
  });
  it("a negated (ally-protected) hit does not deactivate", async () => {
    const { markDeactivatedFor } = regen;
    expect(typeof markDeactivatedFor).toBe("function");
    await expect(markDeactivatedFor(actor, { damage: roll("fire"), __allyProtection: { negate: true } })).resolves.toBe(false);
    expect(actor.setFlag).not.toHaveBeenCalled();
  });
});
