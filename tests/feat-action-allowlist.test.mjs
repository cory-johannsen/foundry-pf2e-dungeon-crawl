import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach } from "vitest";
import { ARCHETYPE_MYTHIC_ALLOWLIST } from "../scripts/feat-action-allowlist.mjs";
import { parseTargetedFeat, explainTargetedFeat } from "../scripts/feat-action-shapes.mjs";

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

  it("an allowlisted feat that spends Mythic Points is still not offered, but a mythic-trait feat that spends none is", () => {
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
