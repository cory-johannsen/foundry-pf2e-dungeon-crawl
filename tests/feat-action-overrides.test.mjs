import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  FEAT_ACTION_OVERRIDES,
  MIN_OVERRIDE_ENTRIES,
  findFeatActionOverride,
  overrideAuditRows,
} from "../scripts/feat-action-overrides.mjs";
import { validateSequence, runSequence } from "../scripts/feat-action-sequences.mjs";
import { ARCHETYPE_MYTHIC_ALLOWLIST } from "../scripts/feat-action-allowlist.mjs";
import { explainTargetedFeat, parseTargetedFeat } from "../scripts/feat-action-shapes.mjs";
import { classifyEntry, asItem } from "../tools/audit-archetype-feats.mjs";
import { SCOUTS_CHARGE_PARAMS, IMPRISON_FOE_PARAMS } from "./fixtures/sequence-fixture-entries.mjs";

// #1118: the override table's machinery -- load validation, verifiedText
// pinning against the item's compendium text, precedence, the golden-file
// ratchet. The SHIPPED table is empty until the owner approves a list; the
// machinery is tested with FIXTURE entries built from the real compendium
// texts in the #998 audit fixture.

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/archetype-mythic-feat-audit.json", import.meta.url), "utf8"));
const GOLDEN = JSON.parse(readFileSync(new URL("./fixtures/feat-action-override-audit.json", import.meta.url), "utf8"));
const auditRow = (slug) => AUDIT.entries.find((e) => e.slug === slug);
const itemOf = (slug) => asItem(auditRow(slug));

const SCOUT_PIN = ["Choose one enemy. Stride, Feint against that opponent, and then make a Strike against it."];
const IMPRISON_PIN = [
  "Your last action dealt damage to a creature.",
  "Spend 1 Mythic Point to force a creature that you dealt damage to with your last action to attempt a",
  "Critical Success The target is unaffected.",
  "Success The target is Stunned 2.",
];
const fixtureEntry = (params, verifiedText) => ({ shape: "sequence", params, verifiedText, reviewer: "fixture" });
const withEntries = (entries) => {
  for (const [slug, entry] of Object.entries(entries)) FEAT_ACTION_OVERRIDES.set(slug, entry);
};
// The fixture tests run against a table of their own; the shipped entries are
// put back afterwards.
const SHIPPED = new Map(FEAT_ACTION_OVERRIDES);
const CLASS_FEAT_ENTRIES = ["sacred-defense", "furious-finish", "triggerbrand-salvo", "stab-and-blast", "break-them-down", "two-weapon-fusillade", "finish-the-job"]; // #3318; #3163 (their pins to the real pack text: tests/feat-strike-sequence-feats.test.mjs)
beforeEach(() => FEAT_ACTION_OVERRIDES.clear());
afterEach(() => {
  FEAT_ACTION_OVERRIDES.clear();
  for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
});

describe("the shipped table (ratchet)", () => {
  it("ships the owner-approved entries (#1118) plus Coordinated Charge (#1859), and the golden file agrees with it", () => {
    expect([...SHIPPED.keys()].sort()).toEqual(["break-them-down", "coordinated-charge", "finish-the-job", "furious-finish", "imprison-foe", "sacred-defense", "scouts-charge", "stab-and-blast", "triggerbrand-salvo", "two-weapon-fusillade"]);
    expect(MIN_OVERRIDE_ENTRIES).toBe(SHIPPED.size);
    expect(GOLDEN.minEntries).toBe(SHIPPED.size);
    FEAT_ACTION_OVERRIDES.clear();
    for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
    expect(MIN_OVERRIDE_ENTRIES).toBe(GOLDEN.minEntries);
    expect(overrideAuditRows()).toEqual(GOLDEN.entries);
    expect(overrideAuditRows().length).toBeGreaterThanOrEqual(MIN_OVERRIDE_ENTRIES);
  });

  it("every shipped entry is valid, reviewed, pinned to its real item and offered with source override", () => {
    for (const slug of SHIPPED.keys()) expect(ARCHETYPE_MYTHIC_ALLOWLIST.has(slug)).toBe(false);
    for (const [slug, entry] of SHIPPED) {
      expect(validateSequence(entry.params, { slug }).ok).toBe(true);
      expect(entry.reviewer).toBeTruthy();
      // #3318: a class feat (Furious Finish) is not in the archetype/mythic audit fixture; its pin to the real pack text is tested in rage-rounds.test.mjs.
      if (CLASS_FEAT_ENTRIES.includes(slug)) continue;
      const row = auditRow(slug);
      expect(row).toBeTruthy();
      FEAT_ACTION_OVERRIDES.set(slug, entry);
      expect(explainTargetedFeat(asItem(row, true)).descriptor?.source).toBe("override");
      expect(findFeatActionOverride(asItem(row))).toBe(entry);
    }
  });
});

