import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const read = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const code = read("module.json");
const art = read("modules/art/module.json");
const REPO = "https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl";
const RAW = "https://raw.githubusercontent.com/cory-johannsen/foundry-pf2e-dungeon-crawl/main";

describe("module manifests (#1992)", () => {
  it("both parse with semver versions", () => {
    expect(code.id).toBe("pf2e-dungeon-crawl");
    expect(art.id).toBe("pf2e-dungeon-crawl-art");
    expect(code.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(art.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("#1935: the code manifest declares the sceneMarker Region behavior", () => {
    expect(code.documentTypes.RegionBehavior).toHaveProperty("sceneMarker");
  });

  it("only the art manifest carries packs", () => {
    expect(code.packs ?? []).toEqual([]);
    expect(art.packs.length).toBeGreaterThan(0);
  });

  it("the code manifest requires the art module with its manifest URL", () => {
    const req = code.relationships.requires.find((r) => r.id === art.id);
    expect(req).toBeTruthy();
    expect(req.type).toBe("module");
    expect(req.manifest).toBe(art.manifest);
    expect(art.manifest).toBe(`${RAW}/modules/art/module.json`);
  });

  it("each download is the version-specific release asset, never latest", () => {
    expect(code.download).toBe(`${REPO}/releases/download/v${code.version}/module.zip`);
    expect(art.download).toBe(`${REPO}/releases/download/art-v${art.version}/module.zip`);
    expect(code.manifest).toBe(`${REPO}/releases/latest/download/module.json`); // #3149: moves only when a release is published
    expect(code.download).not.toContain("latest");
    expect(art.download).not.toContain("latest");
  });

  it("the art module targets Foundry 14 and pf2e", () => {
    expect(String(art.compatibility.minimum)).toBe("14");
    expect(art.relationships.systems.map((s) => s.id)).toContain("pf2e");
  });

  it("#2120: the sound packs are recommended, never required, and every pack path belongs to a recommended module", async () => {
    const PACKS = ["psfx", "gAudioBundle-1", "gAudioBundle-2", "gAudioBundle-3", "gAudioBundle-4", "pf2e-dungeon-crawl-sounds"]; // #4165: the owner's own library, last
    const rec = code.relationships.recommends ?? [];
    expect(rec.map((r) => r.id)).toEqual(PACKS);
    for (const r of rec) expect(r.type).toBe("module");
    const required = code.relationships.requires.map((r) => r.id);
    for (const id of PACKS) expect(required).not.toContain(id);
    const { SLOT_DEFAULTS, SHORTLIST } = await import("../scripts/sound-slots.mjs");
    const allowed = new Set([...PACKS, code.id]);
    const paths = [...Object.values(SLOT_DEFAULTS).flat(), ...Object.values(SHORTLIST).flat()];
    for (const p of paths) {
      const [dir, id] = p.split("/");
      expect(dir).toBe("modules");
      expect(allowed.has(id)).toBe(true);
    }
  });
});
