import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  moduleCombat: vi.fn(() => true),
  rolling: vi.fn(() => false),
  collect: vi.fn(() => []),
  holdMs: vi.fn(() => 3000),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  collectDefensiveReactionOptions: vi.fn(() => []),
  isModuleCombat: mocks.moduleCombat,
  isModuleRollingSave: mocks.rolling,
  markReactionUsed: vi.fn(),
}));
vi.mock("../scripts/reaction-intercept.mjs", () => ({
  collectSaveRerollOptions: mocks.collect,
  recordSaveRerollError: vi.fn(),
  reserveSaveRerollReactor: vi.fn(),
  saveRerollHoldMs: mocks.holdMs,
  reactionInterceptionSettingOn: () => true,
}));

const { installCheckRollInterception } = await import("../scripts/check-roll-install.mjs");

const catOption = {
  reactor: { id: "cat" },
  def: { id: "cats-luck", label: "Cat's Luck", priority: 7 },
  ctx: { item: {}, saverIsAllyOfReactor: true },
};
let original;
let combat;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.moduleCombat.mockReturnValue(true);
  mocks.rolling.mockReturnValue(false);
  mocks.holdMs.mockReturnValue(3000);
  original = vi.fn(async (_c, ctx, _e, cb) => {
    const message = { toObject: () => ({ n: ctx.isReroll ? 2 : 1 }), updateSource: vi.fn(), flavor: "" };
    const roll = { total: ctx.isReroll ? 25 : 8, degreeOfSuccess: ctx.isReroll ? 2 : 1, dice: [] };
    await cb?.(roll, ctx.isReroll ? "success" : "failure", message);
    return roll;
  });
  combat = { id: "cmb", round: 1, combatants: [{ id: "cat", tokenId: "t-cat", actor: {} }] };
  globalThis.foundry = { utils: { randomID: () => "rid" } };
  globalThis.ChatMessage = { create: vi.fn(async (d) => d) };
  globalThis.game = { user: { isGM: false }, system: { version: "8.5.0" }, pf2e: { Check: { roll: original } }, combat };
});

describe("installCheckRollInterception (#1035)", () => {
  it("installs on a PLAYER client too (a player's own save rolls there)", () => {
    expect(installCheckRollInterception()).toBe(true);
    expect(game.pf2e.Check.roll.__pf2edcWrapped).toBe(true);
  });

  it("a player's eligible save is held, rerolled and posted as one card", async () => {
    mocks.collect.mockReturnValue([catOption]);
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "reflex" }, { type: "saving-throw", token: { id: "t-cat" }, dc: { value: 20 }, domains: ["reflex"], createMessage: true });
    expect(original).toHaveBeenCalledTimes(2);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0]).toEqual({ n: 2 });
  });

  it("leaves a save the module is rolling itself alone (applySaveReactions owns it)", async () => {
    mocks.collect.mockReturnValue([catOption]);
    mocks.rolling.mockReturnValue(true);
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "reflex" }, { type: "saving-throw", token: { id: "t-cat" }, domains: ["reflex"], createMessage: true });
    expect(original).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });

  it("holds nothing when the hold timeout is 0 (kill switch / setting)", async () => {
    mocks.collect.mockReturnValue([catOption]);
    mocks.holdMs.mockReturnValue(0);
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "reflex" }, { type: "saving-throw", token: { id: "t-cat" }, domains: ["reflex"], createMessage: true });
    expect(original).toHaveBeenCalledTimes(1);
  });

  it("a non-module combat is never touched", async () => {
    mocks.collect.mockReturnValue([catOption]);
    mocks.moduleCombat.mockReturnValue(false);
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "reflex" }, { type: "saving-throw", token: { id: "t-cat" }, domains: ["reflex"], createMessage: true });
    expect(original).toHaveBeenCalledTimes(1);
  });
});
