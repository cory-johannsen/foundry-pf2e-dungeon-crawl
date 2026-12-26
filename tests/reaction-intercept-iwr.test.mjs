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

// #3329: the one-shot `pf2edcIwr` key (Propel Sphere's immunity-only bypass).
// Live shape: prepared IWR entries are class instances (numeric `value` on the
// resistances/weaknesses), the arrays are mutated in place and restored.
class LiveImmunity {
  constructor(type) {
    this.type = type;
    this.exceptions = [];
  }
}
class LiveResistance {
  constructor(type, value) {
    this.type = type;
    this.value = value;
    this.exceptions = [];
    this.doubleVs = [];
  }
}
const KEY = [{ source: "Propel Sphere", kind: "immunityIgnore", types: "all", appliesTo: "both" }];
const liveActor = (id, { immunities = [], resistances = [], weaknesses = [] } = {}) => ({
  id,
  name: id,
  type: "npc",
  attributes: { immunities, resistances, weaknesses },
});
const view = (a) => ({
  imm: a.attributes.immunities.map((e) => e.type),
  res: a.attributes.resistances.map((e) => [e.type, e.value]),
  weak: a.attributes.weaknesses.map((e) => [e.type, e.value]),
});

describe("pf2edcIwr one-shot immunity bypass (#3329)", () => {
  let target;
  beforeEach(() => {
    target = liveActor("a-9", {
      immunities: [new LiveImmunity("fire"), new LiveImmunity("poison")],
      resistances: [new LiveResistance("fire", 5)],
      weaknesses: [new LiveResistance("cold", 3)],
    });
  });
  const seeing = () => {
    const seen = [];
    install(async function () {
      seen.push(view(this));
    });
    return seen;
  };

  it("drops the immunity for the call but keeps resistances and weaknesses, then restores", async () => {
    const seen = seeing();
    const before = { imm: [...target.attributes.immunities], res: [...target.attributes.resistances], weak: [...target.attributes.weaknesses] };
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY }));
    expect(seen[0]).toEqual({ imm: [], res: [["fire", 5]], weak: [["cold", 3]] });
    expect(target.attributes.immunities).toEqual(before.imm);
    target.attributes.immunities.forEach((e, i) => expect(e).toBe(before.imm[i]));
    expect(target.attributes.resistances[0]).toBe(before.res[0]);
    expect(target.attributes.resistances[0].value).toBe(5);
    expect(target.attributes.weaknesses[0]).toBe(before.weak[0]);
  });

  it("#3329 (live): the immunity stays off until the original SETTLES, so a layer below that awaits before pf2e reads it still sees it gone; then everything is restored", async () => {
    const seen = [];
    install(async function () {
      await null; // a libWrapper layer between the module's wrapper and pf2e's applyDamage that yields first
      await null;
      seen.push(view(this));
    });
    const before = { imm: [...target.attributes.immunities], res: [...target.attributes.resistances], weak: [...target.attributes.weaknesses] };
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY }));
    expect(seen[0]).toEqual({ imm: [], res: [["fire", 5]], weak: [["cold", 3]] });
    expect(target.attributes.immunities).toEqual(before.imm);
    target.attributes.immunities.forEach((e, i) => expect(e).toBe(before.imm[i]));
    expect(target.attributes.resistances).toEqual(before.res);
    expect(target.attributes.weaknesses).toEqual(before.weak);
  });

  it("#3329: the arrays are restored when the original throws synchronously", async () => {
    install(function () { throw new Error("sync boom"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = [...target.attributes.immunities];
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY })).catch(() => {});
    expect(target.attributes.immunities).toEqual(before);
    err.mockRestore();
  });
  it("#3329: the arrays are restored when the original rejects after yielding", async () => {
    install(async function () {
      await null;
      throw new Error("boom");
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = [...target.attributes.immunities];
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY })).catch(() => {});
    expect(target.attributes.immunities).toEqual(before);
    err.mockRestore();
  });

  it("an immune target with no resistance just loses the immunity", async () => {
    target = liveActor("a-9", { immunities: [new LiveImmunity("fire")] });
    const seen = seeing();
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY }));
    expect(seen[0]).toEqual({ imm: [], res: [], weak: [] });
  });

  it("leaves a weakness untouched (no weakness added by the key)", async () => {
    const seen = seeing();
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY }));
    expect(seen[0].weak).toEqual([["cold", 3]]);
  });

  it("never passes the key to the original (plain path)", async () => {
    seeing();
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY }));
    expect("pf2edcIwr" in original.mock.calls[0][0]).toBe(false);
    expect(original.mock.calls[0][0].damage).toBe(roll);
  });

  it("never passes the key to the original (__allyProtection path)", async () => {
    seeing();
    mocks.allyProtection.mockResolvedValue({ resistance: 5, negate: false, after: vi.fn() });
    const args = dmg("tok-9", { pf2edcIwr: KEY, item: { type: "weapon", actor: { id: "a-b" } } });
    const seen = [];
    install(async function () {
      seen.push(view(this));
    });
    await wrapped.call(target, args);
    expect(original).toHaveBeenCalled();
    for (const [a] of original.mock.calls) expect("pf2edcIwr" in a).toBe(false);
    expect(seen[0].imm).toEqual([]);
  });

  it("a call without the key is untouched: same args object, immunities intact", async () => {
    const seen = seeing();
    const args = dmg("tok-9");
    await wrapped.call(target, args);
    expect(original.mock.calls[0][0]).toBe(args);
    expect(seen[0].imm).toEqual(["fire", "poison"]);
  });

  it("is honoured with the interception layer off", async () => {
    setting = false;
    const seen = seeing();
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY }));
    expect(seen[0].imm).toEqual([]);
    expect("pf2edcIwr" in original.mock.calls[0][0]).toBe(false);
  });

  it("is honoured for a target in a module combat, merged with the combat's own adjustments", async () => {
    one.actor.attributes.immunities = [new LiveImmunity("fire")];
    one.actor.attributes.resistances = [new LiveResistance("fire", 10)];
    one.actor.attributes.resistances[0].exceptions = ["magical"];
    const seen = seeing();
    await wrapped.call(one.actor, dmg("tok-1", { pf2edcIwr: KEY }));
    expect(seen[0].imm).toEqual([]); // key
    expect(seen[0].res).toEqual([]); // the aura's own reduction (10 - 10)
  });

  it("a shape-broken actor takes a plain call (damage still lands, immunities untouched)", async () => {
    target.attributes.resistances = undefined;
    install(async () => "ok");
    await expect(wrapped.call(target, dmg("tok-9", { pf2edcIwr: KEY }))).resolves.toBe("ok");
    expect(original).toHaveBeenCalledTimes(1);
    expect("pf2edcIwr" in original.mock.calls[0][0]).toBe(false);
    expect(target.attributes.immunities.map((e) => e.type)).toEqual(["fire", "poison"]);
    // the once-per-session shape whisper is latched module-wide and pinned by the #1052 test above
  });

  it.each([
    ["a non-array", { kind: "immunityIgnore", types: "all" }],
    ["entries of another kind", [{ source: "x", kind: "resistanceReduction", type: "fire", amount: 5, types: "all" }]],
    ["junk entries", [null, 7, "x"]],
  ])("a malformed key (%s) is ignored", async (_n, bad) => {
    const seen = seeing();
    await wrapped.call(target, dmg("tok-9", { pf2edcIwr: bad }));
    expect(seen[0]).toEqual({ imm: ["fire", "poison"], res: [["fire", 5]], weak: [["cold", 3]] });
    expect("pf2edcIwr" in original.mock.calls[0][0]).toBe(false);
  });

  it("#3726: a weakerOf entry in the key is accepted: a creature with both a piercing resistance and immunity loses the immunity for the call, then it is restored", async () => {
    class Tested extends LiveImmunity {
      test(options) {
        return new Set(options).has(`damage:type:${this.type}`);
      }
    }
    class TestedRes extends LiveResistance {
      test(options) {
        return new Set(options).has(`damage:type:${this.type}`);
      }
    }
    const both = liveActor("a-10", { immunities: [new Tested("piercing")], resistances: [new TestedRes("piercing", 5)] });
    const seen = [];
    install(async function () {
      seen.push(view(this));
    });
    await wrapped.call(both, dmg("tok-9", { pf2edcIwr: [{ source: "Pistol Salvo", kind: "weakerOf", types: ["piercing", "bludgeoning"], appliesTo: "both" }] }));
    expect(seen[0]).toEqual({ imm: [], res: [["piercing", 5]], weak: [] });
    expect(both.attributes.immunities.map((e) => e.type)).toEqual(["piercing"]);
    expect("pf2edcIwr" in original.mock.calls[0][0]).toBe(false);
  });

  it("non-object args pass through to the original unchanged", async () => {
    seeing();
    await wrapped.call(target, undefined);
    expect(original.mock.calls[0][0]).toBeUndefined();
  });

  it("exports the key name", () => {
    expect(mod.IWR_ARGS_KEY).toBe("pf2edcIwr");
  });

  it("honours skipIWR over the key (plain call, key still stripped)", async () => {
    const seen = seeing();
    await wrapped.call(target, dmg("tok-9", { skipIWR: true, pf2edcIwr: KEY }));
    expect(seen[0].imm).toEqual(["fire", "poison"]);
    expect("pf2edcIwr" in original.mock.calls[0][0]).toBe(false);
  });
});

