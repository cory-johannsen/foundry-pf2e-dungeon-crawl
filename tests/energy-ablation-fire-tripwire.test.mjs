import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #4095: the Energy Ablation feat's text lists fire ("acid, cold, electricity, fire, force, sonic, vitality, or void") but the pack's own ItemAlteration, which adds the "Effect:
// Energy Ablation" link to the spell card, names seven traits and not fire (pf2e 8.7.2). The module does not patch the system's rules (fragile against a pf2e update): the AI path
// (scripts/energy-ablation.mjs, #4038) follows the TEXT and includes fire, a player's fire cast gets no card link from the system. A NAMED LIMIT. This tripwire fails the day pf2e
// fixes it, so the limit is removed on purpose and not forgotten.
const PACK = checkPf2eDataDir();
const FEAT_PATH = "feats/class/wizard/level-2/energy-ablation.json";
const SEVEN = ["acid", "cold", "electricity", "force", "sonic", "vitality", "void"].map((t) => `item:trait:${t}`);

/** The `item:trait:` terms of the feat's card-link ItemAlteration predicate. */
function linkTraitTerms(feat) {
  const rule = (feat?.system?.rules ?? []).find((r) => r?.key === "ItemAlteration" && r.property === "description");
  const flat = [];
  const walk = (node) => {
    if (typeof node === "string") flat.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") Object.values(node).forEach(walk);
  };
  walk(rule?.predicate ?? []);
  return flat.filter((t) => t.startsWith("item:trait:"));
}
const predicateMentionsFire = (feat) => linkTraitTerms(feat).includes("item:trait:fire");

const FIXED_MESSAGE = "pf2e fixed it: remove the named limit in #4095";
const synthetic = (traits) => ({ system: { rules: [{ key: "ItemAlteration", property: "description", predicate: ["spellshape:energy-ablation", { or: traits }] }] } });

describe("the tripwire logic (runs without the pack)", () => {
  it("reads the trait terms through the nested or, and sees fire only when it is there", () => {
    expect(linkTraitTerms(synthetic(SEVEN))).toEqual(SEVEN);
    expect(predicateMentionsFire(synthetic(SEVEN))).toBe(false);
    expect(predicateMentionsFire(synthetic([...SEVEN, "item:trait:fire"]))).toBe(true);
  });
  it("a feat with no card-link rule, or an unreadable one, mentions nothing", () => {
    for (const feat of [null, {}, { system: { rules: [] } }, { system: { rules: [{ key: "RollOption" }] } }]) expect(predicateMentionsFire(feat)).toBe(false);
  });
});

describe.skipIf(PACK.missing)("the pinned pack feat (pf2e 8.7.2)", () => {
  const feat = () => JSON.parse(readFileSync(`${PACK.packsDir}/${FEAT_PATH}`, "utf8"));
  it("its text lists fire, and its card-link predicate names exactly the seven traits without fire", () => {
    expect(feat().system.description.value).toMatch(/electricity, fire, force/);
    expect([...linkTraitTerms(feat())].sort()).toEqual([...SEVEN].sort());
  });
  it("the tripwire: fails with the removal message the day the predicate gains fire", () => {
    expect(predicateMentionsFire(feat()), FIXED_MESSAGE).toBe(false);
  });
  it("negative case: a copy of the real feat with fire added trips it", () => {
    const copy = structuredClone(feat());
    const rule = copy.system.rules.find((r) => r.key === "ItemAlteration");
    rule.predicate.find((p) => p?.or).or.push("item:trait:fire");
    expect(predicateMentionsFire(copy)).toBe(true);
    expect(() => expect(predicateMentionsFire(copy), FIXED_MESSAGE).toBe(false)).toThrow(FIXED_MESSAGE);
  });
});
