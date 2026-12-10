import { describe, it, expect, vi } from "vitest";
import {
  buildFeatureContext, bonusDamageTypesFor, chosenOathTraits, emptyFeatureState, getCourseOfAction, getOathSwornAgainst,
  getSpellstrikeCharged, hasHarmedAnyOf, isSpellstrikeCharged, readFeatureState, recordOathInvoked, recordSpellstrikeCharge, withSpellstrike, recordStrikeHarm, withCourseOfAction, withHarm, withOathSwornAgainst,
} from "../scripts/agent-feature-state.mjs";

// #992: tracked per-feature state.

function fakeCombat(initial = null) {
  const flags = { agentFeatureState: initial };
  return {
    flags,
    getFlag: (_m, k) => flags[k],
    setFlag: vi.fn(async (_m, k, v) => { flags[k] = structuredClone(v); }),
  };
}

describe("harm to an ally (Oath of the Avenger)", () => {
  it("records a hit victim once per attacker; checks it against the observer's allies", () => {
    let s = withHarm(emptyFeatureState(), "orc", "ally1");
    s = withHarm(s, "orc", "ally1");
    expect(s.harmed.orc).toEqual(["ally1"]);
    expect(hasHarmedAnyOf(s, "orc", new Set(["ally1", "ally2"]))).toBe(true);
    expect(hasHarmedAnyOf(s, "orc", new Set(["ally2"]))).toBe(false);
    expect(hasHarmedAnyOf(s, "goblin", new Set(["ally1"]))).toBe(false);
  });
  it("recordStrikeHarm stores hits only, on the combat flag (so it is scoped to and dies with that combat)", async () => {
    const combat = fakeCombat();
    await recordStrikeHarm(combat, "orc", [
      { targetId: "a1", outcome: "failure" },
      { targetId: "a2", outcome: "criticalSuccess" },
      { targetId: "a3", outcome: "success" },
    ]);
    expect(readFeatureState(combat).harmed.orc).toEqual(["a2", "a3"]);
    await recordStrikeHarm(combat, "orc", [{ targetId: "a1", outcome: "failure" }]);
    expect(combat.setFlag).toHaveBeenCalledTimes(1);
    expect(readFeatureState(fakeCombat()).harmed).toEqual({});
  });
  it("a failing flag write never throws into the action", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const combat = { getFlag: () => null, setFlag: async () => { throw new Error("denied"); } };
    await expect(recordStrikeHarm(combat, "orc", [{ targetId: "a", outcome: "success" }])).resolves.toBeUndefined();
  });
});

describe("oath and course of action", () => {
  it("records the specific token invoked against; null when nothing was", async () => {
    const combat = fakeCombat();
    expect(getOathSwornAgainst(readFeatureState(combat), "champ")).toBeNull();
    await recordOathInvoked(combat, "champ", "Scene.s.Token.orc");
    expect(getOathSwornAgainst(readFeatureState(combat), "champ")).toBe("Scene.s.Token.orc");
    expect(getOathSwornAgainst(withOathSwornAgainst(emptyFeatureState(), "champ", "t"), "other")).toBeNull();
  });
  it("course of action is never guessed true", () => {
    expect(getCourseOfAction(emptyFeatureState(), "c")).toBe(false);
    expect(getCourseOfAction(withCourseOfAction(emptyFeatureState(), "c", { active: true, source: "mercenary-motivation" }), "c")).toBe(true);
    expect(getCourseOfAction(withCourseOfAction(emptyFeatureState(), "c", { active: false }), "c")).toBe(false);
  });
});

