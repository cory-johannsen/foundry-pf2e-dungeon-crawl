// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

// #4259: a player's save spell stamps `spellSave` and the acting client rolls each AI target's save once per card.
const mocks = vi.hoisted(() => ({
  collect: vi.fn(() => []),
  commit: vi.fn(async () => ({})),
  isGm: vi.fn(() => true),
  excluded: vi.fn(() => true),
  rollSave: vi.fn(async () => "failure"),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}),
  attackReactionsInFlight: new Map(),
  collectConditionReactionOptions: () => [],
  collectDefensiveReactionOptions: () => [],
  collectSaveReactionOptions: () => [],
  collectPlayerSpellReactionOptions: mocks.collect,
  commitPlayerSpellReaction: mocks.commit,
  commitSaveRerollReaction: async () => true,
  executeAcBonusReaction: async () => ({}),
  executeConditionReaction: async () => ({}),
  executeShieldBlock: async () => ({}),
  getReactionUsed: () => false,
  isActiveGmClient: mocks.isGm,
  isExcludedFromAutoPlay: mocks.excluded,
  isModuleApplyingCondition: () => false,
  isModuleCombat: () => true,
  partyActorIds: () => new Set(),
  resolveAllyProtection: async () => ({ resistance: 0, negate: false, after: null }),
  applyDamageWithProtection: async () => {},
  rollSaveWithReactions: mocks.rollSave,
  applyConditionWithReactions: async () => true, // #4298
  SPELL_DEGREE_CORE: {}, // #4298
}));
vi.mock("../scripts/spell-degree-cast.mjs", () => ({ lookupSpellDegreeRow: () => ({ row: null }), getSpellDegreeTable: () => [], loadSpellDegreeTable: async () => [], applyRowDegreeTo: async () => {}, degreeItemFor: () => ({ id: "i" }) })); // #4298: no reviewed row here (its own tests: ai-spell-conditions)
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));

const mod = await import("../scripts/reaction-intercept.mjs");
const FLAG = "pf2e-dungeon-crawl";

let setting;
let combat;
let caster;
let reactor;
let spell;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.collect.mockReturnValue([]);
  mocks.isGm.mockReturnValue(true);
  mocks.excluded.mockReturnValue(true);
  setting = true;
  caster = { id: "cc", name: "Wizard", tokenId: "tok-c", actor: { id: "a-c" }, isDefeated: false };
  reactor = { id: "rc", name: "Mage", tokenId: "tok-r", actor: { id: "a-r" }, isDefeated: false };
  combat = {
    id: "cmb",
    round: 2,
    scene: { id: "sc" },
    combatants: [caster, reactor],
    getFlag: vi.fn(() => ({})),
  };
  spell = {
    name: "Fireball",
    rank: 3,
    system: { description: { value: "<p><strong>Success</strong> @UUID[Compendium.pf2e.conditionitems.Item.abc]{Frightened 1}</p>" }, defense: { save: { statistic: "reflex" } } },
    spellcasting: { statistic: { dc: { value: 24 } } },
  };
  globalThis.game = {
    combats: { contents: [combat], get: () => combat },
    settings: { get: vi.fn(() => setting) },
    user: { isGM: true, targets: new Set([{ document: { id: "tok-r" } }]) },
    system: { version: "8.5.0" },
  };
  globalThis.foundry = { utils: { randomID: () => "cid-1", escapeHTML: (s) => s } };
  mod.resetInterceptionState({ verified: true });
});

const spellMsg = (over = {}) => ({
  id: "m1",
  speaker: { scene: "sc", token: "tok-c" },
  item: spell,
  flags: { pf2e: { origin: { type: "spell", uuid: "Actor.a-c.Item.sp" }, casting: { id: "entry", tradition: "arcane" }, context: { type: "spell-cast" } } },
  updateSource: vi.fn(),
  ...over,
});
const stamp = (over = {}) => ({ combatId: "cmb", casterId: "cc", round: 2, targetIds: ["rc"], dc: 24, save: "reflex", basic: false, areaShape: null, ...over });
let cardSeq = 0;
const card = (s = stamp(), extra = {}) => ({ id: `card${++cardSeq}`, item: spell, flags: { [FLAG]: { spellSave: s, ...extra } }, setFlag: vi.fn(async () => {}) });

