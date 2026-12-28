import { existsSync, readFileSync } from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import {
  ARCHETYPE_MYTHIC_ALLOWLIST,
  FEAT_ALLOWLIST,
  MYTHIC_FEAT_META,
  mythicFeatMeta,
  FEAT_STATE_META,
  featStateMeta,
  parseMythicSpend,
  mythicSpendLevels,
} from "../scripts/feat-action-allowlist.mjs";
import { parseTargetedFeat, explainTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { FEAT_ACTION_OVERRIDES } from "../scripts/feat-action-overrides.mjs";
import { buildFeatVocabulary, initAgentTurnState } from "../scripts/agent-candidates.mjs";

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/archetype-mythic-feat-audit.json", import.meta.url), "utf8"));

function feat({ slug, traits, description }) {
  return {
    type: "feat",
    slug,
    name: slug,
    system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: traits }, frequency: null, selfEffect: null, description: { value: description } },
  };
}
const STRIKE_TEXT = "<p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>";

describe("ARCHETYPE_MYTHIC_ALLOWLIST (#998)", () => {
  it("every allowlisted slug is classified parses in the audit fixture (an empty allowlist is valid)", () => {
    for (const slug of ARCHETYPE_MYTHIC_ALLOWLIST) {
      expect(AUDIT.entries.find((r) => r.slug === slug)?.outcome).toBe("parses");
    }
  });
});

describe("parseTargetedFeat, allowlist widening (#998)", () => {
  afterEach(() => ARCHETYPE_MYTHIC_ALLOWLIST.delete("test-archetype-strike"));

  it("accepts an allowlisted archetype-trait feat even though archetype is not a class trait", () => {
    const item = feat({ slug: "test-archetype-strike", traits: ["archetype"], description: STRIKE_TEXT });
    expect(parseTargetedFeat(item)).toBeNull();
    ARCHETYPE_MYTHIC_ALLOWLIST.add("test-archetype-strike");
    expect(parseTargetedFeat(item)?.shape).toBe("strikePlus");
  });

  it("still rejects a non-allowlisted archetype feat", () => {
    const item = feat({ slug: "other-archetype-strike", traits: ["archetype"], description: STRIKE_TEXT });
    expect(explainTargetedFeat(item).reason).toBe("outside the first-slice classes");
  });

  it("an allowlisted feat that spends Mythic Points is not offered without mythicCost metadata (#1117 gate), but a mythic-trait feat that spends none is", () => {
    ARCHETYPE_MYTHIC_ALLOWLIST.add("test-archetype-strike");
    const spends = feat({ slug: "test-archetype-strike", traits: ["mythic"], description: "<p>Spend a Mythic Point. " + STRIKE_TEXT.slice(3) });
    expect(explainTargetedFeat(spends).reason).toBe("spends Mythic Points");
    expect(parseTargetedFeat(feat({ slug: "test-archetype-strike", traits: ["mythic"], description: STRIKE_TEXT }))?.shape).toBe("strikePlus");
  });

  it("still enforces #947's other gates (requirements, frequency) on an allowlisted feat", () => {
    ARCHETYPE_MYTHIC_ALLOWLIST.add("test-archetype-strike");
    const req = feat({ slug: "test-archetype-strike", traits: ["archetype"], description: "<p><strong>Requirements</strong> You are in a stance</p><hr />" + STRIKE_TEXT });
    expect(parseTargetedFeat(req)).toBeNull();
  });

  it("unchanged for a class-trait feat", () => {
    expect(parseTargetedFeat(feat({ slug: "ordinary", traits: ["fighter"], description: STRIKE_TEXT }))?.shape).toBe("strikePlus");
  });
});

const GROUP_FIXTURES = {
  kineticist: "kineticist-feat-audit.json",
  caster: "caster-feat-audit.json",
  ancestrySkill: "ancestry-skill-feat-audit.json",
  magusGunslinger: "magus-gunslinger-feat-audit.json", // #997
};

describe("FEAT_ALLOWLIST (#999)", () => {
  it.each(Object.keys(GROUP_FIXTURES))("every %s slug is classified parses in its own group's fixture (an empty allowlist is valid)", (group) => {
    const audit = JSON.parse(readFileSync(new URL(`./fixtures/${GROUP_FIXTURES[group]}`, import.meta.url), "utf8"));
    for (const slug of FEAT_ALLOWLIST[group]) {
      // #1120: a slug with reviewed state metadata is classified parses-with-state /
      // parses-with-modification; every other slug is still plain `parses`.
      const outcome = audit.entries.find((r) => r.slug === slug)?.outcome;
      if (featStateMeta(slug)) expect(["parses-with-state", "parses-with-modification"]).toContain(outcome);
      else expect(outcome).toBe("parses");
    }
  });
});

