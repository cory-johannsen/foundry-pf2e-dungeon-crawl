// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const mocks = vi.hoisted(() => ({ activeGm: vi.fn(() => true) }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}), attackReactionsInFlight: new Map(), collectConditionReactionOptions: () => [], collectDefensiveReactionOptions: () => [],
  collectSaveReactionOptions: () => [], commitSaveRerollReaction: async () => true, executeAcBonusReaction: async () => ({}), executeConditionReaction: async () => ({}),
  executeShieldBlock: async () => ({}), getReactionUsed: () => false, isActiveGmClient: () => mocks.activeGm(), isExcludedFromAutoPlay: () => true,
  isModuleApplyingCondition: () => false, isModuleCombat: () => true, partyActorIds: () => new Set(),
  resolveAllyProtection: async () => ({ resistance: 0, negate: false, after: null }), applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)),
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));
const mod = await import("../scripts/reaction-intercept.mjs");
const { setHazardDamageHandler } = await import("../scripts/hazard-damage-seam.mjs");
const { prisonActor, HARDNESS } = await import("./helpers/aethusa-prison.mjs");

// #3452: the applyDamage wrapper's ONE forwarding call. The damage is read from the args (the live DamageRoll: `instances` an Array with a string
// `type` and a numeric `total`), after pf2e has applied it ("takes the damage, then gains immunity").
requirePf2eDataDir();
const fireRoll = (total) => ({ total, instances: [{ type: "fire", total, persistent: false }] });
let order;
let original;
let wrapped;
const handler = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  order = [];
  globalThis.game = { combats: { contents: [] }, settings: { get: vi.fn(() => true) }, users: {}, user: { isGM: true }, system: { version: "8.5.0" } };
  globalThis.foundry = { utils: { randomID: () => "x", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  mod.resetInterceptionState({ verified: true });
  handler.mockImplementation(async () => { order.push("handler"); });
  setHazardDamageHandler(handler);
  original = vi.fn(async () => { order.push("original"); });
  const documentClass = { prototype: { applyDamage: original } };
  mod.installApplyDamageWrapper({ documentClass });
  wrapped = documentClass.prototype.applyDamage;
});

describe("the applyDamage wrapper forwards a hazard's damage (#3452)", () => {
  it("after the original applyDamage, with the types and the amount read from the DamageRoll args", async () => {
    const prison = prisonActor();
    await wrapped.call(prison, { damage: fireRoll(40), token: { id: "t" }, rollOptions: new Set() });
    expect(order).toEqual(["original", "handler"]);
    expect(handler).toHaveBeenCalledWith(prison, { types: ["fire"], amount: 40 - HARDNESS });
  });
  it("a heal, damage the hardness absorbs and a creature's damage forward nothing", async () => {
    await wrapped.call(prisonActor(), { damage: -30, token: { id: "t" } });
    await wrapped.call(prisonActor(), { damage: fireRoll(HARDNESS), token: { id: "t" } });
    await wrapped.call({ id: "pc", type: "character", items: [] }, { damage: fireRoll(90), token: { id: "t" } });
    expect(handler).not.toHaveBeenCalled();
    expect(original).toHaveBeenCalledTimes(3);
  });
  it("a handler that throws never stops the damage or the call", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    handler.mockRejectedValue(new Error("x"));
    await expect(wrapped.call(prisonActor(), { damage: fireRoll(60), token: { id: "t" } })).resolves.toBeUndefined();
    expect(original).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
  it("a failing original applyDamage forwards nothing", async () => {
    original.mockRejectedValue(new Error("boom"));
    await expect(wrapped.call(prisonActor(), { damage: fireRoll(60), token: { id: "t" } })).rejects.toThrow("boom");
    expect(handler).not.toHaveBeenCalled();
  });
});
