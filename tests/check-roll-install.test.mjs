import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  moduleCombat: vi.fn(() => true),
  rolling: vi.fn(() => false),
  collect: vi.fn(() => []),
  holdMs: vi.fn(() => 3000),
  recordEvent: vi.fn(async () => {}),
  skillCollect: vi.fn(() => []),
  skillCommit: vi.fn(async () => ({ penalty: null, cancel: false })),
  luckCollect: vi.fn(() => []), // #1893
}));
vi.mock("../scripts/npc-skill-reaction-rolls.mjs", () => ({
  collectSkillRerollOptions: mocks.luckCollect,
  collectSkillBoostOptions: vi.fn(() => []),
  commitSkillBoost: vi.fn(async () => ({ penalty: null })),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  collectDefensiveReactionOptions: vi.fn(() => []),
  isModuleCombat: mocks.moduleCombat,
  isModuleRollingSave: mocks.rolling,
  markReactionUsed: vi.fn(),
  getReactionUsed: vi.fn(() => false),
  recordMythicEvent: mocks.recordEvent,
  collectActionInReachSkillOptions: mocks.skillCollect,
  commitSkillCheckReaction: mocks.skillCommit,
}));
vi.mock("../scripts/reaction-intercept.mjs", () => ({
  collectSaveRerollOptions: mocks.collect,
  recordSaveRerollError: vi.fn(),
  reserveSaveRerollReactor: vi.fn(),
  unveilReactionAvailable: vi.fn(() => true),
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
  mocks.luckCollect.mockReturnValue([]);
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

describe("installCheckRollInterception: the luck rerolls (#1893)", () => {
  const luckOption = { reactor: { id: "cat", name: "Thiarvo" }, row: { key: "skill-reaction|halfling-luck-thiarvo", name: "Halfling Luck", kind: "ownReroll" }, item: { id: "it1" } };
  const skillCtx = (over = {}) => ({ type: "skill-check", token: { id: "t-cat" }, dc: { value: 20 }, domains: ["athletics"], createMessage: true, ...over });

  it("a failed skill check with a luck option is held, rerolled once and posted as the one card, with the commit flag", async () => {
    mocks.luckCollect.mockReturnValue([luckOption]);
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "athletics" }, skillCtx());
    expect(mocks.luckCollect).toHaveBeenCalledTimes(1);
    expect(mocks.luckCollect.mock.calls[0][2]).toMatchObject({ type: "skill-check", slug: "athletics", dc: 20 });
    expect(original).toHaveBeenCalledTimes(2);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0]).toEqual({ n: 2 });
  });

  it("also holds a save a MODULE roll is making (no registry row owns these items), unlike Cat's Luck", async () => {
    mocks.luckCollect.mockReturnValue([luckOption]);
    mocks.rolling.mockReturnValue(true);
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "reflex" }, skillCtx({ type: "saving-throw", domains: ["reflex"] }));
    expect(original).toHaveBeenCalledTimes(2);
  });

  it("with no luck option it is one plain roll; with a zero hold timeout nothing is asked", async () => {
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "athletics" }, skillCtx());
    expect(original).toHaveBeenCalledTimes(1);
    mocks.luckCollect.mockClear();
    mocks.holdMs.mockReturnValue(0);
    await game.pf2e.Check.roll({ slug: "athletics" }, skillCtx());
    expect(mocks.luckCollect).not.toHaveBeenCalled();
  });
});