describe("rule-derived reads", () => {
  const slayer = (selection) => ({
    slug: "oath-of-the-slayer",
    flags: { system: { rulesSelections: {} } },
    system: { rules: [{ key: "RollOption", option: "oath-of-the-slayer", selection }] },
  });
  it("chosenOathTraits reads the Slayer/Defender selection from the rule or the flag", () => {
    expect(chosenOathTraits({ itemTypes: { feat: [slayer("undead")] } })).toEqual(["undead"]);
    const defender = { slug: "oath-of-the-defender", flags: { system: { rulesSelections: { oathOfTheDefender: "fiend" } } }, system: { rules: [] } };
    expect(chosenOathTraits({ itemTypes: { feat: [defender] } })).toEqual(["fiend"]);
    expect(chosenOathTraits({ itemTypes: { feat: [slayer(null)] } })).toEqual([]);
  });
  it("bonusDamageTypesFor reads damage a rule adds to <weapon>-damage (the spectral dagger's spirit)", () => {
    const feat = { system: { rules: [
      { key: "FlatModifier", damageType: "spirit", selector: "spectral-dagger-damage", value: 1 },
      { key: "DamageDice", damageType: "fire", selector: ["other-damage"] },
    ] } };
    expect(bonusDamageTypesFor({ items: [feat] }, "spectral-dagger")).toEqual(["spirit"]);
    expect(bonusDamageTypesFor({ items: [feat] }, null)).toEqual([]);
  });
});

describe("buildFeatureContext.isSwornAgainst", () => {
  const orc = { id: "orc", tokenUuid: "T.orc", actor: { system: { traits: { value: ["orc"] } } } };
  const lich = { id: "lich", tokenUuid: "T.lich", actor: { system: { traits: { value: ["undead"] } } } };
  const champ = (feats) => ({ id: "champ", actor: { itemTypes: { feat: feats } } });
  const avenger = { slug: "oath-of-the-avenger", system: { rules: [] } };

  it("a recorded invocation matches only that exact creature", () => {
    const state = withOathSwornAgainst(emptyFeatureState(), "champ", "T.orc");
    const ctx = buildFeatureContext({ state, combatant: champ([]) });
    expect(ctx.isSwornAgainst(orc)).toBe(true);
    expect(ctx.isSwornAgainst(lich)).toBe(false);
  });
  it("Oath of the Slayer's chosen kind sworn-against by trait", () => {
    const slayer = { slug: "oath-of-the-slayer", flags: { system: { rulesSelections: { oathOfTheSlayer: "undead" } } }, system: { rules: [] } };
    const ctx = buildFeatureContext({ state: emptyFeatureState(), combatant: champ([slayer]) });
    expect(ctx.isSwornAgainst(lich)).toBe(true);
    expect(ctx.isSwornAgainst(orc)).toBe(false);
  });
  it("Oath of the Avenger: only a creature that harmed one of the champion's allies", () => {
    const state = withHarm(emptyFeatureState(), "orc", "ally1");
    const ctx = buildFeatureContext({ state, combatant: champ([avenger]), allyIds: new Set(["ally1"]) });
    expect(ctx.isSwornAgainst(orc)).toBe(true);
    expect(ctx.isSwornAgainst(lich)).toBe(false);
  });
  it("a champion without an invocation oath is not sworn against a creature that merely harmed an ally", () => {
    const state = withHarm(emptyFeatureState(), "orc", "ally1");
    const ctx = buildFeatureContext({ state, combatant: champ([]), allyIds: new Set(["ally1"]) });
    expect(ctx.isSwornAgainst(orc)).toBe(false);
  });
});

