// #4474: what the gunslinger builder depends on, against the real pf2e 8.7.2 pack data: the class document's feature map resolves one-to-one, Gunslinger's Way's ChoiceSet flag and the five Way items,
// the example firearm and ammo, and that every feat the module models (GUNSLINGER_FEATS) is a gunslinger class feat the builder accepts and the production finder recognises.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { gunslingerFeatureSpecs, WAYS, WAY_FLAG, MAX_FIREARMS } from "../scripts/scratch-gunslinger.mjs";
import { GUNSLINGER_FEATS, findGunslingerFeat, isLoadable, ammoCapacity } from "../scripts/firearm-state.mjs";
import { sluggify } from "../scripts/choice-resolvers.mjs";

const data = checkPf2eDataDir();
const DIRS = { classes: "classes", classfeatures: "class-features", feats: "feats", equipment: "equipment" };
const walk = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : f.endsWith(".json") && !f.startsWith("_") ? [join(dir, f)] : []));
const cache = new Map();
const docsOf = (pack) => {
  if (!cache.has(pack)) cache.set(pack, walk(join(data.packsDir, DIRS[pack])).map((f) => JSON.parse(readFileSync(f, "utf8"))).filter((d) => d && typeof d === "object" && !Array.isArray(d) && typeof d.name === "string"));
  return cache.get(pack);
};
const find = (pack, slug) => docsOf(pack).filter((d) => sluggify(d.name) === slug);

describe.skipIf(!data.ok)("the scratch gunslinger's items against the real pack data", () => {
  const cls = () => find("classes", "gunslinger")[0];
  it("the class exists once and every class feature at level 20 resolves to exactly one classfeatures feat", () => {
    expect(find("classes", "gunslinger")).toHaveLength(1);
    const specs = gunslingerFeatureSpecs(cls(), 20);
    expect(specs.length).toBe(Object.keys(cls().system.items).length);
    for (const { pack, slug } of specs) {
      expect(pack).toBe("classfeatures");
      expect(find("classfeatures", slug), slug).toHaveLength(1);
    }
  });
  it("level 1 is Gunslinger's Way and Slinger's Precision", () => {
    expect(gunslingerFeatureSpecs(cls(), 1).map((s) => s.slug)).toEqual(["gunslingers-way", "slingers-precision"]);
  });
  it("Gunslinger's Way has a ChoiceSet flagged as the builder presets, filtering on the gunslinger-way tag, and each Way item is one classfeature with that tag", () => {
    const sets = find("classfeatures", "gunslingers-way")[0].system.rules.filter((r) => r.key === "ChoiceSet");
    expect(sets.map((r) => r.flag)).toContain(WAY_FLAG);
    expect(JSON.stringify(sets.find((r) => r.flag === WAY_FLAG).choices)).toContain("item:tag:gunslinger-way");
    for (const way of WAYS) {
      const hits = find("classfeatures", `way-of-the-${way}`);
      expect(hits, way).toHaveLength(1);
      expect(hits[0].system.traits.otherTags).toContain("gunslinger-way");
    }
  });
  it("the example firearm is loadable, held in one hand, and the example ammo fits it and its capacity", () => {
    const [pistol] = find("equipment", "flintlock-pistol");
    const [rounds] = find("equipment", "rounds-flintlock-pistol");
    expect(find("equipment", "flintlock-pistol")).toHaveLength(1);
    expect(find("equipment", "rounds-flintlock-pistol")).toHaveLength(1);
    expect(isLoadable(pistol)).toBe(true);
    expect(pistol.system.usage.value).toBe("held-in-one-hand");
    expect(rounds.type).toBe("ammo");
    expect(rounds.system.baseItem).toBe(pistol.system.ammo.baseType);
    expect(ammoCapacity(pistol)).toBeGreaterThanOrEqual(1);
    expect(MAX_FIREARMS).toBe(2);
  });
  it("every modelled gunslinger feat that the pack has once is a gunslinger class feat the builder accepts, and the production finder recognises its text", () => {
    let seen = 0;
    for (const slug of GUNSLINGER_FEATS.keys()) {
      const hits = find("feats", slug);
      if (hits.length !== 1) continue;
      const feat = hits[0];
      seen += 1;
      expect(feat.system.category, slug).toBe("class");
      expect(feat.system.traits.value, slug).toContain("gunslinger");
      expect(findGunslingerFeat({ ...feat, slug }), slug).not.toBeNull();
    }
    expect(seen).toBeGreaterThan(5);
  });
});
