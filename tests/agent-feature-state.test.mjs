import { describe, it, expect, vi } from "vitest";
import {
  buildFeatureContext, bonusDamageTypesFor, chosenOathTraits, emptyFeatureState, getCourseOfAction, getOathSwornAgainst,
  hasHarmedAnyOf, readFeatureState, recordOathInvoked, recordStrikeHarm, withCourseOfAction, withHarm, withOathSwornAgainst,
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
