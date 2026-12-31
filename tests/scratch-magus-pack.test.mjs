// #4473: what the magus builder depends on, against the real pf2e 8.7.2 pack data: the class document's feature map resolves one-to-one by slug, Hybrid Study's ChoiceSet flag and the ten studies exist,
// Split Spellstrike and Whirlwind Spell are magus class feats at levels 10 and 20, and the one-slug lookups the examples use are unique.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { magusFeatureSpecs, HYBRID_STUDIES, HYBRID_STUDY_FLAG } from "../scripts/scratch-magus.mjs";
import { sluggify } from "../scripts/choice-resolvers.mjs";

const data = checkPf2eDataDir();
const DIRS = { classes: "classes", classfeatures: "class-features", feats: "feats", equipment: "equipment", spells: "spells" };
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : f.endsWith(".json") && !f.startsWith("_") ? [join(dir, f)] : []));
const cache = new Map();
const docsOf = (pack) => {
  if (!cache.has(pack)) cache.set(pack, walk(join(data.packsDir, DIRS[pack])).map((f) => JSON.parse(readFileSync(f, "utf8"))).filter((d) => d && typeof d === "object" && !Array.isArray(d) && typeof d.name === "string"));
  return cache.get(pack);
};
const find = (pack, slug) => docsOf(pack).filter((d) => sluggify(d.name) === slug);

describe.skipIf(!data.ok)("the scratch magus's items against the real pack data", () => {
  const magus = () => find("classes", "magus")[0];
  it("the class exists once and is a class", () => {
    expect(find("classes", "magus")).toHaveLength(1);
    expect(magus().type).toBe("class");
  });
  it("every class feature at level 20 resolves to exactly one classfeatures document, a feat, with a Compendium uuid in the class map", () => {
    const specs = magusFeatureSpecs(magus(), 20);
    expect(specs.length).toBe(Object.keys(magus().system.items).length);
    for (const { pack, slug } of specs) {
      expect(pack).toBe("classfeatures");
      const hits = find("classfeatures", slug);
      expect(hits, slug).toHaveLength(1);
      expect(hits[0].type).toBe("feat");
    }
  });
  it("level 10 has Spellstrike, Hybrid Study and Twofold Will but not Double Spellstrike (level 19)", () => {
    const slugs = magusFeatureSpecs(magus(), 10).map((s) => s.slug);
    expect(slugs).toEqual(expect.arrayContaining(["spellstrike", "hybrid-study", "twofold-will", "magus-spellcasting"]));
    expect(slugs).not.toContain("double-spellstrike");
  });
  it("Hybrid Study's ChoiceSet flag is the one the builder presets, and each of the ten studies is one classfeature", () => {
    const rules = find("classfeatures", "hybrid-study")[0].system.rules.filter((r) => r.key === "ChoiceSet");
    expect(rules.map((r) => r.flag)).toContain(HYBRID_STUDY_FLAG);
    for (const study of HYBRID_STUDIES) expect(find("classfeatures", study), study).toHaveLength(1);
  });
  it("Magus Spellcasting has no rules (so the builder must make the spellcasting entry)", () => {
    expect(find("classfeatures", "magus-spellcasting")[0].system.rules).toEqual([]);
  });
  it("Split Spellstrike (10) and Whirlwind Spell (20) are magus class feats, once each", () => {
    for (const [slug, level] of [["split-spellstrike", 10], ["whirlwind-spell", 20]]) {
      const hits = find("feats", slug);
      expect(hits, slug).toHaveLength(1);
      expect(hits[0].system.category).toBe("class");
      expect(hits[0].system.traits.value).toContain("magus");
      expect(hits[0].system.level.value).toBe(level);
    }
  });
  it("the examples' weapon and spells are unique pack documents of the right shape", () => {
    const sword = find("equipment", "longsword");
    expect(sword).toHaveLength(1);
    expect(sword[0].type).toBe("weapon");
    expect(sword[0].system.usage.value).toBe("held-in-one-hand");
    for (const slug of ["shocking-grasp", "fireball", "electric-arc"]) {
      const hits = find("spells", slug);
      expect(hits, slug).toHaveLength(1);
      expect(hits[0].type).toBe("spell");
    }
  });
});
