import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const ART_ROOT = join(ROOT, "modules", "art");
const PACK_DIR = join(ART_ROOT, "packs", "generated-creature-art");
const SOURCE_DIR = join(PACK_DIR, "_source");

describe("shipped generated-creature-art pack", () => {
  it("declares one pack per source book under packs/generated-creature-art/<slug>", () => {
    const mod = JSON.parse(readFileSync(join(ART_ROOT, "module.json"), "utf8"));
    const art = mod.packs.filter((p) => p.path.startsWith("packs/generated-creature-art/"));
    expect(art.length).toBeGreaterThan(0);
    const names = new Set();
    for (const p of art) {
      const slug = p.path.slice("packs/generated-creature-art/".length);
      expect(slug).toMatch(/^[a-z0-9-]+$/);
      expect(p.name).toBe(`generated-creature-art-${slug}`);
      expect(p).toMatchObject({ type: "Actor", system: "pf2e" });
      expect(names.has(p.name)).toBe(false);
      names.add(p.name);
    }
  });

  it("each declared pack has a compiled LevelDB, and _source is non-empty", () => {
    const mod = JSON.parse(readFileSync(join(ART_ROOT, "module.json"), "utf8"));
    const art = mod.packs.filter((p) => p.path.startsWith("packs/generated-creature-art/"));
    const missing = art.filter((p) => !existsSync(join(ART_ROOT, p.path, "CURRENT"))).map((p) => p.path);
    expect(missing).toEqual([]);
    expect(readdirSync(SOURCE_DIR).filter((f) => f.endsWith(".json")).length).toBeGreaterThan(0);
  });

  it("has _source docs whose _id matches the filename and whose art entry exists", () => {
    const art = JSON.parse(readFileSync(join(ROOT, "data", "creature-art.json"), "utf8"));
    const ids = new Set(art.map((e) => e.id));
    const bad = [];
    for (const f of readdirSync(SOURCE_DIR).filter((f) => f.endsWith(".json"))) {
      const doc = JSON.parse(readFileSync(join(SOURCE_DIR, f), "utf8"));
      const entryId = doc.flags?.["pf2e-dungeon-crawl"]?.artEntryId;
      if (doc._id !== f.replace(/\.json$/, "") || !ids.has(entryId)) bad.push(f);
    }
    expect(bad).toEqual([]);
  });
});
