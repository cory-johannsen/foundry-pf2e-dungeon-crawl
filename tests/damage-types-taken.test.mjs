// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #3317: the damage types an actor took in the last minute (world time), recorded at the #963 applyDamage wrapper from the roll's
// instances when the applied amount is positive; Null Field's offer reads it. Live shapes (pf2e 8.7.2): `actor.system.attributes.hp` is
// `{ value, temp, max }`; the roll's types are `roll.instances[].type`; world time is `game.time.worldTime` in SECONDS; an applied effect
// is an item of type "effect" in `actor.itemTypes.effect` whose `slug` is the pack slug (`effect-overflowing`, read live).
const mocks = vi.hoisted(() => ({}));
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
const wrapperState = await import("../scripts/damage-wrapper-state.mjs");
const taken = await import("../scripts/damage-types-taken.mjs");
const { parseFeatRequirements } = await import("../scripts/marked-target-requirements.mjs");
const { restrictChoices, CHOICE_EFFECT_ALLOWLIST } = await import("../scripts/feat-effect-choices.mjs");
const { __test__npcSelfRequirementHolds: holds } = await import("../scripts/combat-leaves-4.mjs");

const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const nullFeat = pack("feats", "archetype", "living-nexus", "level-10", "null-field.json");
const nullEffect = pack("feat-effects", "effect-null-field.json");

const FLAG = "damageTypesTaken";
const MODULE_ID = "pf2e-dungeon-crawl";
/** A live-shaped actor: hp `{value,temp,max}`, getFlag/setFlag over a flags store. */
function mkActor({ hp = 40, temp = 0, effects = [] } = {}) {
  const flags = {};
  const actor = {
    id: "a1",
    name: "Victim",
    type: "character",
    system: { attributes: { hp: { value: hp, temp, max: 60 } } },
    flags: { [MODULE_ID]: flags },
    itemTypes: { effect: effects, feat: [], action: [] },
    getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { flags[k] = structuredClone(v); }),
  };
  return actor;
}
const recorded = (actor) => actor.getFlag(MODULE_ID, FLAG) ?? [];

describe("the record leaf (#3317)", () => {
  it("records one entry per damage type with its world time, and prunes entries older than 60 seconds on every write", async () => {
    const a = mkActor();
    await taken.recordDamageTypes(a, ["fire", "slashing"], 1000);
    expect(recorded(a)).toEqual([{ type: "fire", at: 1000 }, { type: "slashing", at: 1000 }]);
    await taken.recordDamageTypes(a, ["cold"], 1059);
    expect(recorded(a).map((e) => e.type)).toEqual(["fire", "slashing", "cold"]);
    await taken.recordDamageTypes(a, ["acid"], 1061); // the 1000 entries are 61 s old
    expect(recorded(a)).toEqual([{ type: "cold", at: 1059 }, { type: "acid", at: 1061 }]);
  });
  it("only energy types count, inside the window; physical never does; a 61-second-old entry is outside", async () => {
    const a = mkActor();
    await taken.recordDamageTypes(a, ["fire", "slashing"], 1000);
    expect(taken.energyTypesTakenWithin(a, 1010)).toEqual(["fire"]);
    expect(taken.energyTypesTakenWithin(a, 1060)).toEqual(["fire"]);
    expect(taken.energyTypesTakenWithin(a, 1061)).toEqual([]);
    expect(taken.NULL_FIELD_TYPES).toEqual(["acid", "cold", "electricity", "fire", "force", "sonic", "vitality", "void"]);
  });
  it("is closed-world and never throws: no actor, no flag, an unreadable flag value", async () => {
    expect(taken.energyTypesTakenWithin(null, 5)).toEqual([]);
    expect(taken.energyTypesTakenWithin(mkActor(), 5)).toEqual([]);
    const bad = mkActor();
    bad.flags[MODULE_ID][FLAG] = "nope";
    expect(taken.energyTypesTakenWithin(bad, 5)).toEqual([]);
    await expect(taken.recordDamageTypes(null, ["fire"], 1)).resolves.toBeUndefined();
    const failing = mkActor();
    failing.setFlag = vi.fn(async () => { throw new Error("boom"); });
    await expect(taken.recordDamageTypes(failing, ["fire"], 1)).resolves.toBeUndefined();
  });
  it("hpTotal is hit points plus temporary hit points", () => {
    expect(taken.hpTotal(mkActor({ hp: 10, temp: 4 }))).toBe(14);
    expect(taken.hpTotal({})).toBeNull();
  });
});

