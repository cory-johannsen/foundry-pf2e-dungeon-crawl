import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  FEAT_ACTION_OVERRIDES,
  MIN_OVERRIDE_ENTRIES,
  findFeatActionOverride,
  overrideAuditRows,
} from "../scripts/feat-action-overrides.mjs";
import { validateSequence } from "../scripts/feat-action-sequences.mjs";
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
beforeEach(() => FEAT_ACTION_OVERRIDES.clear());
afterEach(() => {
  FEAT_ACTION_OVERRIDES.clear();
  for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
});

describe("the shipped table (ratchet)", () => {
  it("starts empty until the owner approves entries, and the golden file agrees with it", () => {
    FEAT_ACTION_OVERRIDES.clear();
    for (const [slug, entry] of SHIPPED) FEAT_ACTION_OVERRIDES.set(slug, entry);
    expect(MIN_OVERRIDE_ENTRIES).toBe(GOLDEN.minEntries);
    expect(overrideAuditRows()).toEqual(GOLDEN.entries);
    expect(overrideAuditRows().length).toBeGreaterThanOrEqual(MIN_OVERRIDE_ENTRIES);
  });

  it("every shipped entry is valid, reviewed, pinned to its real item and offered with source override", () => {
    for (const [slug, entry] of SHIPPED) {
      expect(validateSequence(entry.params, { slug }).ok).toBe(true);
      expect(entry.reviewer).toBeTruthy();
      const row = auditRow(slug);
      expect(row).toBeTruthy();
      FEAT_ACTION_OVERRIDES.set(slug, entry);
      expect(explainTargetedFeat(asItem(row, true)).descriptor?.source).toBe("override");
      expect(findFeatActionOverride(asItem(row))).toBe(entry);
    }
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