describe("Spellstrike charge (#1389)", () => {
  it("round-trips per combatant; an unrecorded combatant is charged only once the combat has started", () => {
    let s = withSpellstrike(emptyFeatureState(), "magus", { charged: false });
    s = withSpellstrike(s, "other", { charged: true });
    expect(s.spellstrike).toEqual({ magus: { charged: false }, other: { charged: true } });
    expect(getSpellstrikeCharged(s, "magus", true)).toBe(false);
    expect(getSpellstrikeCharged(s, "other", false)).toBe(true);
    expect(getSpellstrikeCharged(s, "fresh", true)).toBe(true);
    expect(getSpellstrikeCharged(s, "fresh", false)).toBe(false);
    expect(getSpellstrikeCharged(null, "fresh")).toBe(false);
    expect(emptyFeatureState().spellstrike).toEqual({});
  });
  it("recordSpellstrikeCharge writes on the combat flag, keeps other state, and a new combat starts charged again", async () => {
    const combat = { ...fakeCombat(withHarm(emptyFeatureState(), "orc", "a1")), started: true };
    expect(isSpellstrikeCharged(combat, "magus")).toBe(true);
    await recordSpellstrikeCharge(combat, "magus", false);
    expect(isSpellstrikeCharged(combat, "magus")).toBe(false);
    expect(readFeatureState(combat).harmed.orc).toEqual(["a1"]);
    await recordSpellstrikeCharge(combat, "magus", true);
    expect(isSpellstrikeCharged(combat, "magus")).toBe(true);
    const second = { ...fakeCombat(), started: true };
    expect(isSpellstrikeCharged(second, "magus")).toBe(true);
    expect(isSpellstrikeCharged({ ...fakeCombat(), started: false }, "magus")).toBe(false);
    expect(isSpellstrikeCharged(null, "magus")).toBe(false);
  });
  it("a failing flag write never throws", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const combat = { getFlag: () => null, setFlag: async () => { throw new Error("denied"); } };
    await expect(recordSpellstrikeCharge(combat, "magus", false)).resolves.toBeUndefined();
  });
  it("buildFeatureContext carries the charge and the last Spellstrike", () => {
    const spellstrike = { hit: true, spellRank: 2, fromSlot: true, damageTypes: ["fire"] };
    const ctx = buildFeatureContext({
      state: withSpellstrike(emptyFeatureState(), "magus", { charged: false }),
      combatant: { id: "magus" }, lastAction: { type: "spellstrike", spellstrike }, combatStarted: true,
    });
    expect(ctx.spellstrikeCharged).toBe(false);
    expect(ctx.lastSpellstrike).toEqual(spellstrike);
    const fresh = buildFeatureContext({ state: emptyFeatureState(), combatant: { id: "magus" }, lastAction: null, combatStarted: true });
    expect(fresh.spellstrikeCharged).toBe(true);
    expect(fresh.lastSpellstrike).toBeNull();
    expect(buildFeatureContext({ state: emptyFeatureState(), combatant: { id: "magus" } }).spellstrikeCharged).toBe(false);
  });
});

describe("buildFeatureContext.firearms (#1390)", () => {
  const pistol = {
    id: "w1", slug: "flintlock-pistol", type: "weapon", handsHeld: 1, isRanged: true,
    system: { group: "firearm", range: 40, ammo: { baseType: "rounds-flintlock-pistol", builtIn: false, capacity: 1 }, reload: { value: "1" }, usage: { value: "held-in-one-hand" }, equipped: { carryType: "held", handsHeld: 1 }, traits: { value: [] } },
    subitems: [{ id: "a1", type: "ammo", quantity: 1, isMagazine: false, system: { uses: { value: 1, max: 1 } } }],
  };
  const sheathed = { ...pistol, id: "w2", handsHeld: 0, system: { ...pistol.system, equipped: { carryType: "worn" } } };
  const combatantOf = (weapons) => ({ id: "gs", actor: { itemTypes: { feat: [], weapon: weapons }, items: weapons } });

  it("returns the wielded weapons and whether each is loaded", () => {
    const ctx = buildFeatureContext({ state: emptyFeatureState(), combatant: combatantOf([pistol, sheathed]) });
    expect(ctx.firearms.wielded).toEqual([expect.objectContaining({ id: "w1", slug: "flintlock-pistol", group: "firearm", loaded: true, hands: 1 })]);
  });
  it("an unloaded weapon is wielded but not loaded; an actor with nothing wielded has none", () => {
    const empty = { ...pistol, subitems: [] };
    expect(buildFeatureContext({ state: emptyFeatureState(), combatant: combatantOf([empty]) }).firearms.wielded[0].loaded).toBe(false);
    expect(buildFeatureContext({ state: emptyFeatureState(), combatant: combatantOf([sheathed]) }).firearms).toEqual({ wielded: [] });
    expect(buildFeatureContext({ state: emptyFeatureState(), combatant: { id: "x", actor: null } }).firearms).toEqual({ wielded: [] });
  });
});