describe("installCheckRollInterception: Rewrite Fate for AI mythic actors (#1117)", () => {
  const makeActor = (value = 2) => {
    const a = {
      id: "a-ai",
      type: "character",
      level: 10,
      system: { resources: { mythicPoints: { value, max: 3 } } },
      itemTypes: { action: [{ slug: "rewrite-fate" }], feat: [] },
      update: vi.fn(async (patch) => {
        a.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"];
      }),
    };
    return a;
  };
  const makeCheck = () => {
    const modifiers = [{ slug: "proficiency", type: "proficiency", modifier: 15, enabled: true, label: "Expert" }];
    const check = {
      slug: "reflex",
      get modifiers() {
        return [...modifiers];
      },
      totalModifier: 15,
      calculateTotal: vi.fn(() => {
        check.totalModifier = modifiers.filter((m) => m.enabled).reduce((n, m) => n + m.modifier, 0);
      }),
    };
    return check;
  };
  let actor;
  const aiCtx = (over = {}) => ({ type: "saving-throw", token: { id: "t-ai" }, dc: { value: 24 }, domains: ["reflex"], damaging: true, options: new Set(["damaging-effect"]), createMessage: true, ...over });
  beforeEach(() => {
    mocks.collect.mockReturnValue([]);
    actor = makeActor();
    const totals = [];
    original = vi.fn(async (check, ctx, _e, cb) => {
      totals.push(check.totalModifier);
      const message = { toObject: () => ({ n: ctx.isReroll ? 2 : 1 }), updateSource: vi.fn(), flavor: "" };
      const roll = { total: ctx.isReroll ? 28 : 6, degreeOfSuccess: ctx.isReroll ? 2 : 0, dice: [] };
      await cb?.(roll, ctx.isReroll ? "success" : "criticalFailure", message);
      return roll;
    });
    original.totals = totals;
    combat.combatants = [{ id: "ai", tokenId: "t-ai", isDefeated: false, actor, getFlag: (_m, k) => (k === "agentControlled" ? true : undefined) }];
    globalThis.game = {
      user: { isGM: true },
      system: { version: "8.5.0" },
      pf2e: { Check: { roll: original }, settings: { variants: { pwol: { enabled: false } } } },
      combat,
    };
  });

  it("on a GM client, rerolls an AI mythic actor's critically failed save at mythic proficiency, spending one point and posting one card", async () => {
    installCheckRollInterception();
    const check = makeCheck();
    const result = await game.pf2e.Check.roll(check, aiCtx());
    expect(original).toHaveBeenCalledTimes(2);
    expect(original.totals).toEqual([15, 20]);
    expect(result.total).toBe(28);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(ChatMessage.create.mock.calls[0][0]).toEqual({ n: 2 });
    expect(actor.system.resources.mythicPoints.value).toBe(1);
    expect(check.totalModifier).toBe(15);
  });

  it("also applies while the module is rolling the save itself (its caller reads the winning roll)", async () => {
    mocks.rolling.mockReturnValue(true);
    mocks.collect.mockReturnValue([catOption]);
    installCheckRollInterception();
    const result = await game.pf2e.Check.roll(makeCheck(), aiCtx());
    expect(result.total).toBe(28);
    expect(actor.system.resources.mythicPoints.value).toBe(1);
  });

  it("records the Rewrite Fate spend in the AI history after the card", async () => {
    installCheckRollInterception();
    await game.pf2e.Check.roll(makeCheck(), aiCtx());
    expect(mocks.recordEvent).toHaveBeenCalledTimes(1);
    const [combatArg, combatantArg, event] = mocks.recordEvent.mock.calls[0];
    expect(combatArg).toBe(combat);
    expect(combatantArg.id).toBe("ai");
    expect(event).toMatchObject({ kind: "rewriteFate", summary: "Rewrite Fate", spent: 1, before: 2, after: 1 });
  });

  it("proficiency-without-level makes mythic proficiency 10", async () => {
    game.pf2e.settings.variants.pwol.enabled = true;
    installCheckRollInterception();
    await game.pf2e.Check.roll(makeCheck(), aiCtx());
    expect(original.totals).toEqual([15, 10]);
  });

  it("never on a player client", async () => {
    game.user.isGM = false;
    installCheckRollInterception();
    await game.pf2e.Check.roll(makeCheck(), aiCtx());
    expect(original).toHaveBeenCalledTimes(1);
    expect(actor.update).not.toHaveBeenCalled();
  });

  it("never for a combatant that is not AI-controlled, or outside a module combat", async () => {
    combat.combatants[0].getFlag = () => false;
    installCheckRollInterception();
    await game.pf2e.Check.roll(makeCheck(), aiCtx());
    expect(original).toHaveBeenCalledTimes(1);
    combat.combatants[0].getFlag = () => true;
    mocks.moduleCombat.mockReturnValue(false);
    await game.pf2e.Check.roll(makeCheck(), aiCtx());
    expect(original).toHaveBeenCalledTimes(2);
    expect(actor.update).not.toHaveBeenCalled();
  });

  it("an actor with no points left rolls once", async () => {
    actor.system.resources.mythicPoints.value = 0;
    installCheckRollInterception();
    await game.pf2e.Check.roll(makeCheck(), aiCtx());
    expect(original).toHaveBeenCalledTimes(1);
  });
});


