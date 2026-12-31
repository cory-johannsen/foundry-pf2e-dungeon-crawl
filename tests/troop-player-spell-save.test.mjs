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

  // #4438: cone, line and emanation spells, and a troop the player did not target at all
  const regionOn = (m, shape) => { globalThis.game.scenes = { get: () => ({ regions: { contents: [{ flags: { pf2e: { messageId: m.id } }, shapes: [shape] }] } }) }; combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens }; };
  const savedSegs = () => mocks.rollSave.mock.calls.map((c) => c[2].segmentTokenId);
  it("an emanation: the segments within the spell's area of the CASTER save (no Region needed), targeted or not", async () => {
    caster.token = { id: "tok-c", x: 0, y: 0, width: 1, height: 1 };
    spell.system.area = { type: "emanation", value: 10 }; // 2 squares: segments at 1 and 2 squares out are in, the one 3 out is not
    combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens };
    await mod.rollAiSpellSaves(card({}, stamp({ areaShape: "emanation", segments: { tr: ["t-tr-0"] } })));
    expect(savedSegs()).toEqual(["t-tr-0", "t-tr-1"]);
  });
  it("an emanation catches a segment only when FULLY within (far-edge rule, NPC Core p. 231; #4431, added late): a 2x2 segment half inside does not save", async () => {
    caster.token = { id: "tok-c", x: 0, y: 0, width: 1, height: 1 };
    spell.system.area = { type: "emanation", value: 10 };
    troop.tokens[1].width = 2; troop.tokens[1].height = 2; // squares 2-3: near edge in the 10 ft, far edge out
    combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens };
    await mod.rollAiSpellSaves(card({}, stamp({ areaShape: "emanation", segments: { tr: ["t-tr-0"] } })));
    expect(savedSegs()).toEqual(["t-tr-0"]);
  });
  it("a cone: the segments inside the placed Region's cone save", async () => {
    const m = card({}, stamp({ areaShape: "cone", segments: { tr: ["t-tr-0"] } }));
    regionOn(m, { type: "cone", x: 50, y: 50, radius: 200, angle: 90, rotation: 0 });
    await mod.rollAiSpellSaves(m);
    expect(savedSegs()).toEqual(["t-tr-0", "t-tr-1"]);
  });
  it("a line: the segments on the placed Region's line save", async () => {
    const m = card({}, stamp({ areaShape: "line", segments: { tr: ["t-tr-0"] } }));
    regionOn(m, { type: "line", x: 0, y: 50, length: 250, width: 100, rotation: 0 });
    await mod.rollAiSpellSaves(m);
    expect(savedSegs()).toEqual(["t-tr-0", "t-tr-1"]);
  });
  it("a troop the player did not target at all, inside a placed burst, saves too (a hostile AI troop)", async () => {
    const plain = { id: "rc", name: "Mage", tokenId: "tok-r", actor: { id: "a-r", saves: { reflex: {} } }, token: { id: "tok-r", x: 900, y: 900, width: 1, height: 1, disposition: -1 }, isDefeated: false };
    combat.combatants = [caster, plain, troop.combatant];
    caster.token = { id: "tok-c", x: 0, y: 0, width: 1, height: 1, disposition: 1 };
    const m = card({}, stamp({ areaShape: "burst", targetIds: ["rc"], segments: undefined }));
    regionOn(m, { type: "circle", x: 150, y: 50, radius: 100 });
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave.mock.calls.map((c) => [c[2].id, c[2].segmentTokenId ?? null])).toEqual([["rc", null], ["tr", "t-tr-0"], ["tr", "t-tr-1"]]);
  });
  it("a cone whose Region never appears keeps the targeted segments (the bounded wait)", async () => {
    const m = card({}, stamp({ areaShape: "cone", segments: { tr: ["t-tr-0"] } }));
    globalThis.game.scenes = { get: () => ({ regions: { contents: [] } }) };
    combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens };
    vi.useFakeTimers();
    globalThis.Hooks = { on: vi.fn(), off: vi.fn() };
    const run = mod.rollAiSpellSaves(m);
    await vi.advanceTimersByTimeAsync(31000);
    await run;
    vi.useRealTimers();
    expect(savedSegs()).toEqual(["t-tr-0"]);
  });
  it("a troop on the caster's own side that the player did not target is not saved for", async () => {
    const plain = { id: "rc", name: "Mage", tokenId: "tok-r", actor: { id: "a-r", saves: { reflex: {} } }, token: { id: "tok-r", x: 900, y: 900, width: 1, height: 1, disposition: -1 }, isDefeated: false };
    for (const t of troop.tokens) t.disposition = 1;
    troop.combatant.token.disposition = 1;
    combat.combatants = [caster, plain, troop.combatant];
    caster.token = { id: "tok-c", x: 0, y: 0, width: 1, height: 1, disposition: 1 };
    const m = card({}, stamp({ areaShape: "burst", targetIds: ["rc"], segments: undefined }));
    regionOn(m, { type: "circle", x: 150, y: 50, radius: 100 });
    await mod.rollAiSpellSaves(m);
    expect(mocks.rollSave.mock.calls.map((c) => c[2].id)).toEqual(["rc"]);
  });
  it("a cone's Region placed AFTER the cast (a createRegion hook) is still read", async () => {
    const m = card({}, stamp({ areaShape: "cone", segments: { tr: ["t-tr-0"] } }));
    const regions = { contents: [] };
    globalThis.game.scenes = { get: () => ({ regions }) };
    combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens };
    let fire = null;
    globalThis.Hooks = { on: vi.fn((_n, fn) => { fire = fn; }), off: vi.fn() };
    const run = mod.rollAiSpellSaves(m);
    await vi.waitFor(() => expect(fire).toBeTypeOf("function"));
    regions.contents.push({ flags: { pf2e: { messageId: m.id } }, shapes: [{ type: "cone", x: 50, y: 50, radius: 200, angle: 90, rotation: 0 }] });
    fire();
    await run;
    expect(savedSegs()).toEqual(["t-tr-0", "t-tr-1"]);
  });

  // #4438 (live fail on 0.134.789): a cast with NO targets. The earlier tests above hand-built the stamp with a targeted creature in `targetIds`, so the card never reached the
  // untargeted path; these run the REAL chain: interceptSpellMessage with an empty `game.user.targets`, then rollAiSpellSaves on the card it stamped, then the damage card.
  describe("a cast with NO targets, a hostile troop with segments inside the area (#4438, the live shape)", () => {
    const AREAS = { emanation: { type: "emanation", value: 10 }, cone: { type: "cone", value: 15 }, line: { type: "line", value: 60 }, burst: { type: "burst", value: 20 } };
    const SHAPES = { cone: { type: "cone", x: 50, y: 50, radius: 300, angle: 90, rotation: 0 }, line: { type: "line", x: 0, y: 50, length: 600, width: 100, rotation: 0 }, burst: { type: "circle", x: 150, y: 50, radius: 120 } };
    const untargeted = (shape) => {
      globalThis.game.user.targets = new Set();
      caster.token = { id: "tok-c", x: 0, y: 0, width: 1, height: 1, disposition: 1 };
      for (const t of troop.tokens) t.disposition = -1;
      troop.combatant.token.disposition = -1;
      spell.system.area = AREAS[shape];
      combat.scene = { id: "sc", grid: { size: 100, distance: 5 }, tokens: troop.tokens };
      const m = castMsg();
      mod.interceptSpellMessage(m);
      const flags = m.updateSource.mock.calls[0]?.[0]?.flags?.[FLAG];
      const c = card({}, flags?.spellSave ?? null);
      if (SHAPES[shape]) globalThis.game.scenes = { get: () => ({ regions: { contents: [{ flags: { pf2e: { messageId: c.id } }, shapes: [SHAPES[shape]] }] } }) };
      return { m, flags, c };
    };
    it.each(["emanation", "cone", "line", "burst"])("%s: the cast card IS stamped though nothing is targeted", (shape) => {
      const r = untargeted(shape);
      expect(r.flags?.spellSave).toMatchObject({ targetIds: [], areaShape: shape, save: "reflex", casterId: "cc" });
    });
    it.each(["emanation", "cone", "line", "burst"])("%s: every segment inside saves, one save per segment", async (shape) => {
      const r = untargeted(shape);
      await mod.rollAiSpellSaves(r.c);
      expect(savedSegs()).toEqual(["t-tr-0", "t-tr-1"].concat(shape === "line" || shape === "cone" ? ["t-tr-2"] : []).slice(0, shape === "emanation" || shape === "burst" ? 2 : 3));
    });
    it("the player's damage then lands once per segment with its own outcome", async () => {
      const r = untargeted("emanation");
      mocks.rollSave.mockResolvedValueOnce("failure").mockResolvedValueOnce("success");
      await mod.rollAiSpellSaves(r.c);
      const out = r.c.setFlag.mock.calls.filter((c) => c[1] === "aiSaveOutcomes").at(-1)[2];
      expect(out).toEqual({ "tr:t-tr-0": "failure", "tr:t-tr-1": "success" });
      r.c.flags[FLAG].aiSaveOutcomes = out;
      globalThis.game.messages = { contents: [r.c] };
      const d = { id: `dmg${++seq}`, speaker: { actor: "a-c" }, rolls: [{ total: 21, alter: vi.fn() }], flags: { pf2e: { context: { type: "damage-roll" }, origin: { type: "spell", uuid: "Actor.a-c.Item.sp", messageId: null } } }, setFlag: vi.fn(async () => {}) };
      await mod.applyAiSpellDamage(d);
      expect(mocks.applyDamage.mock.calls.map((x) => [x[1], x[2].segmentTokenId])).toEqual([["failure", "t-tr-0"], ["success", "t-tr-1"]]);
    });
    it("a card rolled for once is not rolled for again (a reload): the untargeted troop's id is recorded on the card", async () => {
      const r = untargeted("emanation");
      await mod.rollAiSpellSaves(r.c);
      expect(r.c.setFlag.mock.calls.filter((c) => c[1] === "aiSavesRolled").at(-1)[2]).toContain("tr");
      r.c.flags[FLAG].aiSavesRolled = ["tr"];
      mocks.rollSave.mockClear();
      await mod.rollAiSpellSaves({ ...r.c, id: `${r.c.id}-again` }); // the in-memory guard forgotten, the persisted flag kept
      expect(mocks.rollSave).not.toHaveBeenCalled();
    });
    it("an AREA cast with no targets and NO troop in the combat is not stamped (a plain cast saves nothing)", () => {
      globalThis.game.user.targets = new Set();
      caster.token = { id: "tok-c", x: 0, y: 0, width: 1, height: 1, disposition: 1 };
      combat.combatants = [caster, { id: "orc", name: "Orc", tokenId: "tok-o", token: { id: "tok-o", x: 100, y: 0, width: 1, height: 1 }, actor: { id: "a-o" }, isDefeated: false }];
      spell.system.area = AREAS.cone;
      const m = castMsg();
      mod.interceptSpellMessage(m);
      expect(m.updateSource).not.toHaveBeenCalled();
    });
    it("a non-area spell with no targets still gets no stamp, and a troop on the caster's side is not saved for", async () => {
      globalThis.game.user.targets = new Set();
      spell.system.area = undefined;
      const m = castMsg();
      mod.interceptSpellMessage(m);
      expect(m.updateSource).not.toHaveBeenCalled();
      const r = untargeted("emanation");
      for (const t of troop.tokens) t.disposition = 1;
      troop.combatant.token.disposition = 1;
      await mod.rollAiSpellSaves(r.c);
      expect(mocks.rollSave).not.toHaveBeenCalled();
    });
  });
});