describe("recorded at the applyDamage wrapper, applied amount above 0 only (#3317)", () => {
  let wrapped;
  let now;
  /** The installed wrapper over a fake system applyDamage that lowers hp by `lose` (and temp first when `temp`). */
  function install(lose) {
    const original = vi.fn(async function () {
      await null;
      this.system.attributes.hp.value += lose.hp ?? 0;
      this.system.attributes.hp.temp += lose.temp ?? 0;
    });
    const documentClass = { prototype: { applyDamage: original } };
    expect(intercept.installApplyDamageWrapper({ documentClass })).toBe(true);
    wrapped = documentClass.prototype.applyDamage;
  }
  const roll = (...types) => ({ total: 12, instances: types.map((type) => ({ type })) });
  beforeEach(() => {
    now = 5000;
    globalThis.game = { combats: { contents: [] }, settings: { get: vi.fn(() => true) }, users: {}, user: { isGM: true }, system: { version: "8.7.2" }, time: { get worldTime() { return now; } } };
    globalThis.foundry = { utils: { randomID: () => "x", escapeHTML: (s) => s } };
    globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm" }] };
    globalThis.ui = { notifications: { warn: vi.fn() } };
    wrapperState.resetDamageWrapperState();
    intercept.resetInterceptionState({ verified: true });
  });
  it("a fire-and-slashing hit that lowers hit points records both types at world time", async () => {
    install({ hp: -9 });
    const a = mkActor();
    await wrapped.call(a, { damage: roll("fire", "slashing"), token: { id: "t" } });
    expect(recorded(a)).toEqual([{ type: "fire", at: 5000 }, { type: "slashing", at: 5000 }]);
  });
  it("a hit that drops the actor to 0 hit points still records (the drop is clamped by the system: 12 damage on 5 hit points)", async () => {
    install({ hp: -5 });
    const a = mkActor({ hp: 5 });
    await wrapped.call(a, { damage: roll("fire"), token: { id: "t" } });
    expect(a.system.attributes.hp.value).toBe(0);
    expect(recorded(a)).toEqual([{ type: "fire", at: 5000 }]);
  });
  it("damage on an actor already at 0 hit points lowers nothing, so it records nothing (named limit: dying characters take it as wounded/dying)", async () => {
    install({});
    const a = mkActor({ hp: 0 });
    await wrapped.call(a, { damage: roll("fire"), token: { id: "t" } });
    expect(recorded(a)).toEqual([]);
  });
  it("a hit that only lowers temporary hit points counts (as in #2833)", async () => {
    install({ temp: -3 });
    const a = mkActor({ temp: 5 });
    await wrapped.call(a, { damage: roll("fire"), token: { id: "t" } });
    expect(recorded(a)).toEqual([{ type: "fire", at: 5000 }]);
  });
  it("damage fully absorbed (nothing lost) and healing record nothing", async () => {
    install({});
    const a = mkActor();
    await wrapped.call(a, { damage: roll("fire"), token: { id: "t" } });
    expect(recorded(a)).toEqual([]);
    install({ hp: 7 });
    await wrapped.call(a, { damage: roll("vitality"), token: { id: "t" } });
    expect(recorded(a)).toEqual([]);
  });
  it("a plain number carries no types: nothing recorded, the damage still applies", async () => {
    install({ hp: -4 });
    const a = mkActor();
    await wrapped.call(a, { damage: 4, token: { id: "t" } });
    expect(recorded(a)).toEqual([]);
    expect(a.system.attributes.hp.value).toBe(36);
  });
  it("a recording failure never stops the damage", async () => {
    install({ hp: -4 });
    const a = mkActor();
    a.setFlag = vi.fn(async () => { throw new Error("boom"); });
    await wrapped.call(a, { damage: roll("fire"), token: { id: "t" } });
    expect(a.setFlag).toHaveBeenCalled();
    expect(a.system.attributes.hp.value).toBe(36);
  });
});

describe("Null Field's requirements and narrowing (#3317)", () => {
  const OVERFLOWING = { type: "hasEffect", effectSlug: "effect-overflowing" };
  it("the real feat text parses to the overflowing effect check plus the energy-damage predicate", () => {
    expect(parseFeatRequirements(nullFeat.system.description.value)).toEqual([OVERFLOWING, { type: "energyDamageTakenLastMinute" }]);
  });
  it("near misses make the requirement null", () => {
    const wrap = (t) => `<p><strong>Requirements</strong> ${t}</p><hr /><p>x</p>`;
    for (const t of ["You are overflowing and have taken damage within the last minute.", "You are overflowing and have taken energy damage within the last hour.", "You are overflowing and have taken fire damage within the last minute."]) {
      expect(parseFeatRequirements(wrap(t)), t).toBeNull();
    }
  });
  it("energyDamageTakenLastMinute holds with a recorded energy hit inside the window and is closed-world otherwise", async () => {
    globalThis.game = { time: { worldTime: 2000 } };
    const a = mkActor();
    expect(holds({ type: "energyDamageTakenLastMinute" }, a, [])).toBe(false);
    await taken.recordDamageTypes(a, ["slashing"], 1990);
    expect(holds({ type: "energyDamageTakenLastMinute" }, a, [])).toBe(false);
    await taken.recordDamageTypes(a, ["fire"], 1990);
    expect(holds({ type: "energyDamageTakenLastMinute" }, a, [])).toBe(true);
    globalThis.game = { time: { worldTime: 2051 } };
    expect(holds({ type: "energyDamageTakenLastMinute" }, a, [])).toBe(false);
    expect(holds({ type: "energyDamageTakenLastMinute" }, null, [])).toBe(false);
  });
  it("the entry lists the eight pack types, checks the feat's Requirements and narrows to the recorded types", () => {
    const entry = CHOICE_EFFECT_ALLOWLIST["null-field"];
    expect(entry?.requiresFeatRequirements).toBe(true);
    expect(entry?.choicesFrom).toBe("recentEnergyDamage");
    const options = nullEffect.system.rules[0].choices.map((c) => ({ value: c.value }));
    expect(options.map((o) => o.value)).toEqual(taken.NULL_FIELD_TYPES);
    expect(restrictChoices(options, entry, { setCount: 1, takenTypes: ["fire", "cold"] }).map((o) => o.value)).toEqual(["cold", "fire"]);
    expect(restrictChoices(options, entry, { setCount: 1, takenTypes: [] })).toEqual([]);
    expect(restrictChoices(options, entry, { setCount: 1 })).toEqual([]);
    expect(restrictChoices(options, entry, { setCount: 1, takenTypes: ["slashing"] })).toEqual([]);
  });
});
