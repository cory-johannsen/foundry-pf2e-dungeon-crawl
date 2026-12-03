// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

// #1391: the player-cast spell path of #963's interception layer.
const mocks = vi.hoisted(() => ({
  collect: vi.fn(() => []),
  commit: vi.fn(async () => ({})),
  isGm: vi.fn(() => true),
  excluded: vi.fn(() => true),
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
}));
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
    system: { defense: { save: { statistic: "reflex" } } },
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

const option = () => ({ reactor, def: { id: "counterspell" }, ctx: {} });
function spellMsg(over = {}) {
  return {
    id: "m1",
    speaker: { scene: "sc", token: "tok-c" },
    item: spell,
    flags: {
      pf2e: {
        origin: { type: "spell", uuid: "Actor.a-c.Item.sp" },
        casting: { id: "entry", tradition: "arcane" },
        context: { type: "spell-cast" },
      },
    },
    updateSource: vi.fn(),
    ...over,
  };
}

describe("interceptSpellMessage (#1391)", () => {
  it("marks a player's spell-cast message with the decision and reserves the reactor", () => {
    mocks.collect.mockReturnValue([option()]);
    const m = spellMsg();
    mod.interceptSpellMessage(m);
    expect(mocks.collect).toHaveBeenCalledWith(
      combat,
      caster,
      [expect.objectContaining({ id: "rc" })],
      spell,
      24,
      expect.objectContaining({ tradition: "arcane", requiresSave: true }),
    );
    expect(m.updateSource).toHaveBeenCalledTimes(1);
    const flags = m.updateSource.mock.calls[0][0].flags[FLAG];
    expect(flags.spellReaction).toMatchObject({
      commitId: "cid-1", combatId: "cmb", casterId: "cc", round: 2, targetIds: ["rc"], reactorIds: ["rc"],
    });
    // the reservation stops a second cast the same round from choosing the same reactor
    const b = spellMsg();
    mod.interceptSpellMessage(b);
    expect(b.updateSource).not.toHaveBeenCalled();
  });
  it("also marks a spell card without a defense (no spell-cast context)", () => {
    mocks.collect.mockReturnValue([option()]);
    const m = spellMsg();
    delete m.flags.pf2e.context;
    mod.interceptSpellMessage(m);
    expect(m.updateSource).toHaveBeenCalledTimes(1);
  });
  it("does nothing with the kill switch off or an unverified system", () => {
    mocks.collect.mockReturnValue([option()]);
    setting = false;
    const off = spellMsg();
    mod.interceptSpellMessage(off);
    expect(off.updateSource).not.toHaveBeenCalled();
    setting = true;
    mod.resetInterceptionState({ verified: false });
    mod.interceptSpellMessage(off);
    expect(off.updateSource).not.toHaveBeenCalled();
    expect(mocks.collect).not.toHaveBeenCalled();
  });
  it("leaves non-spell, AI-cast, no-reactor and already-marked messages untouched", () => {
    mocks.collect.mockReturnValue([option()]);
    const strike = spellMsg();
    strike.flags.pf2e.origin.type = "weapon";
    const attack = spellMsg();
    attack.flags.pf2e.context = { type: "attack-roll", action: "strike" };
    const marked = spellMsg();
    marked.flags[FLAG] = { spellReaction: { commitId: "x" } };
    for (const m of [strike, attack, marked]) {
      mod.interceptSpellMessage(m);
      expect(m.updateSource).not.toHaveBeenCalled();
    }
    mocks.excluded.mockReturnValue(false);
    const ai = spellMsg();
    mod.interceptSpellMessage(ai);
    expect(ai.updateSource).not.toHaveBeenCalled();
    mocks.excluded.mockReturnValue(true);
    mocks.collect.mockReturnValue([]);
    const none = spellMsg();
    mod.interceptSpellMessage(none);
    expect(none.updateSource).not.toHaveBeenCalled();
  });
  it("never throws on malformed data", () => {
    expect(() => mod.interceptSpellMessage(null)).not.toThrow();
    expect(() => mod.interceptSpellMessage({ flags: { pf2e: { origin: { type: "spell" } } } })).not.toThrow();
  });
});

describe("commitInterceptedSpell (#1391)", () => {
  const committed = (over = {}) => ({
    id: "m1",
    item: spell,
    flags: {
      pf2e: { casting: { tradition: "arcane" } },
      [FLAG]: {
        spellReaction: { commitId: "c1", combatId: "cmb", casterId: "cc", round: 2, targetIds: ["rc"], reactorIds: ["rc"], dc: 24, tradition: "arcane", requiresSave: true, ...over },
      },
    },
  });
  it("commits once on the active GM, idempotent on commitId", async () => {
    await mod.commitInterceptedSpell(committed());
    await mod.commitInterceptedSpell(committed());
    expect(mocks.commit).toHaveBeenCalledTimes(1);
    expect(mocks.commit.mock.calls[0][0]).toBe(combat);
    expect(mocks.commit.mock.calls[0][1]).toMatchObject({ commitId: "c1", reactorIds: ["rc"] });
    expect(mocks.commit.mock.calls[0][2]).toBe(spell);
  });
  it("does nothing on a non-GM client, without the flag, or in another round", async () => {
    mocks.isGm.mockReturnValue(false);
    await mod.commitInterceptedSpell(committed({ commitId: "c2" }));
    mocks.isGm.mockReturnValue(true);
    await mod.commitInterceptedSpell({ flags: {} });
    await mod.commitInterceptedSpell(committed({ commitId: "c3", round: 1 }));
    expect(mocks.commit).not.toHaveBeenCalled();
  });
  it("never throws when the commit fails", async () => {
    mocks.commit.mockRejectedValueOnce(new Error("boom"));
    await expect(mod.commitInterceptedSpell(committed({ commitId: "c4" }))).resolves.toBeUndefined();
  });
});