describe("state metadata (#1120)", () => {
  const IMPULSE = "<p><strong>Requirements</strong> Your kinetic aura is active.</p><hr />" + STRIKE_TEXT;
  afterEach(() => {
    FEAT_ALLOWLIST.kineticist.delete("test-impulse");
    delete FEAT_STATE_META["test-impulse"];
  });
  const impulse = (description = IMPULSE) => feat({ slug: "test-impulse", traits: ["kineticist", "impulse", "fire"], description });

  const DIZZYING = {
    kind: "addRider",
    appliesTo: { save: "will", singleTarget: true },
    onFailure: { slug: "stupefied", value: 2, durationRounds: 1 },
    onCriticalFailure: { slug: "stupefied", value: 3, durationRounds: 1 },
  };
  const REACH = { kind: "extendRange", feet: 30, touchFeet: 30, appliesTo: { hasRange: true } };
  // The real item, read from the pf2e data checkout (the pack is the truth, #1668).
  const REACH_FILE = `${process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`}/feats/class/shared-class-feats/level-1/reach-spell.json`;
  const reachItem = (over = {}) => {
    const doc = JSON.parse(readFileSync(REACH_FILE, "utf8"));
    const sys = doc.system;
    return { type: "feat", slug: sys.slug ?? "reach-spell", name: doc.name, system: { actionType: sys.actionType, actions: sys.actions, traits: { value: sys.traits.value }, frequency: sys.frequency ?? null, selfEffect: null, description: { value: over.description ?? sys.description.value } } };
  };

  it("ships the owner-approved Dizzying Spell (#1120), Reach Spell (#1856) and Elemental Transformation (#1857): no kinetic impulse, nothing else", () => {
    expect(Object.keys(FEAT_STATE_META).sort()).toEqual(["chaotic-spell", "clear-as-air", "dizzying-spell", "elemental-transformation", "energy-ablation", "fresh-produce", "reach-spell", "split-hex", "split-shot", "walk-through-the-conflagration"]);
    expect(FEAT_STATE_META["dizzying-spell"]).toEqual({ modification: DIZZYING });
    expect(FEAT_STATE_META["reach-spell"]).toEqual({ modification: REACH });
    expect(featStateMeta("reach-spell")).toEqual({ modification: REACH });
    expect([...FEAT_ALLOWLIST.kineticist]).toEqual(["elemental-transformation", "clear-as-air", "fresh-produce", "walk-through-the-conflagration"]); // #1857 Elemental Transformation; #2167 Clear as Air #2170 Fresh Produce and #2168 Walk Through the Conflagration, the modelled impulses
    expect([...FEAT_ALLOWLIST.caster].sort()).toEqual(["chaotic-spell", "dizzying-spell", "energy-ablation", "reach-spell", "split-hex", "split-shot"]);
  });
  it("the real Dizzying Spell text from the pf2e pack parses to the spellshape descriptor", () => {
    const fx = JSON.parse(readFileSync("tests/fixtures/caster-feat-audit.json", "utf8"));
    const row = fx.entries.find((r) => r.slug === "dizzying-spell");
    const item = { type: "feat", slug: row.slug, name: row.name, system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: row.traits }, frequency: null, selfEffect: null, description: { value: row.description } } };
    expect(parseTargetedFeat(item)).toMatchObject({ shape: "spellshape", cost: 1, params: { modification: DIZZYING } });
  });
  it.skipIf(!existsSync(REACH_FILE))("the real Reach Spell item from the pf2e pack parses to the spellshape descriptor with the reviewed extendRange", () => {
    expect(parseTargetedFeat(reachItem())).toMatchObject({ shape: "spellshape", cost: 1, params: { modification: REACH } });
  });
  it.skipIf(!existsSync(REACH_FILE))("a changed Reach Spell text disables the entry (the text is the pin)", () => {
    const real = reachItem().system.description.value;
    for (const drifted of [real.replace("30 feet", "60 feet"), real.replace("range of touch, you extend its range to 30 feet", "range of touch, you extend its range to 15 feet"), real + "<p>The spell gains the nonlethal trait.</p>"]) {
      expect(explainTargetedFeat(reachItem({ description: drifted })).reason).toBe("spellshape metadata disagrees with the feat text");
    }
  });
  it.skipIf(!existsSync(REACH_FILE))("Reach Spell is offered to a caster with no record pending, not while one is, and again once it is spent", () => {
    const d = parseTargetedFeat(reachItem());
    const entry = { itemId: "r1", slug: "reach-spell", name: "Reach Spell", cost: d.cost, traits: [], modification: d.params.modification, effectSummary: "your next spell gains +30 ft range" };
    const offered = (turnState) => buildFeatVocabulary({ spellshapeEntries: [entry], turnState }).some((v) => v.kind === "spellshape" && v.slug === "reach-spell");
    expect(offered(initAgentTurnState())).toBe(true);
    expect(offered({ ...initAgentTurnState(), pendingSpellshape: { slug: "reach-spell", modification: REACH, setAtAction: 1 } })).toBe(false);
    expect(offered({ ...initAgentTurnState(), pendingSpellshape: null })).toBe(true); // no frequency in the text: usable again after the cast spent the record
  });
  it("an impulse with a state Requirements line is excluded without metadata, offered with it (predicates attached)", () => {
    FEAT_ALLOWLIST.kineticist.add("test-impulse");
    expect(parseTargetedFeat(impulse())).toBeNull();
    FEAT_STATE_META["test-impulse"] = { requires: [{ type: "auraActive" }] };
    expect(parseTargetedFeat(impulse())).toMatchObject({ shape: "strikePlus", requires: [{ type: "auraActive" }] });
  });
  it("a predicate outside the closed set stays excluded with its reason", () => {
    FEAT_ALLOWLIST.kineticist.add("test-impulse");
    FEAT_STATE_META["test-impulse"] = { requires: [{ type: "auraActive" }] };
    const other = IMPULSE.replace("Your kinetic aura is active.", "You are standing on a ledge.");
    expect(explainTargetedFeat(impulse(other)).reason).toBe("requirement outside the closed set");
  });
  it("drifted text disables the slug: a predicate the text no longer states, or new state text in the effect", () => {
    FEAT_ALLOWLIST.kineticist.add("test-impulse");
    FEAT_STATE_META["test-impulse"] = { requires: [{ type: "auraActive" }, { type: "elementIs", element: "fire" }] };
    expect(explainTargetedFeat(impulse()).descriptor).not.toBeNull(); // declared is a superset of what the text states
    FEAT_STATE_META["test-impulse"] = { requires: [{ type: "elementIs", element: "fire" }] };
    expect(explainTargetedFeat(impulse()).reason).toBe("state metadata disagrees with the feat text"); // text states auraActive, undeclared
    FEAT_STATE_META["test-impulse"] = { requires: [{ type: "auraActive" }] };
    const drifted = IMPULSE.replace("Make a melee Strike.", "Make a melee Strike using your kinetic aura.");
    expect(explainTargetedFeat(impulse(drifted)).reason).toBe("state metadata disagrees with the feat text");
  });
  it("metadata alone (slug not allowlisted) never offers a feat", () => {
    FEAT_STATE_META["test-impulse"] = { requires: [{ type: "auraActive" }] };
    expect(parseTargetedFeat(impulse())).toBeNull();
  });
});

describe("parseTargetedFeat, second gate widening (#999)", () => {
  afterEach(() => {
    FEAT_ALLOWLIST.caster.delete("test-caster-strike");
    ARCHETYPE_MYTHIC_ALLOWLIST.delete("test-archetype-strike");
  });

  it("accepts a FEAT_ALLOWLIST slug that is neither a class-trait feat nor an ARCHETYPE_MYTHIC_ALLOWLIST slug", () => {
    const item = feat({ slug: "test-caster-strike", traits: ["wizard"], description: STRIKE_TEXT });
    expect(parseTargetedFeat(item)).toBeNull();
    FEAT_ALLOWLIST.caster.add("test-caster-strike");
    expect(parseTargetedFeat(item)?.shape).toBe("strikePlus");
  });

  it("neither allowlist admits the other's slugs", () => {
    FEAT_ALLOWLIST.caster.add("test-caster-strike");
    ARCHETYPE_MYTHIC_ALLOWLIST.add("test-archetype-strike");
    expect(parseTargetedFeat(feat({ slug: "test-caster-strike", traits: ["wizard"], description: STRIKE_TEXT }))?.shape).toBe("strikePlus");
    expect(parseTargetedFeat(feat({ slug: "test-archetype-strike", traits: ["archetype"], description: STRIKE_TEXT }))?.shape).toBe("strikePlus");
    FEAT_ALLOWLIST.caster.delete("test-caster-strike");
    expect(parseTargetedFeat(feat({ slug: "test-caster-strike", traits: ["wizard"], description: STRIKE_TEXT }))).toBeNull();
    expect(parseTargetedFeat(feat({ slug: "test-archetype-strike", traits: ["archetype"], description: STRIKE_TEXT }))?.shape).toBe("strikePlus");
  });

  it("still rejects a non-allowlisted, non-class-trait feat and keeps #947's other gates on an allowlisted one", () => {
    expect(explainTargetedFeat(feat({ slug: "other", traits: ["wizard"], description: STRIKE_TEXT })).reason).toBe("outside the first-slice classes");
    FEAT_ALLOWLIST.caster.add("test-caster-strike");
    const req = feat({ slug: "test-caster-strike", traits: ["wizard"], description: "<p><strong>Requirements</strong> You are in a stance</p><hr />" + STRIKE_TEXT });
    expect(parseTargetedFeat(req)).toBeNull();
  });
});

describe("point-spending metadata (#1117)", () => {
  afterEach(() => {
    ARCHETYPE_MYTHIC_ALLOWLIST.delete("test-mythic-strike");
    delete MYTHIC_FEAT_META["test-mythic-strike"];
  });
  const SPEND = "<p>Spend a Mythic Point. " + STRIKE_TEXT.slice(3);

  it("ships with no point-spending slug approved: the allowlist and its metadata are empty", () => {
    expect([...ARCHETYPE_MYTHIC_ALLOWLIST]).toEqual([]);
    expect(MYTHIC_FEAT_META).toEqual({});
  });

  it("every allowlisted slug that spends Mythic Points carries a numeric mythicCost, and every meta slug is allowlisted and parses", () => {
    for (const slug of ARCHETYPE_MYTHIC_ALLOWLIST) {
      const row = AUDIT.entries.find((r) => r.slug === slug);
      if (row?.spendsMythicPoints) expect(mythicFeatMeta(slug)?.mythicCost).toBeGreaterThanOrEqual(1);
    }
    for (const slug of Object.keys(MYTHIC_FEAT_META)) {
      expect(ARCHETYPE_MYTHIC_ALLOWLIST.has(slug)).toBe(true);
      expect(AUDIT.entries.find((r) => r.slug === slug)?.outcome).toBe("parses");
    }
  });

  it("a point-referencing feat is offered only when allowlisted WITH mythicCost metadata", () => {
    const item = feat({ slug: "test-mythic-strike", traits: ["mythic"], description: SPEND });
    ARCHETYPE_MYTHIC_ALLOWLIST.add("test-mythic-strike");
    expect(explainTargetedFeat(item).reason).toBe("spends Mythic Points");
    MYTHIC_FEAT_META["test-mythic-strike"] = { mythicCost: 1 };
    const d = parseTargetedFeat(item);
    expect(d?.shape).toBe("strikePlus");
    expect(d.mythic).toEqual({ mythicCost: 1 });
    delete MYTHIC_FEAT_META["test-mythic-strike"];
    expect(explainTargetedFeat(item).reason).toBe("spends Mythic Points");
  });

  it("metadata alone (slug not allowlisted) never offers a feat", () => {
    MYTHIC_FEAT_META["test-mythic-strike"] = { mythicCost: 1 };
    const item = feat({ slug: "test-mythic-strike", traits: ["mythic"], description: SPEND });
    expect(parseTargetedFeat(item)).toBeNull();
  });

  it("an allowlisted+meta feat whose text references points beyond its cost phrases is rejected (all-or-nothing)", () => {
    ARCHETYPE_MYTHIC_ALLOWLIST.add("test-mythic-strike");
    MYTHIC_FEAT_META["test-mythic-strike"] = { mythicCost: 1 };
    const item = feat({ slug: "test-mythic-strike", traits: ["mythic"], description: SPEND + "<p>If you have no Mythic Points remaining you are fatigued.</p>" });
    expect(parseTargetedFeat(item)).toBeNull();
  });

  it("regression: a non-mythic feat has no mythic descriptor field", () => {
    expect(parseTargetedFeat(feat({ slug: "ordinary", traits: ["fighter"], description: STRIKE_TEXT }))).not.toHaveProperty("mythic");
  });
});

describe("parseMythicSpend (#1117)", () => {
  it("reads a base cost from the two closed phrases", () => {
    expect(parseMythicSpend("<p>Spend a Mythic Point. Make a Strike.</p>")).toEqual({ mythicCost: 1 });
    expect(parseMythicSpend("<p>Spend 1 Mythic Point.</p><p>Make a Strike.</p>")).toEqual({ mythicCost: 1 });
  });

  it("reads 'spend one or more additional Mythic Points' with its weapon-die effect as extraSpend", () => {
    expect(
      parseMythicSpend(
        "<p>Spend a Mythic Point. Make a Strike. You can spend one or more additional Mythic Points, each adds one extra die of weapon damage.</p>",
      ),
    ).toEqual({ mythicCost: 1, extraSpend: { max: 2, per: "weaponDamageDie" } });
  });

  it("is null for anything the closed phrases do not fully consume", () => {
    expect(parseMythicSpend("<p>Make a Strike.</p>")).toBeNull();
    expect(parseMythicSpend("<p>Spend a Mythic Point, and choose one opponent.</p>")).toBeNull();
    expect(parseMythicSpend("<p>You expend 1 Mythic Point and survive.</p>")).toBeNull();
    expect(parseMythicSpend("<p>Spend a Mythic Point. If you have no Mythic Points remaining you are fatigued.</p>")).toBeNull();
    expect(parseMythicSpend("<p>Spend a Mythic Point. Spend a Mythic Point.</p>")).toBeNull();
    expect(parseMythicSpend("<p>Spend a Mythic Point. You can spend one or more additional Mythic Points to make it louder.</p>")).toBeNull();
    expect(parseMythicSpend("")).toBeNull();
    expect(parseMythicSpend(null)).toBeNull();
  });
});

describe("mythicSpendLevels (#1117)", () => {
  const meta = { mythicCost: 1, extraSpend: { max: 2, per: "weaponDamageDie" } };
  it("lists one level per affordable spend from mythicCost to min(points, cost + extra.max)", () => {
    expect(mythicSpendLevels({ meta, points: 3 })).toEqual([1, 2, 3]);
    expect(mythicSpendLevels({ meta, points: 2 })).toEqual([1, 2]);
    expect(mythicSpendLevels({ meta, points: 1 })).toEqual([1]);
    expect(mythicSpendLevels({ meta: { mythicCost: 2, extraSpend: { max: 1, per: "weaponDamageDie" } }, points: 3 })).toEqual([2, 3]);
  });
  it("is empty when unaffordable, without meta, or at zero points; extra is dropped when not allowed", () => {
    expect(mythicSpendLevels({ meta: { mythicCost: 2 }, points: 1 })).toEqual([]);
    expect(mythicSpendLevels({ meta: { mythicCost: 1 }, points: 0 })).toEqual([]);
    expect(mythicSpendLevels({ meta: null, points: 3 })).toEqual([]);
    expect(mythicSpendLevels({ meta: { mythicCost: 1 }, points: 3 })).toEqual([1]);
    expect(mythicSpendLevels({ meta, points: 3, extraAllowed: false })).toEqual([1]);
  });
});

describe("overrides and the allowlist (#1118)", () => {
  afterEach(() => FEAT_ACTION_OVERRIDES.delete("test-override-feat"));

  it("an override is itself approval: offered without an allowlist entry, and the allowlist stays parses-only", () => {
    const item = feat({ slug: "test-override-feat", traits: ["archetype"], description: "<p>Do something unusual to a foe.</p>" });
    expect(explainTargetedFeat(item).reason).toBe("outside the first-slice classes");
    FEAT_ACTION_OVERRIDES.set("test-override-feat", { shape: "sequence", params: { steps: [{ kind: "strike", onHit: [] }] }, verifiedText: ["Do something unusual"], reviewer: "fixture" });
    expect(ARCHETYPE_MYTHIC_ALLOWLIST.has("test-override-feat")).toBe(false);
    expect(explainTargetedFeat(item).descriptor?.source).toBe("override");
  });

  it("no allowlisted slug is an override slug (the allowlist lists shape-parsed feats only)", () => {
    for (const slug of FEAT_ACTION_OVERRIDES.keys()) expect(ARCHETYPE_MYTHIC_ALLOWLIST.has(slug)).toBe(false);
  });
});
