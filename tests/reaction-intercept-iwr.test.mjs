// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  collectDef: vi.fn(() => []),
  allyProtection: vi.fn(async () => ({ resistance: 0, negate: false, after: null })),
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}),
  attackReactionsInFlight: new Map(),
  collectConditionReactionOptions: () => [],
  collectDefensiveReactionOptions: mocks.collectDef,
  collectSaveReactionOptions: () => [],
  commitSaveRerollReaction: async () => true,
  executeAcBonusReaction: async () => ({}),
  executeConditionReaction: async () => ({}),
  executeShieldBlock: async () => ({}),
  getReactionUsed: () => false,
  isActiveGmClient: () => true,
  isExcludedFromAutoPlay: () => true,
  isModuleApplyingCondition: () => false,
  isModuleCombat: () => true,
  partyActorIds: () => new Set(),
  resolveAllyProtection: mocks.allyProtection,
  applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)),
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));
const mod = await import("../scripts/reaction-intercept.mjs");

const HTML =
  "<p>120 feet.</p>\n<p>Creatures and objects in the emanation other than the guthallath have their Hardness and resistances reduced by 10.</p>\n<p>At the start of their turn, a creature takes @Damage[6d6[bludgeoning]] damage with a @Check[fortitude|dc:39|basic] save.</p>";
const res = (type, value, exceptions = []) => ({ type, value, exceptions, doubleVs: [] });
const mkActor = (id, resistances) => ({ id, name: id, type: "npc", attributes: { resistances, weaknesses: [], immunities: [] } });
const token = (x) => ({ x, y: 0, width: 1, height: 1 });

