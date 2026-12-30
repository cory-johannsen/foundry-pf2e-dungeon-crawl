// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// #4297: a player's burst spell waits for its placed Region so an AI target's save rolls with cover from the burst's centre.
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
    system: { description: { value: '' }, defense: { save: { statistic: "reflex" } } },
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
const stampOf = (over = {}) => ({ combatId: "cmb", casterId: "cc", round: 2, targetIds: ["rc"], dc, save: "reflex", basic: false, areaShape: "burst", ...over });
// The LIVE Region shape: flags.pf2e.messageId = the cast card id, one circle shape in scene pixels. A compendium-shaped one has no flags.pf2e.
const regionFor = (messageId, x = 500, y = 300) => ({ id: `rg-${messageId}`, flags: { pf2e: { messageId, areaShape: "burst" } }, shapes: [{ type: "circle", x, y, radius: 300 }] });
let n = 0;
const card = (over = {}) => {
  const c = { id: `cc${++n}`, item: spell, speaker: { actor: "a-c" }, flags: { pf2e: { origin: { type: "spell", uuid: "Actor.a-c.Item.sp" } }, [FLAG]: { spellSave: stampOf() } }, ...over };
  c.setFlag = vi.fn(async (mod_, key, value) => { c.flags[mod_][key] = value; }); // the live document keeps what is written
  return c;
};
const damageCard = () => ({ id: `dmg${++n}`, speaker: { actor: "a-c" }, rolls: [{ total: 21, alter: vi.fn() }], flags: { pf2e: { context: { type: "damage-roll" }, origin: { type: "spell", uuid: "Actor.a-c.Item.sp", messageId: null } } }, setFlag: vi.fn(async () => {}) });
let regions;
let hookOn;
let hookOff;
const fire = () => { for (const fn of [...hookOn]) fn(); };

