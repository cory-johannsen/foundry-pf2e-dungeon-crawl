// #4420: every item the scratch kineticist copies exists in the real pf2e 8.7.2 pack data, exactly once per pack (by slugified name), with the shape the builder and the Conflagration route read.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { KINETICIST_ITEMS, KINETICIST_SELECTIONS } from "../scripts/scratch-kineticist.mjs";
import { sluggify } from "../scripts/choice-resolvers.mjs";
import { CONFLAGRATION_HASH } from "../scripts/conflagration-walk.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

const data = checkPf2eDataDir();
const DIRS = { classes: "classes", classfeatures: "class-features", actions: "actions", "feat-effects": "feat-effects", feats: "feats" };
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : f.endsWith(".json") && !f.startsWith("_") ? [join(dir, f)] : []));
const byPack = new Map();
const docsOf = (pack) => {
  if (!byPack.has(pack)) byPack.set(pack, walk(join(data.packsDir, DIRS[pack])).map((f) => JSON.parse(readFileSync(f, "utf8"))).filter((d) => d && typeof d === "object" && !Array.isArray(d)));
  return byPack.get(pack);
};

describe.skipIf(!data.ok)("the scratch kineticist's items against the real pack data", () => {
  for (const { pack, slug } of KINETICIST_ITEMS) {
    it(`${pack}:${slug} exists exactly once`, () => {
      expect(docsOf(pack).filter((d) => sluggify(d.name) === slug)).toHaveLength(1);
    });
  }
  const doc = (pack, slug) => docsOf(pack).find((d) => sluggify(d.name) === slug);
  it("the class is a class and every other item is a feat, action or effect", () => {
    expect(doc("classes", "kineticist").type).toBe("class");
    for (const { pack, slug } of KINETICIST_ITEMS.slice(1)) expect(["feat", "action", "effect"]).toContain(doc(pack, slug).type);
  });
  it("the Kinetic Gate's first ChoiceSet has no flag (so its selection key is `kineticGate`) and then elementOne/elementTwo, the keys the presets use", () => {
    const sets = doc("classfeatures", "kinetic-gate").system.rules.filter((r) => r.key === "ChoiceSet");
    expect(sets.map((r) => r.flag ?? null)).toEqual([null, "elementOne", "elementTwo"]);
    expect(sets[0].choices.map((c) => c.value)).toContain("single-gate");
  });
  it("the preset's element is the Fire Gate item's own uuid shape and the aura's radius 10 is one of its choices", () => {
    const sel = KINETICIST_SELECTIONS["kinetic-gate"]((s) => `Compendium.pf2e.classfeatures.Item.${doc("classfeatures", s)._id}`);
    expect(sel).toEqual({ kineticGate: "single-gate", elementOne: "Compendium.pf2e.classfeatures.Item.PfeDtJBJdUun0THS" });
    const radius = doc("feat-effects", "effect-kinetic-aura").system.rules.find((r) => r.key === "ChoiceSet" && r.flag === "auraRadius");
    expect(radius.choices.map((c) => c.value)).toContain(KINETICIST_SELECTIONS["effect-kinetic-aura"]().auraRadius);
  });
  it("Walk Through the Conflagration is the reviewed text (the hash pin) at level 14", () => {
    const feat = doc("feats", "walk-through-the-conflagration");
    expect(feat.system.level.value).toBe(14);
    expect(descriptionHash(feat.system.description.value)).toBe(CONFLAGRATION_HASH);
  });
});