let setting;
let combat;
let bearer;
let one;
let two;
let timedFlag;
let original;
let wrapped;
beforeEach(() => {
  vi.clearAllMocks();
  setting = true;
  timedFlag = [];
  bearer = {
    id: "b",
    name: "Guthallath",
    tokenId: "tok-b",
    token: token(0),
    isDefeated: false,
    actor: { id: "a-b", itemTypes: { action: [{ name: "Erosion Aura", system: { description: { value: HTML } } }] } },
  };
  one = { id: "c1", name: "One", tokenId: "tok-1", token: token(100), isDefeated: false, actor: mkActor("a-1", [res("fire", 10, ["magical"])]) };
  two = { id: "c2", name: "Two", tokenId: "tok-2", token: token(200), isDefeated: false, actor: mkActor("a-2", [res("fire", 15)]) };
  combat = {
    id: "cmb",
    round: 1,
    scene: { id: "sc", grid: { size: 100, distance: 5 } },
    combatants: [bearer, one, two],
    getFlag: vi.fn((m, k) => (k === "iwrTimed" ? timedFlag : undefined)),
    setFlag: vi.fn(async () => {}),
  };
  globalThis.game = {
    combats: { contents: [combat] },
    settings: { get: vi.fn(() => setting) },
    users: {},
    user: { isGM: true },
    system: { version: "8.5.0" },
  };
  globalThis.foundry = { utils: { randomID: () => "x", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  mod.resetInterceptionState({ verified: true });
  original = vi.fn();
});

const install = (impl) => {
  original = vi.fn(impl);
  const documentClass = { prototype: { applyDamage: original } };
  mod.installApplyDamageWrapper({ documentClass });
  wrapped = documentClass.prototype.applyDamage;
};
const roll = { total: 10, instances: [{ type: "fire" }] };
const dmg = (token, over = {}) => ({ damage: roll, token: { id: token }, ...over });
const snapshot = (actor) => JSON.stringify(actor.attributes);

describe("applyDamage wrapper IWR adjustments (#1052)", () => {
  it("shows adjusted values only during the synchronous read and restores before the first await", async () => {
    const seen = [];
    install(async function () {
      seen.push(this.attributes.resistances.map((r) => [r.type, r.value]));
      await null;
      seen.push(this.attributes.resistances.map((r) => [r.type, r.value]));
    });
    const before = snapshot(one.actor);
    const entry = one.actor.attributes.resistances[0];
    await wrapped.call(one.actor, dmg("tok-1"));
    expect(seen[0]).toEqual([]); // fire 10 - 10 = 0: removed from the view
    expect(seen[1]).toEqual([["fire", 10]]);
    expect(one.actor.attributes.resistances[0]).toBe(entry);
    expect(snapshot(one.actor)).toBe(before);
    expect(ChatMessage.create.mock.calls.some(([m]) => m.content.includes("Erosion Aura reduced One's fire resistance 10 -> 0"))).toBe(true);
  });

  it("two interleaved applications never observe each other's adjusted values", async () => {
    const log = [];
    install(async function () {
      log.push([this.id, "sync", this.attributes.resistances.map((r) => r.value)]);
      await new Promise((r) => setTimeout(r, 5));
      log.push([this.id, "late", this.attributes.resistances.map((r) => r.value)]);
    });
    await Promise.all([wrapped.call(one.actor, dmg("tok-1")), wrapped.call(two.actor, dmg("tok-2"))]);
    expect(log.find((l) => l[0] === "a-1" && l[1] === "sync")[2]).toEqual([]);
    expect(log.find((l) => l[0] === "a-2" && l[1] === "sync")[2]).toEqual([5]);
    expect(log.find((l) => l[0] === "a-1" && l[1] === "late")[2]).toEqual([10]);
    expect(log.find((l) => l[0] === "a-2" && l[1] === "late")[2]).toEqual([15]);
  });

  it("an exception while adjusting still calls the original with the original args and restores", async () => {
    timedFlag = [{ targetTokenId: "tok-1", expiresAtWorldTime: null, adjustment: { source: "Curse", stackKey: "w", kind: "weaknessAdd", type: "cold", amount: 5, types: "all" } }];
    Object.defineProperty(one.actor.attributes.weaknesses, "push", {
      value() {
        throw new Error("boom");
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    install(async () => "ok");
    const args = dmg("tok-1");
    await expect(wrapped.call(one.actor, args)).resolves.toBe("ok");
    expect(original.mock.calls[0][0]).toBe(args);
    expect(one.actor.attributes.resistances[0].value).toBe(10);
  });

  it("bypasses plain-number damage, skipIWR and final", async () => {
    const seen = [];
    install(async function () {
      seen.push(this.attributes.resistances.length);
    });
    await wrapped.call(one.actor, dmg("tok-1", { damage: 7 }));
    await wrapped.call(one.actor, dmg("tok-1", { skipIWR: true }));
    await wrapped.call(one.actor, dmg("tok-1", { final: true }));
    expect(seen).toEqual([1, 1, 1]);
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });

  it("a shape-broken actor bypasses and whispers once across two calls", async () => {
    one.actor.attributes.resistances = undefined;
    install(async () => "ok");
    await wrapped.call(one.actor, dmg("tok-1"));
    await wrapped.call(one.actor, dmg("tok-1"));
    expect(original).toHaveBeenCalledTimes(2);
    const warnings = ChatMessage.create.mock.calls.filter(([m]) => m.content.includes("unexpected shape"));
    expect(warnings).toHaveLength(1);
  });

  it("a target outside the aura is untouched", async () => {
    one.token = token(30 * 100);
    const seen = [];
    install(async function () {
      seen.push(this.attributes.resistances[0].value);
    });
    await wrapped.call(one.actor, dmg("tok-1"));
    expect(seen).toEqual([10]);
  });

  it("the ally-protection path also runs inside the adjusted window", async () => {
    const seen = [];
    install(async function () {
      seen.push(this.attributes.resistances.length);
    });
    mocks.allyProtection.mockResolvedValue({ resistance: 5, negate: false, after: vi.fn() });
    mocks.collectDef.mockReturnValue([]);
    const args = dmg("tok-1", { item: { type: "weapon", actor: { id: "a-b" } } });
    await wrapped.call(one.actor, args);
    expect(mocks.allyProtection).toHaveBeenCalled(); // took the protection lambda path
    expect(seen).toEqual([0]);
    expect(one.actor.attributes.resistances).toHaveLength(1);
  });

  it("the kill switch off leaves the original untouched", async () => {
    setting = false;
    const seen = [];
    install(async function () {
      seen.push(this.attributes.resistances[0].value);
    });
    await wrapped.call(one.actor, dmg("tok-1"));
    expect(seen).toEqual([10]);
    expect(ChatMessage.create).not.toHaveBeenCalled();
  });
});
