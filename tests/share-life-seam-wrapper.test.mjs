// @vitest-environment jsdom
// #2827: the applyDamage wrapper (reaction-intercept.mjs) hands every damage call to the Share Life seam, which receives the IWR-adjusting original; the seam's own
// behaviour is tests/share-life-seam.test.mjs. Wiring pin: the wrapper calls the seam once per call with the actor and the (key-stripped) args, and the seam's
// callback reaches the system's original applyDamage with the args the seam passes (the halved ones).
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ seam: vi.fn(async (_actor, args, callOriginal) => callOriginal(args)) }));
vi.mock("../scripts/share-life-seam.mjs", () => ({ shareLifeApplyDamage: mocks.seam, isSeamInFlight: () => false }));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}), attackReactionsInFlight: new Map(), collectConditionReactionOptions: () => [], collectDefensiveReactionOptions: () => [],
  collectSaveReactionOptions: () => [], commitSaveRerollReaction: async () => true, executeAcBonusReaction: async () => ({}), executeConditionReaction: async () => ({}),
  executeShieldBlock: async () => ({}), getReactionUsed: () => false, isActiveGmClient: () => true, isExcludedFromAutoPlay: () => true, isModuleApplyingCondition: () => false,
  isModuleCombat: () => true, partyActorIds: () => new Set(), resolveAllyProtection: async () => ({ resistance: 0, negate: false, after: null }),
  applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)),
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));
const mod = await import("../scripts/reaction-intercept.mjs");

beforeEach(() => {
  vi.clearAllMocks();
  globalThis.game = { combats: { contents: [] }, settings: { get: vi.fn(() => true) }, users: {}, user: { isGM: true }, system: { version: "8.5.0" } };
  globalThis.foundry = { utils: { randomID: () => "x", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  mod.resetInterceptionState({ verified: true });
});

describe("the applyDamage wrapper routes through the Share Life seam", () => {
  it("one seam call per applyDamage with the actor and the args; the original runs with what the seam passes on", async () => {
    const original = vi.fn(async () => "done");
    const documentClass = { prototype: { applyDamage: original } };
    mod.installApplyDamageWrapper({ documentClass });
    const actor = { id: "a1", name: "Host", type: "npc", attributes: { resistances: [], weaknesses: [], immunities: [] } };
    mocks.seam.mockImplementationOnce(async (_a, args, callOriginal) => callOriginal({ ...args, damage: 10 }));
    const damage = { total: 20 };
    const result = await documentClass.prototype.applyDamage.call(actor, { damage, token: { id: "t1" }, rollOptions: new Set() });
    expect(result).toBe("done");
    expect(mocks.seam).toHaveBeenCalledTimes(1);
    expect(mocks.seam.mock.calls[0][0]).toBe(actor);
    expect(mocks.seam.mock.calls[0][1].damage).toBe(damage);
    expect(original).toHaveBeenCalledTimes(1);
    expect(original.mock.calls[0][0].damage).toBe(10);
  });
});
