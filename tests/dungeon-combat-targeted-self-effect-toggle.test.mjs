import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeTargetedSelfEffectVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { toggleBeneficiaryHolds, MARKED_TOGGLE_EFFECTS } from "../scripts/marked-toggle-effects.mjs";

// #1046: offer gating for toggleable marked effects (Harsh Judgement,
// Nothing Personal), real pf2e 8.5.0 data.
const POPULATION = JSON.parse(
  readFileSync(new URL("./fixtures/marked-target-population.json", import.meta.url), "utf8"),
).entries;

function realItem(slug) {
  const e = POPULATION.find((p) => p.slug === slug);
  return {
    id: `${slug}-id`, slug, name: e.name, uuid: `Actor.atk.Item.${slug}-id`,
    system: {
      actionType: { value: e.actionType }, actions: { value: e.actions },
      selfEffect: { uuid: e.selfEffectUuid }, frequency: e.frequency ? { ...e.frequency, value: 1 } : null,
      traits: { value: e.traits }, rules: [], description: { value: e.description },
    },
    flags: { pf2e: { rulesSelections: {} } },
  };
}
const strike = (ready = true) => ({ type: "strike", ready, label: "Rapier", item: { slug: "rapier", type: "weapon", system: { range: null, traits: { value: [] } } } });
const featActor = (feat, strikes = [strike()]) => ({
  type: "character",
  itemTypes: { action: [], feat, effect: [] },
  getActiveTokens: () => [{}],
  system: { actions: strikes },
  conditions: [],
});
const opp = (over = {}) => ({
  id: "opp1", name: "Goblin", hasLineOfSight: true, tokenUuid: "Scene.s.Token.opp1", distanceFeet: 25,
  actor: { system: { traits: { value: ["goblin"] } } }, ...over,
});
const planCtx = () => ({ courseOfActionActive: true });

beforeEach(() => {
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const e = POPULATION.find((p) => p.selfEffectUuid === uuid);
    if (!e) return null;
    const rules = e.effect.rules;
    return { slug: e.effect.slug, system: { rules }, toObject: () => ({ name: e.effect.slug, type: "effect", system: { slug: e.effect.slug, rules: structuredClone(rules), duration: e.effect.duration } }) };
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("toggleBeneficiaryHolds", () => {
  const hj = MARKED_TOGGLE_EFFECTS["effect-harsh-judgement"];
  const np = MARKED_TOGGLE_EFFECTS["effect-nothing-personal"];
  it("demoralize: 30 ft, sight, not immune", () => {
    expect(toggleBeneficiaryHolds(hj, opp(), {})).toBe(true);
    expect(toggleBeneficiaryHolds(hj, opp({ distanceFeet: 30 }), {})).toBe(true);
    expect(toggleBeneficiaryHolds(hj, opp({ distanceFeet: 40 }), {})).toBe(false);
    expect(toggleBeneficiaryHolds(hj, opp({ hasLineOfSight: false }), {})).toBe(false);
    expect(toggleBeneficiaryHolds(hj, opp({ demoralizeImmune: true }), {})).toBe(false);
  });
  it("strike: ready strike and sight", () => {
    expect(toggleBeneficiaryHolds(np, opp(), { hasReadyStrike: true })).toBe(true);
    expect(toggleBeneficiaryHolds(np, opp(), { hasReadyStrike: false })).toBe(false);
    expect(toggleBeneficiaryHolds(np, opp({ hasLineOfSight: false }), { hasReadyStrike: true })).toBe(false);
  });
  it("unknown beneficiary or no entry -> false", () => {
    expect(toggleBeneficiaryHolds({ beneficiary: "x" }, opp(), {})).toBe(false);
    expect(toggleBeneficiaryHolds(null, opp(), {})).toBe(false);
  });
});

describe("computeTargetedSelfEffectVocabularyEntries: toggleable marked effects (#1046)", () => {
  const hjActor = () => featActor([realItem("harsh-judgement")]);

  it("Harsh Judgement is offered within 30 ft with sight, noting the standing Seek penalty", async () => {
    const entries = await computeTargetedSelfEffectVocabularyEntries(hjActor(), [opp()], 3);
    expect(entries).toHaveLength(1);
    expect(entries[0].slug).toBe("harsh-judgement");
    expect(entries[0].effectSummary).toContain("-1 to every Seek");
  });

  it("Harsh Judgement is not offered at 40 ft, without line of sight, or against a Demoralize-immune target", async () => {
    for (const o of [opp({ distanceFeet: 40 }), opp({ hasLineOfSight: false }), opp({ demoralizeImmune: true })]) {
      expect(await computeTargetedSelfEffectVocabularyEntries(hjActor(), [o], 3)).toEqual([]);
    }
  });

  it("Nothing Personal is offered with a ready Strike and not without one", async () => {
    const withStrike = featActor([realItem("nothing-personal")]);
    expect(await computeTargetedSelfEffectVocabularyEntries(withStrike, [opp()], 3, planCtx())).toHaveLength(1);
    const none = featActor([realItem("nothing-personal")], []);
    expect(await computeTargetedSelfEffectVocabularyEntries(none, [opp()], 3, planCtx())).toEqual([]);
    const unready = featActor([realItem("nothing-personal")], [strike(false)]);
    expect(await computeTargetedSelfEffectVocabularyEntries(unready, [opp()], 3, planCtx())).toEqual([]);
  });

  it("ordinary marked effects (Smite) carry no penalty note and are unaffected", async () => {
    const [entry] = await computeTargetedSelfEffectVocabularyEntries(featActor([realItem("smite")]), [opp()], 3);
    expect(entry.effectSummary).not.toContain("[");
  });
});