describe("installCheckRollInterception: Unveil Secret reveal (#1612)", () => {
  const marker = { id: "m1", isExpired: false, delete: vi.fn(async () => {}), flags: { "pf2e-dungeon-crawl": { unveilSecret: { sourceCombatantId: "cd", lockedCondition: "frightened" } } } };
  beforeEach(() => {
    marker.delete.mockClear();
    game.combat = {
      id: "cmb",
      round: 2,
      combatants: [
        { id: "cpc", tokenId: "t-pc", isDefeated: false, actor: { id: "pc", itemTypes: { effect: [marker] } }, getFlag: () => false },
        { id: "cd", tokenId: "t-d", isDefeated: false, actor: { id: "d" }, getFlag: (_m, k) => (k === "agentControlled" ? true : undefined) },
      ],
    };
    game.user = { isGM: true };
    mocks.collect.mockReturnValue([]);
  });

  it("an AI dragon reveals on the marked creature's attack roll: two rolls, one card, marker ended", async () => {
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "strike" }, { type: "attack-roll", token: { id: "t-pc" }, dc: { value: 20 }, createMessage: true });
    expect(original).toHaveBeenCalledTimes(2);
    expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    // 8 then 25: the LOWER roll's card is the one posted.
    expect(ChatMessage.create.mock.calls[0][0]).toEqual({ n: 1 });
    expect(marker.delete).toHaveBeenCalledTimes(1);
  });

  it("holds on a Perception check: one roll, marker intact", async () => {
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "perception" }, { type: "perception-check", token: { id: "t-pc" }, createMessage: true });
    expect(original).toHaveBeenCalledTimes(1);
    expect(marker.delete).not.toHaveBeenCalled();
  });
});

describe("installCheckRollInterception: actionInReach skill-check reactions (#1403)", () => {
  const skillCtx = () => ({ type: "skill-check", token: { id: "t-cat" }, options: new Set(["action:trip"]), createMessage: true });
  const offered = [{ reactor: { id: "drake" }, def: { id: "tail-lash" }, ctx: {} }];
  beforeEach(() => {
    combat.combatants = [{ id: "cat", tokenId: "t-cat", isDefeated: false, actor: { id: "a" } }];
    mocks.skillCollect.mockReturnValue(offered);
    mocks.skillCommit.mockResolvedValue({ penalty: { slug: "tail-lash", label: "Tail Lash", modifier: -2, type: "circumstance" }, cancel: false });
  });

  it("on a GM client, runs the reaction before the roll and pushes its penalty onto the check", async () => {
    game.user.isGM = true;
    game.pf2e.Modifier = class {
      constructor(d) {
        Object.assign(this, d);
      }
    };
    installCheckRollInterception();
    const check = { slug: "athletics", push: vi.fn() };
    await game.pf2e.Check.roll(check, skillCtx());
    expect(mocks.skillCommit).toHaveBeenCalledTimes(1);
    expect(check.push).toHaveBeenCalledTimes(1);
    expect(check.push.mock.calls[0][0]).toMatchObject({ modifier: -2, type: "circumstance" });
    expect(original).toHaveBeenCalledTimes(1);
  });

  it("a cancelling reaction stops the roll", async () => {
    game.user.isGM = true;
    mocks.skillCommit.mockResolvedValue({ penalty: null, cancel: true });
    installCheckRollInterception();
    expect(await game.pf2e.Check.roll({ slug: "athletics", push: vi.fn() }, skillCtx())).toBeNull();
    expect(original).not.toHaveBeenCalled();
  });

  it("never on a player client (the commit writes the combat's reaction flag): the chat fallback covers it", async () => {
    game.user.isGM = false;
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "athletics", push: vi.fn() }, skillCtx());
    expect(mocks.skillCommit).not.toHaveBeenCalled();
    expect(original).toHaveBeenCalledTimes(1);
  });

  it("never outside a module combat", async () => {
    game.user.isGM = true;
    mocks.moduleCombat.mockReturnValue(false);
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "athletics", push: vi.fn() }, skillCtx());
    expect(mocks.skillCollect).not.toHaveBeenCalled();
  });
});