describe("interceptSpellMessage stamps the save (#4259)", () => {
  it("a spell with a save and no eligible reactor still gets the spellSave stamp, and no spellReaction", () => {
    const m = spellMsg();
    mod.interceptSpellMessage(m);
    expect(m.updateSource).toHaveBeenCalledTimes(1);
    const flags = m.updateSource.mock.calls[0][0].flags[FLAG];
    expect(flags.spellSave).toEqual({ combatId: "cmb", casterId: "cc", round: 2, targetIds: ["rc"], dc: 24, save: "reflex", basic: false, areaShape: null });
    expect(flags.spellReaction).toBeUndefined();
  });
  it("with an eligible reactor ONE write carries both stamps", () => {
    mocks.collect.mockReturnValue([{ reactor, def: { id: "counterspell" }, ctx: {} }]);
    const m = spellMsg();
    mod.interceptSpellMessage(m);
    expect(m.updateSource).toHaveBeenCalledTimes(1);
    const flags = m.updateSource.mock.calls[0][0].flags[FLAG];
    expect(flags.spellReaction).toMatchObject({ commitId: "cid-1", targetIds: ["rc"] });
    expect(flags.spellSave).toMatchObject({ save: "reflex", dc: 24 });
  });
  it("a spell with no save writes no stamp", () => {
    delete spell.system.defense;
    const m = spellMsg();
    mod.interceptSpellMessage(m);
    expect(m.updateSource).not.toHaveBeenCalled();
  });
  it("no targets writes no stamp; an AI caster, the kill switch and a defeated caster write nothing", () => {
    for (const setup of [
      () => { game.user.targets = new Set(); },
      () => { mocks.excluded.mockReturnValue(false); },
      () => { setting = false; },
      () => { caster.isDefeated = true; },
    ]) {
      setup();
      const m = spellMsg();
      mod.interceptSpellMessage(m);
      expect(m.updateSource).not.toHaveBeenCalled();
      mocks.excluded.mockReturnValue(true); setting = true; caster.isDefeated = false; game.user.targets = new Set([{ document: { id: "tok-r" } }]);
    }
  });
  it("an area spell stamps its shape; an already stamped card is not stamped again", () => {
    spell.system.area = { type: "cone", value: 15 };
    const m = spellMsg();
    mod.interceptSpellMessage(m);
    expect(m.updateSource.mock.calls[0][0].flags[FLAG].spellSave.areaShape).toBe("cone");
    const again = spellMsg();
    again.flags[FLAG] = { spellSave: stamp() };
    mod.interceptSpellMessage(again);
    expect(again.updateSource).not.toHaveBeenCalled();
  });
});