describe("the shipped entries run end to end (mocked deps)", () => {
  const combatant = { id: "atk", name: "Scout" };
  const target = { id: "orc", name: "Orc" };
  const mkDeps = (over = {}) => {
    const calls = [];
    const rec = (n, r) => vi.fn(async (s, ctx) => { calls.push([n, s, ctx]); return typeof r === "function" ? r(s, ctx) : r; });
    return {
      calls,
      stride: rec("stride", { started: true, text: "strides" }),
      skillCheck: rec("skillCheck", { started: true, outcome: "success", text: "Feint" }),
      strike: rec("strike", { started: true, attacks: 1, strikeOutcomes: ["success"], text: "hit" }),
      save: rec("save", { started: true, outcome: "failure", text: "failed" }),
      canSpendMythic: vi.fn(() => true),
      spendMythic: vi.fn(async () => ({ before: 3, after: 2 })),
      gainMythic: vi.fn(async () => ({ before: 2, after: 3 })),
      resolveDC: vi.fn(() => 41),
      applyApproximate: vi.fn(async () => ({ applied: true, note: "removed" })),
      onFirstResolved: vi.fn(async () => {}),
      ...over,
    };
  };
  const go = (slug, deps) => runSequence({ descriptor: SHIPPED.get(slug), combat: {}, combatant, target, deps });

  it("Scout's Charge: Feint follows the rules text (#1860)", async () => {
    const deps = mkDeps();
    const r = await go("scouts-charge", deps);
    expect(deps.calls.map((c) => c[0])).toEqual(["stride", "skillCheck", "strike"]);
    expect(r.performed).toBe(true);
    const feint = SHIPPED.get("scouts-charge").params.steps[1];
    expect(feint).toMatchObject({ action: "feint", skill: "deception", alternateSkill: "stealth", against: "perceptionDC" });
    expect(feint.offGuardAgainst).toEqual({
      criticalSuccess: { on: "target", until: "actorNextTurnEnd" },
      success: { on: "target", until: "nextMeleeOrTurnEnd" },
      criticalFailure: { on: "actor", until: "actorNextTurnEnd" },
    });
    expect(feint.onSuccess).toBeUndefined();
    expect(feint.onCriticalSuccess).toBeUndefined();
    expect(feint.onCriticalFailure).toBeUndefined();
    expect(feint.onFailure ?? []).toEqual([]);
  });

  it.each([["criticalSuccess", false, false], ["success", true, false], ["failure", true, false], ["criticalFailure", true, true]])(
    "Imprison Foe, %s: spend once, DC 41 passed, approximate only on a failure degree",
    async (outcome) => {
      const deps = mkDeps({ save: vi.fn(async (_s, ctx) => ({ started: true, outcome, dc: ctx.dc, text: outcome })) });
      const r = await go("imprison-foe", deps);
      expect(deps.spendMythic).toHaveBeenCalledWith(1);
      expect(deps.save.mock.calls[0][1].dc).toBe(41);
      expect(r.performed).toBe(true);
      const approx = outcome === "failure" || outcome === "criticalFailure";
      expect(deps.applyApproximate).toHaveBeenCalledTimes(approx ? 1 : 0);
      if (approx) {
        const kinds = deps.applyApproximate.mock.calls[0][0].approximate.map((a) => a.kind);
        expect(kinds).toEqual(["removeFromPlay", "gmNote"]);
        expect(deps.applyApproximate.mock.calls[0][0].approximate[0].durationSeconds).toBe(60);
      }
    },
  );

  it("Imprison Foe: the save step sets the 24 h immunity and its degrees follow the real text", () => {
    const save = SHIPPED.get("imprison-foe").params.steps[0];
    expect(save.immuneSeconds).toBe(86400);
    expect(save.degrees.criticalSuccess.none).toBe(true);
    expect(save.degrees.success.conditions).toEqual([{ slug: "stunned", value: 2, durationSeconds: null }]);
    expect(save.degrees.criticalFailure.approximate.some((a) => a.kind === "gmNote" && /stunned for the first round/.test(a.text))).toBe(true);
  });

  it("Imprison Foe: the shipped pin includes the end-of-turn save and the return sentences verbatim (#1855)", () => {
    const pins = SHIPPED.get("imprison-foe").verifiedText;
    expect(pins).toContain("At the end of each of its turns, it can attempt a new Will save to reduce the remaining duration it is imprisoned by 1 round or end it entirely on a critical success.");
    expect(pins).toContain("When the duration ends, the target returns to the space it occupied when it was imprisoned, or to the nearest space if the original is now filled.");
    // and they are really in the compendium text, so the entry stays enabled
    FEAT_ACTION_OVERRIDES.clear();
    for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
    expect(findFeatActionOverride(itemOf("imprison-foe"))).toBe(SHIPPED.get("imprison-foe"));
  });

  it("Imprison Foe: a changed end-of-turn sentence disables the entry (#1855)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const item = itemOf("imprison-foe");
    item.system.description.value = item.system.description.value.replace("At the end of each of its turns", "At the start of each of its turns");
    FEAT_ACTION_OVERRIDES.clear();
    for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
    expect(findFeatActionOverride(item)).toBeNull();
    warn.mockRestore();
  });

  it("Imprison Foe: the failure and critical failure removeFromPlay carry the stored Will save (#1855)", () => {
    const { degrees } = SHIPPED.get("imprison-foe").params.steps[0];
    for (const d of ["failure", "criticalFailure"]) {
      expect(degrees[d].approximate.find((a) => a.kind === "removeFromPlay").save).toEqual({ dc: "stored", turnSave: "will" });
    }
    const note = degrees.criticalFailure.approximate.find((a) => a.kind === "gmNote").text;
    expect(note).toMatch(/stun/i);
    expect(note).toMatch(/no effect|no-op|skipped/i);
  });

  it("Imprison Foe: needs a Mythic Point and a damaging last action", async () => {
    const deps = mkDeps({ canSpendMythic: vi.fn(() => false) });
    expect((await go("imprison-foe", deps)).performed).toBe(false);
    expect(SHIPPED.get("imprison-foe").params.requires).toEqual([{ type: "lastActionDealtDamage", target: "same" }]);
  });
});