// #3329 (live): another module's libWrapper registration sits on top of applyDamage, so the property read finds libWrapper's outer function (no
// `__pf2edcWrapped`) while the module's own wrapper still runs inside the chain. The installer's record, not the marker, says it is installed.
describe("the wrapper under a libWrapper-shaped outer function (#3329, live)", () => {
  let dmgState;
  beforeEach(async () => {
    dmgState = await import("../scripts/damage-wrapper-state.mjs");
    dmgState.resetDamageWrapperState();
  });
  const libWrapperOuter = (inner) => {
    const outer = function (...args) { return inner.apply(this, args); };
    Object.defineProperty(outer, "toString", { value: () => "/* WARNING: libWrapper wrappers present! */ function () {}" });
    return outer;
  };
  it("installing records it; the outer function carries no marker, yet the key still reaches the wrapper and only immunities drop", async () => {
    const seen = [];
    original = vi.fn(async function () { seen.push(view(this)); });
    const documentClass = { prototype: { applyDamage: original } };
    expect(dmgState.isDamageWrapperInstalled()).toBe(false);
    mod.installApplyDamageWrapper({ documentClass });
    documentClass.prototype.applyDamage = libWrapperOuter(documentClass.prototype.applyDamage); // another module wraps on top afterwards
    expect(documentClass.prototype.applyDamage.__pf2edcWrapped).toBeUndefined();
    expect(dmgState.isDamageWrapperInstalled()).toBe(true);
    const target = liveActor("a-9", { immunities: [new LiveImmunity("void")], resistances: [new LiveResistance("void", 5)] });
    const before = dmgState.iwrKeysSeen();
    await documentClass.prototype.applyDamage.call(target, dmg("tok-9", { pf2edcIwr: KEY }));
    expect(dmgState.iwrKeysSeen()).toBe(before + 1);
    expect(seen[0]).toEqual({ imm: [], res: [["void", 5]], weak: [] });
    expect("pf2edcIwr" in original.mock.calls[0][0]).toBe(false);
  });
  it("a call without the key does not move the counter, and a repeated install stays recorded", async () => {
    original = vi.fn(async () => {});
    const documentClass = { prototype: { applyDamage: original } };
    mod.installApplyDamageWrapper({ documentClass });
    mod.installApplyDamageWrapper({ documentClass }); // the marker is on this one: the early return records it too
    dmgState.resetDamageWrapperState();
    mod.installApplyDamageWrapper({ documentClass });
    expect(dmgState.isDamageWrapperInstalled()).toBe(true);
    const before = dmgState.iwrKeysSeen();
    await documentClass.prototype.applyDamage.call(liveActor("a-9"), dmg("tok-9"));
    expect(dmgState.iwrKeysSeen()).toBe(before);
  });
});
