// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

// #4268: the player's own damage roll is applied to each AI target of the spell, scaled by the save outcome #4259 recorded.
const mocks = vi.hoisted(() => ({
  collect: vi.fn(() => []),
  commit: vi.fn(async () => ({})),
  isGm: vi.fn(() => true),
  excluded: vi.fn(() => true),
  rollSave: vi.fn(async () => "failure"),
  applyDamage: vi.fn(async () => {}),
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
  applyConditionWithReactions: async () => true, // #4298
  SPELL_DEGREE_CORE: {}, // #4298
  applyBasicSaveDamage: mocks.applyDamage,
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
    system: { description: { value: "<p><strong>Success</strong> @UUID[Compendium.pf2e.conditionitems.Item.abc]{Frightened 1}</p>" }, defense: { save: { statistic: "reflex" } }, damage: { a: { formula: "6d6", type: "fire" } } },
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

let seq = 0;
const stamp = (over = {}) => ({ combatId: "cmb", casterId: "cc", round: 2, targetIds: ["rc"], dc: 24, save: "reflex", basic: true, areaShape: null, ...over });
const cast = (outcomes = { rc: "failure" }, extra = {}, st = stamp()) => ({
  id: `cast${++seq}`,
  item: spell,
  speaker: { actor: "a-c" },
  flags: { pf2e: { origin: { type: "spell", uuid: "Actor.a-c.Item.sp" } }, [FLAG]: { spellSave: st, aiSaveOutcomes: outcomes, ...extra } },
  setFlag: vi.fn(async () => {}),
});
const roll = () => ({ total: 21, alter: vi.fn() });
const damage = (_castCard, over = {}) => ({
  id: `dmg${++seq}`,
  speaker: { actor: "a-c" },
  rolls: [roll()],
  flags: { pf2e: { context: { type: "damage-roll" }, origin: { type: "spell", uuid: "Actor.a-c.Item.sp", messageId: null } } }, // live: the damage card names no cast card
  setFlag: vi.fn(async () => {}),
  ...over,
});
const withCast = (c) => { globalThis.game.messages = { contents: [c] }; return c; };

beforeEach(() => {
  mocks.moduleCombat.mockReturnValue(true);
  reactor.actor = { id: "a-r", saves: { reflex: {} } };
  mocks.excluded.mockImplementation((c) => c.id === "cc");
});

describe("applyAiSpellDamage (#4268)", () => {
  for (const outcome of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
    it(`applies the player's own roll once with the ${outcome} outcome through applyBasicSaveDamage (scaling is that function's)`, async () => {
      const c = withCast(cast({ rc: outcome }));
      const d = damage(c);
      await mod.applyAiSpellDamage(d);
      expect(mocks.applyDamage).toHaveBeenCalledTimes(1);
      const [r, o, target, attacker, opts] = mocks.applyDamage.mock.calls[0];
      expect([r, o, target, attacker]).toEqual([d.rolls[0], outcome, reactor, caster]);
      expect(opts.rollOptions).toEqual([]); // a single-target spell: no area-damage option
    });
  }
  it("an area spell's rollOptions carry the area-damage option", async () => {
    spell.system.area = { type: "cone", value: 15 };
    spell.system.damage.a.type = "fire";
    const c = withCast(cast());
    await mod.applyAiSpellDamage(damage(c));
    expect(mocks.applyDamage.mock.calls[0][4].rollOptions).toContain("area-damage");
  });
  it("never rolls a second damage: spell.rollDamage is not called", async () => {
    spell.rollDamage = vi.fn();
    const c = withCast(cast());
    await mod.applyAiSpellDamage(damage(c));
    expect(spell.rollDamage).not.toHaveBeenCalled();
  });
  it("persists aiDamageApplied on the CAST card before applying", async () => {
    const c = withCast(cast());
    await mod.applyAiSpellDamage(damage(c));
    expect(c.setFlag).toHaveBeenCalledWith(FLAG, "aiDamageApplied", ["rc"]);
    expect(c.setFlag.mock.invocationCallOrder[0]).toBeLessThan(mocks.applyDamage.mock.invocationCallOrder[0]);
  });
  it("the same damage card handled twice applies once; a cast card whose aiDamageApplied lists the target applies nothing", async () => {
    const c = withCast(cast());
    const d = damage(c);
    await mod.applyAiSpellDamage(d);
    await mod.applyAiSpellDamage(d);
    expect(mocks.applyDamage).toHaveBeenCalledTimes(1);
    const c2 = withCast(cast({ rc: "failure" }, { aiDamageApplied: ["rc"] }));
    await mod.applyAiSpellDamage(damage(c2));
    expect(mocks.applyDamage).toHaveBeenCalledTimes(1);
    expect(c2.setFlag).not.toHaveBeenCalled();
  });
  it("a cast card with one target already applied gets only the others, and the flag keeps both", async () => {
    combat.combatants.push({ id: "r2", name: "Cleric", actor: { id: "a-2" }, isDefeated: false });
    const c = withCast(cast({ rc: "failure", r2: "success" }, { aiDamageApplied: ["rc"] }));
    await mod.applyAiSpellDamage(damage(c));
    expect(mocks.applyDamage.mock.calls.map((x) => x[2].id)).toEqual(["r2"]);
    expect(c.setFlag).toHaveBeenCalledWith(FLAG, "aiDamageApplied", ["rc", "r2"]);
  });
  it("a second damage card for the same cast (after the first was applied) applies nothing more", async () => {
    const c = withCast(cast());
    await mod.applyAiSpellDamage(damage(c));
    c.flags[FLAG].aiDamageApplied = ["rc"]; // what the persisted write recorded
    await mod.applyAiSpellDamage(damage(c));
    expect(mocks.applyDamage).toHaveBeenCalledTimes(1);
  });
  it("a damage card of another spell or another caster links nothing", async () => {
    withCast(cast());
    const other = damage({}); other.flags.pf2e.origin.uuid = "Actor.a-c.Item.other";
    await mod.applyAiSpellDamage(other);
    const stranger = damage({}); stranger.speaker = { actor: "someone-else" };
    await mod.applyAiSpellDamage(stranger);
    expect(mocks.applyDamage).not.toHaveBeenCalled();
  });
  it("two casts of the same spell awaiting damage: applies to neither and whispers the GM once", async () => {
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
    const a = cast(), b = cast();
    globalThis.game.messages = { contents: [a, b] };
    const d = damage(a); d.item = { name: "Frostbite" };
    await mod.applyAiSpellDamage(d);
    await mod.applyAiSpellDamage(d);
    expect(mocks.applyDamage).not.toHaveBeenCalled();
    expect(a.setFlag).not.toHaveBeenCalled();
    expect(b.setFlag).not.toHaveBeenCalled();
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toContain("Frostbite");
  });
  it("a target with no recorded outcome, a player-controlled, a defeated and the caster are untouched", async () => {
    const c = withCast(cast({ rc: "failure", pc: "failure", dead: "failure", cc: "failure" }));
    combat.combatants.push({ id: "pc", name: "Hero", actor: { id: "a-p" }, isDefeated: false }, { id: "dead", name: "Gone", actor: { id: "a-d" }, isDefeated: true }, { id: "unrec", name: "Bystander", actor: { id: "a-u" }, isDefeated: false });
    mocks.excluded.mockImplementation((x) => x.id === "cc" || x.id === "pc");
    await mod.applyAiSpellDamage(damage(c));
    expect(mocks.applyDamage.mock.calls.map((x) => x[2].id)).toEqual(["rc"]);
  });
  it("a combat that is not the module's and an AI-controlled caster entry are untouched", async () => {
    const c = withCast(cast({ rc: "failure", cc: "failure" }));
    mocks.excluded.mockReturnValue(false); // everyone looks AI-controlled, the caster included
    await mod.applyAiSpellDamage(damage(c));
    expect(mocks.applyDamage.mock.calls.map((x) => x[2].id)).toEqual(["rc"]);
    mocks.applyDamage.mockClear();
    mocks.moduleCombat.mockReturnValue(false);
    const c2 = withCast(cast());
    await mod.applyAiSpellDamage(damage(c2));
    expect(mocks.applyDamage).not.toHaveBeenCalled();
  });
  it("not the acting client, no stamp, no roll, a stale round or a missing combat: nothing", async () => {
    const c = withCast(cast());
    mocks.isGm.mockReturnValue(false);
    await mod.applyAiSpellDamage(damage(c));
    mocks.isGm.mockReturnValue(true);
    const noRoll = damage(c); noRoll.rolls = [];
    await mod.applyAiSpellDamage(noRoll);
    const notDamage = damage(c); notDamage.flags.pf2e.context.type = "spell-cast";
    await mod.applyAiSpellDamage(notDamage);
    const stale = withCast(cast({ rc: "failure" }, {}, stamp({ round: 1 })));
    await mod.applyAiSpellDamage(damage(stale));
    expect(mocks.applyDamage).not.toHaveBeenCalled();
  });
  it("two targets apply one after another; a throw for one logs #4268 and the next still gets its damage", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    combat.combatants.push({ id: "r2", name: "Cleric", actor: { id: "a-2" }, isDefeated: false });
    const c = withCast(cast({ rc: "failure", r2: "success" }));
    mocks.applyDamage.mockRejectedValueOnce(new Error("boom"));
    await mod.applyAiSpellDamage(damage(c));
    expect(mocks.applyDamage).toHaveBeenCalledTimes(2);
    expect(err.mock.calls[0][0]).toContain("#4268");
    err.mockRestore();
  });
  it("registers right after rollAiSpellSaves", async () => {
    const { readFileSync } = await import("node:fs");
    const srcText = readFileSync(`${process.cwd()}/scripts/reaction-intercept.mjs`, "utf8");
    expect(srcText).toMatch(/Hooks\.on\("createChatMessage", rollAiSpellSaves\);[^\n]*\n\s*Hooks\.on\("createChatMessage", applyAiSpellDamage\);/);
  });
});

describe("rollAiSpellSaves records outcomes and tells the GM about damage (#4268)", () => {
  beforeEach(() => {
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  });
  const saveCard = () => ({ id: `sv${++seq}`, item: spell, flags: { [FLAG]: { spellSave: stamp() } }, setFlag: vi.fn(async () => {}) });
  it("each rolled outcome is written to aiSaveOutcomes", async () => {
    mocks.rollSave.mockResolvedValue("criticalFailure");
    const m = saveCard();
    await mod.rollAiSpellSaves(m);
    expect(m.setFlag).toHaveBeenCalledWith(FLAG, "aiSaveOutcomes", { rc: "criticalFailure" });
  });
  it("a spell with damage adds the automatic-damage line to the one GM whisper; a spell without damage does not", async () => {
    await mod.rollAiSpellSaves(saveCard());
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).toContain("do not click Apply");
    globalThis.ChatMessage.create.mockClear();
    delete spell.system.damage;
    await mod.rollAiSpellSaves(saveCard());
    expect(globalThis.ChatMessage.create.mock.calls[0][0].content).not.toContain("do not click Apply");
  });
  it("a failing outcome write is logged #4268 and the rest completes", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const m = saveCard();
    m.setFlag = vi.fn(async (scope, key) => { if (key === "aiSaveOutcomes") throw new Error("nope"); });
    await mod.rollAiSpellSaves(m);
    expect(err.mock.calls.some((c) => String(c[0]).includes("#4268"))).toBe(true);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