describe("Coordinated Charge (#1859)", () => {
  const shipped = () => {
    FEAT_ACTION_OVERRIDES.clear();
    for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
  };

  it("is a Stride then a melee Strike, with no approximate list and no GM-note rider", () => {
    const entry = SHIPPED.get("coordinated-charge");
    expect(entry).toBeTruthy();
    expect(entry.shape).toBe("sequence");
    expect(entry.params).toEqual({
      steps: [
        { kind: "stride", toward: "target", endAdjacent: true },
        { kind: "strike", weaponRequirement: { melee: true }, onHit: [] },
      ],
    });
    expect(JSON.stringify(entry.params)).not.toMatch(/approximate|gmNote/);
    expect(validateSequence(entry.params, { slug: "coordinated-charge" }).ok).toBe(true);
    expect(entry.reviewer).toMatch(/#1859/);
  });

  it("is loaded from the real item, offered as an override with 2 actions", () => {
    shipped();
    const item = itemOf("coordinated-charge");
    expect(findFeatActionOverride(item)).toBe(SHIPPED.get("coordinated-charge"));
    const { descriptor } = explainTargetedFeat(item);
    expect(descriptor).toMatchObject({ source: "override", cost: 2, shape: "sequence" });
    expect(descriptor.params.steps.map((st) => st.kind)).toEqual(["stride", "strike"]);
  });

  it("pins the real sentences verbatim", () => {
    const pins = SHIPPED.get("coordinated-charge").verifiedText;
    expect(pins).toContain("You Stride up to your Speed and make a melee Strike.");
    expect(pins).toContain("If your Strike hits and damages an enemy, each ally within 60 feet who saw you hit can use a reaction to Stride,");
    expect(pins).toContain("but they each must end their Stride closer to the creature you hit than where they started.");
  });

  it("a changed description disables it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    shipped();
    const item = itemOf("coordinated-charge");
    item.system.description.value = item.system.description.value.replace("within 60 feet", "within 30 feet");
    expect(findFeatActionOverride(item)).toBeNull();
    warn.mockRestore();
  });

  it("Fated Duel is not in the table (#2175)", () => {
    expect(SHIPPED.has("fated-duel")).toBe(false);
  });
});

