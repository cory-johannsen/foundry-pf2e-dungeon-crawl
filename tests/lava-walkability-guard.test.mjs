import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

// #3472: `lava` stays impassable to every mover except a liquid-walker (walksOnLiquid) or a flier. Whole-scripts scan, like #1284 / #3385.
const SCRIPTS = new URL("../scripts/", import.meta.url);
const read = (f) => readFileSync(new URL(f, SCRIPTS), "utf8");

describe("lava stays impassable (#3472)", () => {
  it("terrain-modes MODE_RULES keep lava in the land and climb blockedBy lists, and not in fly/swim/burrow", async () => {
    const { MODE_RULES } = await import("../scripts/terrain-modes.mjs");
    expect(MODE_RULES.land.blockedBy).toContain("lava");
    expect(MODE_RULES.climb.blockedBy).toContain("lava");
    expect(MODE_RULES.fly.blockedBy).not.toContain("lava");
  });
  it("the only code that filters `lava` out of a blockedBy list is the walksOnLiquid-gated line in terrain-modes.mjs", () => {
    const hits = [];
    for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs"))) {
      read(file).split("\n").forEach((line, i) => {
        if (/!==\s*["']lava["']/.test(line) || /(filter|reject|splice)\([^\n]*["']lava["']/.test(line)) hits.push({ file, i, line });
      });
    }
    expect(hits.map((h) => h.file)).toEqual(["terrain-modes.mjs"]);
    expect(hits[0].line).toMatch(/walksOnLiquid\(actor\)/);
    expect(hits[0].line).toMatch(/mode === "land"/);
  });
  it("no other script lists lava as a walkable kind (a `walkable`/`passable` set naming lava)", () => {
    const bad = [];
    for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs"))) {
      if (/(walkable|passable|enterable)\w*\s*=\s*[^;\n]*["']lava["']/i.test(read(file))) bad.push(file);
    }
    expect(bad).toEqual([]);
  });
});