describe("rollAiSpellSaves (#4259)", () => {
  beforeEach(() => {
    reactor.actor = { id: "a-r", saves: { reflex: {} } };
    combat.isModule = true;
    globalThis.game.combats = { contents: [combat], get: () => combat };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
    mocks.excluded.mockImplementation((c) => c.id === "cc"); // the caster is a player; everyone else is AI
  });
  it("rolls once per AI target with the right arguments, pre-filled intercepted, persists the flag first and whispers the GM", async () => {
    const m = card();
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
    const [c, caster_, target, slug, dc, opts] = mocks.rollSave.mock.calls[0];
    expect([c, caster_, target, slug, dc]).toEqual([combat, caster, reactor, "reflex", 24]);
    expect(opts.spell).toBe(spell);
    expect(opts.intercepted).toEqual({ cancelledCasting: false, cancelledFor: new Set() });
    expect(m.setFlag).toHaveBeenCalledWith(FLAG, "aiSavesRolled", ["rc"]);
    expect(m.setFlag.mock.invocationCallOrder[0]).toBeLessThan(mocks.rollSave.mock.invocationCallOrder[0]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toContain("Mage");
  });
  it("an area spell passes the caster-cell area descriptor", async () => {
    caster.token = { x: 200, y: 100 };
    combat.scene = { id: "sc", grid: { size: 100 } };
    await mod.rollAiSpellSaves(card(stamp({ areaShape: "cone" })));
    expect(mocks.rollSave.mock.calls[0][5].area).toEqual({ origin: { gx: 2, gy: 1 }, shape: "cone" });
  });
  it("does nothing off the acting client", async () => {
    mocks.isGm.mockReturnValue(false);
    const m = card();
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave).not.toHaveBeenCalled();
    expect(m.setFlag).not.toHaveBeenCalled();
  });
  it("no stamp: nothing", async () => {
    await mod.rollAiSpellSaves({ id: "x", flags: {} });
    expect(mocks.rollSave).not.toHaveBeenCalled();
  });
  it("a player-controlled target and a defeated target are not rolled for", async () => {
    mocks.excluded.mockImplementation((c) => c.id === "cc" || c.id === "rc");
    await mod.rollAiSpellSaves(card());
    expect(mocks.rollSave).not.toHaveBeenCalled();
    mocks.excluded.mockImplementation((c) => c.id === "cc");
    reactor.isDefeated = true;
    await mod.rollAiSpellSaves(card(stamp(), {}));
    expect(mocks.rollSave).not.toHaveBeenCalled();
  });
  it("a second createChatMessage for the same card rolls nothing (in-memory)", async () => {
    const m = card();
    m.id = "dup1";
    await mod.rollAiSpellSaves(m);
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
  });
  it("a card whose aiSavesRolled already lists the target (a reload) rolls nothing", async () => {
    const m = card(stamp(), { aiSavesRolled: ["rc"] });
    m.id = "reload1";
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave).not.toHaveBeenCalled();
    expect(m.setFlag).not.toHaveBeenCalled();
  });
  it("a stale round, a missing combat or a combat that is not the module's rolls nothing", async () => {
    const stale = card(stamp({ round: 1 })); stale.id = "stale1";
    await mod.rollAiSpellSaves(stale);
    const gone = card(stamp({ combatId: "zzz" })); gone.id = "gone1";
    globalThis.game.combats = { contents: [], get: () => undefined };
    await mod.rollAiSpellSaves(gone);
    expect(mocks.rollSave).not.toHaveBeenCalled();
  });
  it("a throwing roll for one target does not stop the next, and logs #4259", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const second = { id: "r2", name: "Cleric", tokenId: "tok-2", actor: { id: "a-2", saves: { reflex: {} } }, isDefeated: false };
    combat.combatants.push(second);
    mocks.rollSave.mockRejectedValueOnce(new Error("boom"));
    const m = card(stamp({ targetIds: ["rc", "r2"] })); m.id = "multi1";
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave).toHaveBeenCalledTimes(2);
    expect(err.mock.calls[0][0]).toContain("#4259");
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toContain("Cleric");
    err.mockRestore();
  });
  it("targets roll one after another, not in parallel", async () => {
    const second = { id: "r2", name: "Cleric", tokenId: "tok-2", actor: { id: "a-2", saves: { reflex: {} } }, isDefeated: false };
    combat.combatants.push(second);
    let running = 0, peak = 0;
    mocks.rollSave.mockImplementation(async () => { running += 1; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 0)); running -= 1; return "success"; });
    const m = card(stamp({ targetIds: ["rc", "r2"] })); m.id = "seq1";
    await mod.rollAiSpellSaves(m);
    expect(peak).toBe(1);
  });
  it("a failed flag write rolls nothing and never throws", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = card(); m.id = "flagfail1";
    m.setFlag.mockRejectedValue(new Error("nope"));
    await expect(mod.rollAiSpellSaves(m)).resolves.toBeUndefined();
    expect(mocks.rollSave).not.toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("registration", () => {
  it("createChatMessage runs rollAiSpellSaves right after commitInterceptedSpell", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(`${process.cwd()}/scripts/reaction-intercept.mjs`, "utf8");
    expect(src).toMatch(/Hooks\.on\("createChatMessage", commitInterceptedSpell\);\n\s*Hooks\.on\("createChatMessage", rollAiSpellSaves\);/);
  });
});