// #1965: the player-side intercept is the bleed lock alone; the GM chain runs it first.
describe("installCheckRollInterception: the bleed lock (#1965)", () => {
  const MODULE_ID = "pf2e-dungeon-crawl";
  const lockedScene = () => ({
    grid: { size: 100, distance: 5 },
    regions: { contents: [{ id: "r", testPoint: () => true, getFlag: (ns, k) => (ns === MODULE_ID && k === "zone" ? { bleedLock: true } : undefined) }] },
  });
  const flat = (token, option = "item:damage:type:bleed") => ({ type: "flat-check", token, actor: { id: "a" }, options: new Set([option]), createMessage: true, dc: { value: 15 } });
  beforeEach(() => {
    globalThis.ui = { notifications: { warn: vi.fn() } };
    globalThis.game.i18n = { localize: (k) => k };
    globalThis.game.scenes = { active: null };
  });

  it("a PLAYER's own bleed recovery inside a locked zone is cancelled: no roll, no card, one warning", async () => {
    game.user.isGM = false;
    const sc = lockedScene();
    installCheckRollInterception();
    const out = await game.pf2e.Check.roll({ slug: "pd-recovery" }, flat({ id: "t1", x: 0, y: 0, width: 1, height: 1, parent: sc }));
    expect(out).toBeNull();
    expect(original).not.toHaveBeenCalled();
    expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
  });
  it("on the player's client every other check is untouched, as are fire recoveries and bleed recoveries outside the zone", async () => {
    game.user.isGM = false;
    const sc = lockedScene();
    sc.regions.contents[0].testPoint = () => false;
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "pd-recovery" }, flat({ id: "t1", x: 0, y: 0, width: 1, height: 1, parent: sc }));
    const inScene = lockedScene();
    await game.pf2e.Check.roll({ slug: "pd-recovery" }, flat({ id: "t1", x: 0, y: 0, width: 1, height: 1, parent: inScene }, "item:damage:type:fire"));
    await game.pf2e.Check.roll({ slug: "reflex" }, { type: "saving-throw", token: { id: "t-cat", parent: inScene }, domains: ["reflex"], createMessage: true });
    expect(original).toHaveBeenCalledTimes(3);
    expect(ui.notifications.warn).not.toHaveBeenCalled();
  });
  it("on the GM client the lock runs before the other interceptors and still cancels", async () => {
    game.user.isGM = true;
    const sc = lockedScene();
    installCheckRollInterception();
    const out = await game.pf2e.Check.roll({ slug: "pd-recovery" }, flat({ id: "t1", x: 0, y: 0, width: 1, height: 1, parent: sc }));
    expect(out).toBeNull();
    expect(original).not.toHaveBeenCalled();
  });
  it("on the GM client a non-bleed flat check still reaches the original roll", async () => {
    game.user.isGM = true;
    installCheckRollInterception();
    await game.pf2e.Check.roll({ slug: "flat" }, flat({ id: "t1", x: 0, y: 0, width: 1, height: 1, parent: lockedScene() }, "target:hidden"));
    expect(original).toHaveBeenCalledTimes(1);
  });
});
