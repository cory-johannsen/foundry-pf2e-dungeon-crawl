// @vitest-environment jsdom
// #3546: Crush Chitin's "ignore the first 5 of a resistance" (#2023) wrapped actor.applyDamage in the #1052 adjust-call-restore window
// (withIwrAdjustments), but the #963 applyDamage wrapper installed on the document class awaits interceptDamage BEFORE it calls the original, so the
// window closed (synchronously) before pf2e's applyIWR read the arrays: a silent no-op live. The bypass now rides in the applyDamage args as the one-shot
// `pf2edcIwr` key (the #3329 path): the wrapper reads it inside its own window, right before the original, and strips it before pf2e sees the args.
// Live shapes (pf2e 8.7.2): `actor.attributes.resistances` is an array of `{ type, value, exceptions, doubleVs }`; `applyDamage` reads them before its first await.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readCombatSource } from "./helpers/combat-source.mjs";

const mocks = vi.hoisted(() => ({
  interceptAwaits: true,
}));
vi.mock("../scripts/dungeon-combat.mjs", () => ({
  attackReactionContext: () => ({}),
  attackReactionsInFlight: new Map(),
  collectConditionReactionOptions: () => [],
  collectDefensiveReactionOptions: () => [],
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
  resolveAllyProtection: async () => ({ resistance: 0, negate: false, after: null }),
  applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)),
}));
vi.mock("../scripts/dungeon-critical-deck.mjs", () => ({ naturalD20: () => 12 }));
const intercept = await import("../scripts/reaction-intercept.mjs");
const { applyDamageWithResistanceBypass } = await import("../scripts/iwr-bypass-damage.mjs");
const { withIwrAdjustments } = await import("../scripts/iwr-adjustments.mjs");
const wrapperState = await import("../scripts/damage-wrapper-state.mjs");

const res = (type, value, exceptions = []) => ({ type, value, exceptions, doubleVs: [] });
const mkActor = (resistances) => ({ id: "a1", name: "Victim", type: "npc", attributes: { resistances, weaknesses: [], immunities: [] } });
const BYPASS = (amount) => [{ source: "Crush Chitin", stackKey: "Crush Chitin", kind: "resistanceReduction", amount, types: ["physical", "bludgeoning"], appliesTo: "creatures" }];
const roll = { total: 10, instances: [{ type: "bludgeoning" }] };

