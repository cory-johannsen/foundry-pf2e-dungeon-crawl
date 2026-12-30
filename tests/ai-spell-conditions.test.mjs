// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

// #4298: a player's plain spell applies its own conditions to an AI target from the save outcome (reviewed row first, then the text's tags).
const mocks = vi.hoisted(() => ({
  collect: vi.fn(() => []),
  commit: vi.fn(async () => ({})),
  isGm: vi.fn(() => true),
  excluded: vi.fn(() => true),
  rollSave: vi.fn(async () => "failure"),
  applyDamage: vi.fn(async () => {}),
  cond: vi.fn(async () => true),
  moduleCombat: vi.fn(() => true),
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
  isModuleCombat: mocks.moduleCombat,
  partyActorIds: () => new Set(),
  resolveAllyProtection: async () => ({ resistance: 0, negate: false, after: null }),
  applyDamageWithProtection: async () => {},
  rollSaveWithReactions: mocks.rollSave,
  applyConditionWithReactions: mocks.cond, // #4298
  SPELL_DEGREE_CORE: {}, // #4298
  applyBasicSaveDamage: mocks.applyDamage,
}));
vi.mock("../scripts/spell-degree-cast.mjs", () => ({ lookupSpellDegreeRow: () => ({ row: null }), getSpellDegreeTable: () => [], loadSpellDegreeTable: async () => [], applyRowDegreeTo: async () => {}, degreeItemFor: () => ({ id: "i" }) }));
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
    system: { description: { value: '<p><strong>Critical Success</strong> Unaffected.</p><p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.a]{Frightened 1}.</p><p><strong>Critical Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.b]{Frightened 2} and @UUID[Compendium.pf2e.conditionitems.Item.c]{Fleeing}.</p>' }, defense: { save: { statistic: "reflex" } } },
    spellcasting: { statistic: { dc: { value: 24 } } },
  };
  globalThis.game = {
    combats: { contents: [combat], get: () => combat },
    messages: { contents: [] },
    settings: { get: vi.fn(() => setting) },
    user: { isGM: true, targets: new Set([{ document: { id: "tok-r" } }]) },
    system: { version: "8.5.0" },
  };
  globalThis.foundry = { utils: { randomID: () => "cid-1", escapeHTML: (s) => s } };
  mod.resetInterceptionState({ verified: true });
});


const dc = 24;
const stampOf = (over = {}) => ({ combatId: "cmb", casterId: "cc", round: 2, targetIds: ["rc"], dc, save: "reflex", basic: false, areaShape: null, ...over });
const ROW = { name: "Fireball", save: "reflex", degrees: { failure: { conditions: [{ slug: "frightened", value: 1 }] } } };
const baseDeps = (over = {}) => {
  const whispers = [];
  return {
    whispers,
    deps: {
      lookupRow: async () => null,
      parse: (html) => (html.includes("Frightened") ? { failure: [{ slug: "frightened", value: 1 }], criticalFailure: [{ slug: "frightened", value: 2 }, { slug: "fleeing", value: null }] } : {}),
      applyRow: vi.fn(async (_core, ctx) => { ctx.lines.push("a line"); ctx.notes.push("a note"); }),
      core: {},
      applyCondition: vi.fn(async () => true),
      troopImmune: vi.fn(() => false),
      troopImmuneNote: (n) => `<p>troop ${n}</p>`,
      whisperGm: vi.fn(async (h) => { whispers.push(h); }),
      getImmunityUntil: () => 0,
      now: () => 1000,
      ...over,
    },
  };
};
const tgt = () => ({ id: "rc", name: "Mage", actor: { id: "a-r" } });