beforeEach(() => {
  vi.useFakeTimers();
  regions = [];
  hookOn = new Set();
  combat.scene = { id: "sc", grid: { size: 100 }, regions };
  globalThis.game.scenes = { get: () => combat.scene };
  globalThis.Hooks = { on: vi.fn((_n, fn) => hookOn.add(fn)), off: vi.fn((_n, fn) => hookOn.delete(fn)) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  reactor.actor = { id: "a-r", saves: { reflex: {} } };
  mocks.excluded.mockImplementation((c) => c.id === "cc");
  mocks.rollSave.mockResolvedValue("failure");
});
afterEach(() => vi.useRealTimers());

const areaOfRoll = (i = 0) => mocks.rollSave.mock.calls[i][5]?.area;
const whispers = () => globalThis.ChatMessage.create.mock.calls.map((c) => c[0].content);

describe("a burst's AI save waits for the placed Region (#4297)", () => {
  it("does not roll before the Region exists, then rolls once with cover from the burst's centre cell", async () => {
    const c = card();
    const run = mod.rollAiSpellSaves(c);
    await vi.advanceTimersByTimeAsync(10000);
    expect(mocks.rollSave).not.toHaveBeenCalled();
    expect(mod.pendingAiSaves(c.id)).toBeInstanceOf(Promise);
    regions.push(regionFor(c.id));
    fire();
    await run;
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
    expect(areaOfRoll()).toEqual({ origin: { gx: 5, gy: 3 }, shape: "burst" });
    expect(hookOn.size).toBe(0);
    expect(mod.pendingAiSaves(c.id)).toBeNull();
    expect(whispers().some((t) => t.includes("without cover"))).toBe(false);
  });
  it("a Region that already exists rolls at once and leaves no listener", async () => {
    const c = card();
    regions.push(regionFor(c.id, 250, 150));
    await mod.rollAiSpellSaves(c);
    expect(areaOfRoll()).toEqual({ origin: { gx: 3, gy: 2 }, shape: "burst" }); // 2.5 rounds up: the intersection reading
    expect(hookOn.size).toBe(0);
  });
  it("no Region for 30 s: one roll without cover, one GM whisper naming the spell, timer and listener gone", async () => {
    const c = card();
    const run = mod.rollAiSpellSaves(c);
    await vi.advanceTimersByTimeAsync(29999);
    expect(mocks.rollSave).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await run;
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
    expect(areaOfRoll()).toBeUndefined();
    expect(whispers().filter((t) => t.includes("no area was placed") && t.includes("Fireball"))).toHaveLength(1);
    expect(hookOn.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("a Region for another card, a compendium-shaped one and a non-circle one are ignored", async () => {
    const c = card();
    const run = mod.rollAiSpellSaves(c);
    regions.push(regionFor("other"), { id: "bare", shapes: [{ type: "circle", x: 100, y: 100, radius: 50 }] });
    fire();
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.rollSave).not.toHaveBeenCalled();
    regions.push({ id: "rect", flags: { pf2e: { messageId: c.id } }, shapes: [{ type: "rectangle", x: 0, y: 0, width: 100, height: 100 }] });
    fire();
    await run;
    expect(areaOfRoll()).toBeUndefined(); // found but unreadable: no cover
    expect(whispers().some((t) => t.includes("no area was placed"))).toBe(true);
  });
  it("two cards in flight each wait for their own Region", async () => {
    const a = card();
    const b = card();
    const ra = mod.rollAiSpellSaves(a);
    const rb = mod.rollAiSpellSaves(b);
    await vi.advanceTimersByTimeAsync(100);
    regions.push(regionFor(b.id, 100, 100));
    fire();
    await rb;
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
    expect(areaOfRoll()).toEqual({ origin: { gx: 1, gy: 1 }, shape: "burst" });
    expect(mod.pendingAiSaves(a.id)).toBeInstanceOf(Promise);
    regions.push(regionFor(a.id, 400, 400));
    fire();
    await ra;
    expect(mocks.rollSave).toHaveBeenCalledTimes(2);
    expect(areaOfRoll(1)).toEqual({ origin: { gx: 4, gy: 4 }, shape: "burst" });
  });
  it("writes the once-per-card flag BEFORE the wait, and the same card twice rolls once", async () => {
    const c = card();
    const first = mod.rollAiSpellSaves(c);
    await vi.advanceTimersByTimeAsync(10);
    expect(c.setFlag).toHaveBeenCalledWith(FLAG, "aiSavesRolled", ["rc"]);
    await mod.rollAiSpellSaves(c);
    regions.push(regionFor(c.id));
    fire();
    await first;
    expect(mocks.rollSave).toHaveBeenCalledTimes(1);
  });
  it("a cone, a line and a spell with no area shape do not wait", async () => {
    for (const areaShape of ["cone", "line", null]) {
      mocks.rollSave.mockClear();
      const c = card({ flags: { [FLAG]: { spellSave: stampOf({ areaShape }) } } });
      await mod.rollAiSpellSaves(c);
      expect(mocks.rollSave).toHaveBeenCalledTimes(1);
      expect(globalThis.Hooks.on).not.toHaveBeenCalled();
    }
  });
  it("a throwing roll logs #4297-or-#4259 and the run still settles", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.rollSave.mockRejectedValue(new Error("boom"));
    const c = card();
    regions.push(regionFor(c.id));
    await expect(mod.rollAiSpellSaves(c)).resolves.toBeUndefined();
    expect(err.mock.calls[0][0]).toContain("#4259");
    expect(mod.pendingAiSaves(c.id)).toBeNull();
    err.mockRestore();
  });
});

describe("the damage handler waits for a card's pending saves (#4297)", () => {
  it("a damage card that arrives before the Region waits, then applies once with the recorded outcome", async () => {
    const c = card({ item: { ...spell, system: { ...spell.system, damage: { a: { formula: "6d6", type: "fire" } } } } });
    globalThis.game.messages = { contents: [c] };
    const saves = mod.rollAiSpellSaves(c);
    await vi.advanceTimersByTimeAsync(100);
    const d = damageCard();
    const applied = mod.applyAiSpellDamage(d);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocks.applyDamage).not.toHaveBeenCalled();
    regions.push(regionFor(c.id));
    fire();
    await saves;
    await applied;
    expect(mocks.applyDamage).toHaveBeenCalledTimes(1);
    expect(mocks.applyDamage.mock.calls[0][1]).toBe("failure");
    expect(mocks.applyDamage.mock.calls[0][2]).toBe(reactor);
    expect(vi.getTimerCount()).toBe(0); // the handler's bound timer is cleared once the run settled
  });
  it("a cast whose damage was already applied and has no run is no candidate: the other cast still links", async () => {
    const dealing = { ...spell, system: { ...spell.system, damage: { a: { formula: "6d6", type: "fire" } } } };
    const done = card({ item: dealing });
    done.flags[FLAG].aiSaveOutcomes = { rc: "failure" };
    done.flags[FLAG].aiDamageApplied = ["rc"];
    const fresh = card({ item: dealing });
    fresh.flags[FLAG].aiSaveOutcomes = { rc: "success" };
    globalThis.game.messages = { contents: [done, fresh] };
    await mod.applyAiSpellDamage(damageCard());
    expect(mocks.applyDamage).toHaveBeenCalledTimes(1);
    expect(mocks.applyDamage.mock.calls[0][1]).toBe("success");
  });
  it("with no pending run it behaves as before (a recorded outcome applies at once)", async () => {
    const c = card({ item: { ...spell, system: { ...spell.system, damage: { a: { formula: "6d6", type: "fire" } } } } });
    c.flags[FLAG].aiSaveOutcomes = { rc: "success" };
    globalThis.game.messages = { contents: [c] };
    await mod.applyAiSpellDamage(damageCard());
    expect(mocks.applyDamage).toHaveBeenCalledTimes(1);
    expect(mocks.applyDamage.mock.calls[0][1]).toBe("success");
  });
  it("a run that never settles releases the handler after the wait plus 5 s with no damage applied", async () => {
    mocks.rollSave.mockImplementation(() => new Promise(() => {}));
    const c = card({ item: { ...spell, system: { ...spell.system, damage: { a: { formula: "6d6", type: "fire" } } } } });
    regions.push(regionFor(c.id));
    globalThis.game.messages = { contents: [c] };
    void mod.rollAiSpellSaves(c);
    await vi.advanceTimersByTimeAsync(100);
    let released = false;
    const applied = mod.applyAiSpellDamage(damageCard()).then(() => { released = true; });
    await vi.advanceTimersByTimeAsync(34999);
    expect(released).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await applied;
    expect(released).toBe(true);
    expect(mocks.applyDamage).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