let seen; // what the system's applyDamage read, synchronously, before its first await
let received; // the args the system's applyDamage got
let wrapped;
beforeEach(() => {
  seen = [];
  received = [];
  globalThis.game = { combats: { contents: [] }, settings: { get: vi.fn(() => true) }, users: {}, user: { isGM: true }, system: { version: "8.7.2" } };
  globalThis.foundry = { utils: { randomID: () => "x", escapeHTML: (s) => s } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  wrapperState.resetDamageWrapperState();
  intercept.resetInterceptionState({ verified: true });
});
/** The installed #963 wrapper over a fake system applyDamage that reads the resistances before its first await, as pf2e's applyIWR does. */
function installWrapper() {
  const original = vi.fn(async function (args) {
    seen.push(this.attributes.resistances.map((r) => [r.type, r.value]));
    received.push(args);
    await null;
  });
  const documentClass = { prototype: { applyDamage: original } };
  expect(intercept.installApplyDamageWrapper({ documentClass })).toBe(true);
  wrapped = documentClass.prototype.applyDamage;
  return original;
}

describe("the bug: the old adjust-call-restore window around a wrapped applyDamage (#3546)", () => {
  it("the old shape (withIwrAdjustments around actor.applyDamage) leaves the resistance unreduced when the wrapper installed", async () => {
    installWrapper();
    const actor = mkActor([res("bludgeoning", 10)]);
    actor.applyDamage = (a) => wrapped.call(actor, a);
    await withIwrAdjustments(actor, { damage: roll, token: { id: "t" } }, (a) => actor.applyDamage(a), { adjustments: BYPASS(5) });
    expect(seen[0]).toEqual([["bludgeoning", 10]]); // the system read the FULL resistance: the bypass never reached it
  });
});

describe("applyDamageWithResistanceBypass with the #963 wrapper installed", () => {
  it("the system reads the resistance reduced by 5 (bypass 5 of 10 leaves 5), and the arrays are restored after", async () => {
    installWrapper();
    wrapperState.markDamageWrapperInstalled();
    const actor = mkActor([res("bludgeoning", 10)]);
    actor.applyDamage = (a) => wrapped.call(actor, a);
    await applyDamageWithResistanceBypass(actor, { damage: roll, token: { id: "t" } }, BYPASS(5));
    expect(seen[0]).toEqual([["bludgeoning", 5]]);
    expect(actor.attributes.resistances).toEqual([res("bludgeoning", 10)]);
  });
  it("a resistance of 5 or less is removed from the view, a larger one is cut by exactly 5, a different type is untouched", async () => {
    installWrapper();
    wrapperState.markDamageWrapperInstalled();
    const actor = mkActor([res("bludgeoning", 3), res("fire", 10)]);
    actor.applyDamage = (a) => wrapped.call(actor, a);
    await applyDamageWithResistanceBypass(actor, { damage: roll, token: { id: "t" } }, BYPASS(5));
    expect(seen[0]).toEqual([["fire", 10]]);
  });
  it("the one-shot key is stripped before the system sees the args, and the caller's args object is not mutated", async () => {
    installWrapper();
    wrapperState.markDamageWrapperInstalled();
    const actor = mkActor([res("bludgeoning", 10)]);
    actor.applyDamage = (a) => wrapped.call(actor, a);
    const args = { damage: roll, token: { id: "t" } };
    await applyDamageWithResistanceBypass(actor, args, BYPASS(5));
    expect("pf2edcIwr" in received[0]).toBe(false);
    expect("pf2edcIwr" in args).toBe(false);
    expect(received[0].damage).toBe(roll);
  });
  it("the key kind is a closed list: a key carrying anything else (a weakness add) is ignored", async () => {
    installWrapper();
    wrapperState.markDamageWrapperInstalled();
    const actor = mkActor([res("bludgeoning", 10)]);
    actor.applyDamage = (a) => wrapped.call(actor, a);
    await applyDamageWithResistanceBypass(actor, { damage: roll, token: { id: "t" } }, [{ source: "x", stackKey: "x", kind: "weaknessAdd", type: "fire", amount: 5, types: "all" }]);
    expect(seen[0]).toEqual([["bludgeoning", 10]]);
    expect(actor.attributes.weaknesses).toEqual([]);
  });
  it("warns when the wrapper never received the key (another wrapper sits on top and strips it)", async () => {
    wrapperState.markDamageWrapperInstalled();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const actor = mkActor([res("bludgeoning", 10)]);
    actor.applyDamage = vi.fn(async () => {}); // no module wrapper in the chain: the count never moves
    await applyDamageWithResistanceBypass(actor, { damage: roll, token: { id: "t" } }, BYPASS(5));
    expect(warn.mock.calls.flat().join(" ")).toMatch(/#3546.*did not receive/);
  });
});

describe("applyDamageWithResistanceBypass with no wrapper installed (the window still works)", () => {
  it("falls back to the synchronous adjust-call-restore window around the plain applyDamage", async () => {
    const actor = mkActor([res("bludgeoning", 10)]);
    actor.applyDamage = vi.fn(async function (a) { seen.push(this.attributes.resistances.map((r) => [r.type, r.value])); received.push(a); });
    await applyDamageWithResistanceBypass(actor, { damage: roll, token: { id: "t" } }, BYPASS(5));
    expect(seen[0]).toEqual([["bludgeoning", 5]]);
    expect(actor.attributes.resistances).toEqual([res("bludgeoning", 10)]);
    expect("pf2edcIwr" in received[0]).toBe(false);
  });
});

describe("the Crush Chitin call site uses the wrapper-safe path (#3546)", () => {
  it("dungeon-combat.mjs calls applyDamageWithResistanceBypass for a bypassResistance application, and no longer wraps applyDamage in withIwrAdjustments itself", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readCombatSource();
    // #4263: the call site is the damage reactions helper, handed the bypass funnel and the adjustments (a wrapper-down or failing call still ends in applyDamageWithResistanceBypass)
    expect(src).toMatch(/await offerEnemyDamageReactions\(combat, combatant, victim, args, undefined, \{ iwrAdjustments: adjustments, plainBypass: applyDamageWithResistanceBypass, onReactionsSkipped: reactionsSkippedNotice\(\{ note: \(m\) => skipNotes\.add\(m\) \}\) \}\);/);
    expect(src).not.toMatch(/withIwrAdjustments\(victim\.actor/);
  });
});