describe("fixture entries over real compendium text", () => {
  it("a pinned entry is found, and explainTargetedFeat returns its descriptor with source override", () => {
    withEntries({ "scouts-charge": fixtureEntry(SCOUTS_CHARGE_PARAMS, SCOUT_PIN) });
    const item = itemOf("scouts-charge");
    expect(findFeatActionOverride(item)).toBe(FEAT_ACTION_OVERRIDES.get("scouts-charge"));
    const { descriptor, reason } = explainTargetedFeat(item);
    expect(reason).toBeNull();
    expect(descriptor).toEqual({ ...FEAT_ACTION_OVERRIDES.get("scouts-charge"), cost: 2, traits: ["archetype", "flourish"], source: "override" });
  });

  it("without an entry the same real feat stays out (parser result applies)", () => {
    const { descriptor, reason } = explainTargetedFeat(itemOf("scouts-charge"));
    expect(descriptor).toBeNull();
    expect(reason).toBe("outside the first-slice classes");
    expect(explainTargetedFeat(asItem(auditRow("scouts-charge"), true)).reason).toBe("no plain 'Make a Strike.' sentence");
  });

  it("a mythic point-spending feat is offered by its override even though no mythicCost metadata exists", () => {
    withEntries({ "imprison-foe": fixtureEntry(IMPRISON_FOE_PARAMS, IMPRISON_PIN) });
    expect(explainTargetedFeat(itemOf("imprison-foe")).descriptor?.source).toBe("override");
    FEAT_ACTION_OVERRIDES.clear();
    expect(explainTargetedFeat(itemOf("imprison-foe")).descriptor).toBeNull();
  });

  it("drifted compendium text disables the entry (debug warning), so the parser path applies", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    withEntries({ "scouts-charge": fixtureEntry(SCOUTS_CHARGE_PARAMS, ["Choose one enemy. Stride, Feint against that opponent, and then make two Strikes against it."]) });
    const item = itemOf("scouts-charge");
    expect(findFeatActionOverride(item)).toBeNull();
    expect(explainTargetedFeat(item).descriptor).toBeNull();
    expect(warn.mock.calls.some((c) => /scouts-charge/.test(String(c[0])) && /drift/i.test(String(c[0])))).toBe(true);
    warn.mockRestore();
  });

  it("an entry without a pinned verifiedText is rejected, naming the slug", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    withEntries({ "scouts-charge": { shape: "sequence", params: SCOUTS_CHARGE_PARAMS, reviewer: "fixture" } });
    expect(findFeatActionOverride(itemOf("scouts-charge"))).toBeNull();
    withEntries({ "scouts-charge": fixtureEntry(SCOUTS_CHARGE_PARAMS, []) });
    expect(findFeatActionOverride(itemOf("scouts-charge"))).toBeNull();
    expect(warn.mock.calls.some((c) => /scouts-charge/.test(String(c[0])))).toBe(true);
    warn.mockRestore();
  });

  it("an entry with invalid params is rejected at lookup, naming the slug", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    withEntries({ "scouts-charge": fixtureEntry({ steps: [{ kind: "teleport" }] }, SCOUT_PIN) });
    expect(findFeatActionOverride(itemOf("scouts-charge"))).toBeNull();
    expect(warn.mock.calls.some((c) => /scouts-charge/.test(String(c[0])) && /teleport/.test(String(c[0])))).toBe(true);
    warn.mockRestore();
  });

  it("an override takes precedence over the parser for a feat the shapes would parse", () => {
    const strikeFeat = {
      type: "feat",
      slug: "intimidating-strike",
      name: "Intimidating Strike",
      system: {
        actionType: { value: "action" },
        actions: { value: 2 },
        traits: { value: ["fighter"] },
        frequency: null,
        selfEffect: null,
        description: { value: "<p>Make a melee Strike. If you hit and deal damage, the target is Frightened 1, or Frightened 2 on a critical hit.</p>" },
      },
    };
    expect(parseTargetedFeat(strikeFeat)?.source).toBe("shape");
    withEntries({ "intimidating-strike": fixtureEntry({ steps: [{ kind: "strike", onHit: [] }] }, ["Make a melee Strike."]) });
    expect(parseTargetedFeat(strikeFeat)?.source).toBe("override");
  });

  it("#910 composites and selfEffect items are unaffected by an override", () => {
    const composite = { type: "feat", slug: "lunge", name: "Lunge", system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["fighter"] }, selfEffect: null, description: { value: "<p>Lunge</p>" } } };
    withEntries({ lunge: fixtureEntry({ steps: [{ kind: "strike", onHit: [] }] }, ["Lunge"]) });
    expect(explainTargetedFeat(composite).reason).toBe("#910 composite feat");
    const withSelf = { ...composite, slug: "other", system: { ...composite.system, selfEffect: { uuid: "x" } } };
    withEntries({ other: fixtureEntry({ steps: [{ kind: "strike", onHit: [] }] }, ["Lunge"]) });
    expect(explainTargetedFeat(withSelf).reason).toBe("has a selfEffect (#910/#914/#922/#946)");
  });
});