describe("applyAiSpellConditions (#4298)", () => {
  it("a reviewed row's degree goes through the shared row applier with the caster as source and the stamp's DC; the tags are NOT applied as well", async () => {
    const { deps, whispers } = baseDeps({ lookupRow: async () => ROW });
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "failure", deps);
    expect(deps.applyRow).toHaveBeenCalledTimes(1);
    const ctx = deps.applyRow.mock.calls[0][1];
    expect(ctx).toMatchObject({ hazard: caster, combat, outcome: "failure", degree: ROW.degrees.failure, dc, row: ROW });
    expect(deps.applyCondition).not.toHaveBeenCalled();
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toContain("a line");
  });
  it("a row for another save is ignored and the tags apply", async () => {
    const { deps } = baseDeps({ lookupRow: async () => ({ ...ROW, save: "will" }) });
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "failure", deps);
    expect(deps.applyRow).not.toHaveBeenCalled();
    expect(deps.applyCondition.mock.calls.map((c) => c[2])).toEqual([{ slug: "frightened", value: 1 }]);
  });
  it("tags: each condition once with the caster as source; a negated one posts nothing", async () => {
    const { deps, whispers } = baseDeps();
    deps.applyCondition.mockResolvedValueOnce("negated");
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "criticalFailure", deps);
    expect(deps.applyCondition.mock.calls.map((c) => [c[1].id, c[2].slug, c[3]])).toEqual([["rc", "frightened", { source: caster }], ["rc", "fleeing", { source: caster }]]);
    expect(whispers).toEqual([]);
  });
  it("a degree with nothing applies nothing and posts nothing", async () => {
    const { deps, whispers } = baseDeps();
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "success", deps);
    expect(deps.applyCondition).not.toHaveBeenCalled();
    expect(whispers).toEqual([]);
  });
  it("a spell neither source reads: one GM whisper naming target, spell and degree", async () => {
    const { deps, whispers } = baseDeps({ parse: () => ({}) });
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "failure", deps);
    expect(deps.applyCondition).not.toHaveBeenCalled();
    expect(whispers).toHaveLength(1);
    expect(whispers[0]).toContain("Mage");
    expect(whispers[0]).toContain("Fireball");
    expect(whispers[0]).toContain("failure");
  });
  it("a single-target non-damaging spell against a troop is dropped with the troop note; an area stamp or a damaging spell is not", async () => {
    const { deps, whispers } = baseDeps({ troopImmune: vi.fn(() => true) });
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "failure", deps);
    expect(deps.applyCondition).not.toHaveBeenCalled();
    expect(whispers).toEqual(["<p>troop Mage</p>"]);
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf({ areaShape: "burst" }), "failure", deps);
    expect(deps.applyCondition).toHaveBeenCalledTimes(1);
    deps.applyCondition.mockClear();
    const hurt = { ...spell, system: { ...spell.system, damage: { a: { formula: "1d6" } } } };
    await mod.applyAiSpellConditions(combat, caster, tgt(), hurt, stampOf(), "failure", deps);
    expect(deps.applyCondition).toHaveBeenCalledTimes(1);
  });
  it("a row inside its temporary-immunity window applies nothing", async () => {
    const { deps } = baseDeps({ lookupRow: async () => ROW, getImmunityUntil: () => 5000 });
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "failure", deps);
    expect(deps.applyRow).not.toHaveBeenCalled();
  });
  it("no outcome, no spell or no target actor: nothing; a throw is logged #4298 and never escapes", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { deps } = baseDeps();
    const bare = baseDeps({ parse: () => ({}) });
    await mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), null, bare.deps); // an unreadable spell would whisper, but a null outcome has no degree
    expect(bare.whispers).toEqual([]);
    await mod.applyAiSpellConditions(combat, caster, { id: "x" }, spell, stampOf(), "failure", deps);
    expect(deps.applyCondition).not.toHaveBeenCalled();
    deps.applyCondition.mockRejectedValue(new Error("boom"));
    await expect(mod.applyAiSpellConditions(combat, caster, tgt(), spell, stampOf(), "failure", deps)).resolves.toBeUndefined();
    expect(err.mock.calls[0][0]).toContain("#4298");
    err.mockRestore();
  });
});

describe("rollAiSpellSaves applies the conditions after each target's roll (#4298)", () => {
  let n = 0;
  const card = () => ({ id: `cc${++n}`, item: spell, flags: { [FLAG]: { spellSave: stampOf() } }, setFlag: vi.fn(async () => {}) });
  beforeEach(() => {
    reactor.actor = { id: "a-r", saves: { reflex: {} } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
    globalThis.game.time = { worldTime: 0 };
    mocks.excluded.mockImplementation((c) => c.id === "cc");
  });
  it("a failed save applies the failure tag condition once, to the target, with the caster as source", async () => {
    mocks.rollSave.mockResolvedValue("failure");
    await mod.rollAiSpellSaves(card());
    expect(mocks.cond).toHaveBeenCalledTimes(1);
    expect(mocks.cond.mock.calls[0][1]).toBe(reactor);
    expect(mocks.cond.mock.calls[0][2]).toEqual({ slug: "frightened", value: 1 });
    expect(mocks.cond.mock.calls[0][3]).toEqual({ source: caster });
  });
  it("applies after the roll, and not for a null outcome", async () => {
    mocks.rollSave.mockResolvedValue(null);
    await mod.rollAiSpellSaves(card());
    expect(mocks.cond).not.toHaveBeenCalled();
    mocks.rollSave.mockResolvedValue("failure");
    await mod.rollAiSpellSaves(card());
    expect(mocks.cond.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.rollSave.mock.invocationCallOrder.at(-1));
  });
  it("the same card handled twice applies once", async () => {
    mocks.rollSave.mockResolvedValue("failure");
    const c = card();
    await mod.rollAiSpellSaves(c);
    await mod.rollAiSpellSaves(c);
    expect(mocks.cond).toHaveBeenCalledTimes(1);
  });
  it("a throwing condition for one target does not stop the next target", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const second = { id: "r2", name: "Cleric", tokenId: "tok-2", actor: { id: "a-2", saves: { reflex: {} } }, isDefeated: false };
    combat.combatants.push(second);
    mocks.rollSave.mockResolvedValue("failure");
    mocks.cond.mockRejectedValueOnce(new Error("boom"));
    const c = card(); c.flags[FLAG].spellSave = stampOf({ targetIds: ["rc", "r2"] });
    await mod.rollAiSpellSaves(c);
    expect(mocks.cond).toHaveBeenCalledTimes(2);
    err.mockRestore();
  });
});
