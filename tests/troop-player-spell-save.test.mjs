// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

// #4393: a player's save spell against an AI troop saves and takes damage once per TARGETED SEGMENT (NPC Core p. 231, Troop Defenses), not once for the troop.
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

import { troopCombatant } from "./helpers/troop-fixture.mjs";
const mod = await import("../scripts/reaction-intercept.mjs");
const FLAG = "pf2e-dungeon-crawl";

let combat, caster, troop, spell;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.collect.mockReturnValue([]);
  mocks.isGm.mockReturnValue(true);
  mocks.moduleCombat.mockReturnValue(true);
  mocks.excluded.mockImplementation((c) => c.id === "cc");
  caster = { id: "cc", name: "Wizard", tokenId: "tok-c", actor: { id: "a-c" }, isDefeated: false };
  troop = troopCombatant("tr", [[1, 0], [2, 0], [3, 0]], { size: 1 });
  combat = { id: "cmb", round: 2, scene: { id: "sc", tokens: troop.tokens }, combatants: [caster, troop.combatant], getFlag: vi.fn(() => ({})) };
  spell = {
    name: "Fireball", rank: 3,
    system: { description: { value: "<p>blast</p>" }, defense: { save: { statistic: "reflex", basic: true } }, damage: { a: { formula: "6d6", type: "fire" } }, area: { type: "burst", value: 20 } },
    spellcasting: { statistic: { dc: { value: 24 } } },
  };
  globalThis.game = {
    combats: { contents: [combat], get: () => combat },
    messages: { contents: [] },
    settings: { get: vi.fn(() => true) },
    user: { isGM: true, targets: new Set([{ document: { id: "t-tr-0" } }, { document: { id: "t-tr-1" } }]) }, // the player targeted two of the three segments
    system: { version: "8.5.0" },
  };
  globalThis.foundry = { utils: { randomID: () => "cid-1", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  mod.resetInterceptionState({ verified: true });
});

let seq = 0;
const castMsg = () => ({
  id: `m${++seq}`, speaker: { scene: "sc", token: "tok-c" }, item: spell,
  flags: { pf2e: { origin: { type: "spell", uuid: "Actor.a-c.Item.sp" }, casting: { id: "entry", tradition: "arcane" }, context: { type: "spell-cast" } } },
  updateSource: vi.fn(),
});
const stamp = (over = {}) => ({ combatId: "cmb", casterId: "cc", round: 2, targetIds: ["tr"], dc: 24, save: "reflex", basic: true, areaShape: null, segments: { tr: ["t-tr-0", "t-tr-1"] }, ...over });
const card = (extra = {}, st = stamp()) => ({ id: `card${++seq}`, item: spell, speaker: { actor: "a-c" }, flags: { pf2e: { origin: { type: "spell", uuid: "Actor.a-c.Item.sp" } }, [FLAG]: { spellSave: st, ...extra } }, setFlag: vi.fn(async () => {}) });

describe("a player's save spell against an AI troop (#4393)", () => {
  it("the stamp records the targeted segment tokens of a troop", () => {
    caster.token = { id: "tok-c", x: 0, y: 0 };
    combat.combatants = [caster, troop.combatant];
    const m = castMsg();
    mod.interceptSpellMessage(m);
    const st = m.updateSource.mock.calls[0][0].flags[FLAG].spellSave;
    expect(st.targetIds).toEqual(["tr"]);
    expect(st.segments).toEqual({ tr: ["t-tr-0", "t-tr-1"] });
  });
  it("one save per targeted segment, each rolled for that segment's view", async () => {
    await mod.rollAiSpellSaves(card());
    expect(mocks.rollSave).toHaveBeenCalledTimes(2);
    expect(mocks.rollSave.mock.calls.map((c) => c[2].segmentTokenId)).toEqual(["t-tr-0", "t-tr-1"]);
    expect(mocks.rollSave.mock.calls.every((c) => c[2].id === "tr")).toBe(true);
  });
  it("the outcomes are recorded per segment", async () => {
    const m = card();
    await mod.rollAiSpellSaves(m);
    const call = m.setFlag.mock.calls.find((c) => c[1] === "aiSaveOutcomes");
    expect(call[2]).toEqual({ "tr:t-tr-0": "failure", "tr:t-tr-1": "failure" });
  });
  it("the player's damage is applied once per segment with its own outcome", async () => {
    const c = card({ aiSaveOutcomes: { "tr:t-tr-0": "failure", "tr:t-tr-1": "success" } });
    globalThis.game.messages = { contents: [c] };
    const d = { id: `dmg${++seq}`, speaker: { actor: "a-c" }, rolls: [{ total: 21, alter: vi.fn() }], flags: { pf2e: { context: { type: "damage-roll" }, origin: { type: "spell", uuid: "Actor.a-c.Item.sp", messageId: null } } }, setFlag: vi.fn(async () => {}) };
    await mod.applyAiSpellDamage(d);
    expect(mocks.applyDamage).toHaveBeenCalledTimes(2);
    expect(mocks.applyDamage.mock.calls.map((x) => [x[1], x[2].segmentTokenId, x[2].id])).toEqual([["failure", "t-tr-0", "tr"], ["success", "t-tr-1", "tr"]]);
    expect(c.setFlag).toHaveBeenCalledWith(FLAG, "aiDamageApplied", ["tr:t-tr-0", "tr:t-tr-1"]); // per segment, so a second damage card never re-applies one
  });

  it("a burst: every segment inside the placed template saves, whether or not the player targeted it (the Region's circle is the area)", async () => {
    const m = card({}, stamp({ areaShape: "burst", segments: { tr: ["t-tr-0"] } })); // the player targeted only segment 0
    globalThis.game.scenes = { get: () => ({ regions: { contents: [{ flags: { pf2e: { messageId: m.id } }, shapes: [{ type: "circle", x: 150, y: 50, radius: 100 }] }] } }) };
    combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens };
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave.mock.calls.map((c) => c[2].segmentTokenId)).toEqual(["t-tr-0", "t-tr-1"]); // segment 2 is 150 px from the centre: outside
  });
  it("a burst whose Region cannot be read keeps the targeted segments", async () => {
    const m = card({}, stamp({ areaShape: "burst", segments: { tr: ["t-tr-0"] } }));
    globalThis.game.scenes = { get: () => ({ regions: { contents: [] } }) };
    combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens };
    vi.spyOn(mod, "rollAiSpellSaves");
    // no Region: the wait is bounded by AI_SAVE_REGION_WAIT_MS; the fake timer resolves it
    vi.useFakeTimers();
    globalThis.Hooks = { on: vi.fn(), off: vi.fn() };
    const run = mod.rollAiSpellSaves(m);
    await vi.advanceTimersByTimeAsync(31000);
    await run;
    vi.useRealTimers();
    expect(mocks.rollSave.mock.calls.map((c) => c[2].segmentTokenId)).toEqual(["t-tr-0"]);
  });
});