describe("overrideAuditRows", () => {
  it("reports each entry deterministically, sorted by slug", () => {
    withEntries({
      "imprison-foe": fixtureEntry(IMPRISON_FOE_PARAMS, IMPRISON_PIN),
      "scouts-charge": fixtureEntry(SCOUTS_CHARGE_PARAMS, SCOUT_PIN),
    });
    expect(overrideAuditRows()).toEqual([
      { slug: "imprison-foe", shape: "sequence", steps: ["save"], spendMythic: 1, dc: "higherOfClassSpell", requires: ["lastActionDealtDamage"], approximate: true, reviewer: "fixture", verifiedTextCount: 4 },
      { slug: "scouts-charge", shape: "sequence", steps: ["stride", "skillCheck", "strike"], spendMythic: 0, dc: null, requires: [], approximate: false, reviewer: "fixture", verifiedTextCount: 1 },
    ]);
  });
});

describe("the #998 audit classifies an overridden feat as override", () => {
  it("reports outcome override once an entry exists (including a feat whose spend text is outside the closed phrases)", () => {
    expect(classifyEntry(auditRow("imprison-foe")).outcome).toBe("mythicPointExcluded");
    withEntries({ "imprison-foe": fixtureEntry(IMPRISON_FOE_PARAMS, IMPRISON_PIN), "scouts-charge": fixtureEntry(SCOUTS_CHARGE_PARAMS, SCOUT_PIN) });
    expect(classifyEntry(auditRow("imprison-foe"))).toMatchObject({ outcome: "override", shape: "sequence" });
    expect(classifyEntry(auditRow("scouts-charge"))).toMatchObject({ outcome: "override", shape: "sequence" });
  });
});
