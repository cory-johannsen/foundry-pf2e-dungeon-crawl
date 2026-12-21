import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { SIDE_ALLOWLIST } from "./helpers/side-comparison-allowlist.mjs";

// #3289: a creature controlled by another fights for its controller (#2965), but only the side helpers know that: sameSideAs,
// combatantOpponents, areHostile and sideCombatant. A direct token-disposition or forceIdOf comparison reads the creature's OWN
// side. This scan fails on any such line outside the allow-list (tests/helpers/side-comparison-allowlist.mjs, one reason each).
const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const PATTERN = /\.disposition\b|\bforceIdOf\s*\(/;

function mjsFiles(dir, rel = "") {
  return readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? mjsFiles(dir, join(rel, e.name)) : e.name.endsWith(".mjs") ? [join(rel, e.name)] : [],
  );
}
const allowed = (file, line) => SIDE_ALLOWLIST.some((a) => a.file === file && line.includes(a.includes));

describe("no direct side comparison outside the side helpers (#3289)", () => {
  it("scripts/**/*.mjs reads a side only through sameSideAs, combatantOpponents, areHostile or sideCombatant", () => {
    const hits = [];
    for (const file of mjsFiles(SCRIPTS)) {
      readFileSync(join(SCRIPTS, file), "utf8").split("\n").forEach((line, i) => {
        if (PATTERN.test(line) && !allowed(file, line)) hits.push(`scripts/${file}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits, "route a side question through sameSideAs / combatantOpponents / areHostile / sideCombatant, or add an allow-list entry with a reason").toEqual([]);
  });

  it("the pattern really matches the bug shapes (guard against a vacuous test)", () => {
    expect(PATTERN.test("a.token?.disposition === b.token?.disposition")).toBe(true);
    expect(PATTERN.test("forceIdOf(a) === forceIdOf(b)")).toBe(true);
    expect(PATTERN.test("sideCombatant(combat, a)")).toBe(false);
  });

  it("every allow-list entry has a reason and still matches a real line (no stale entries)", () => {
    const lines = new Map();
    for (const a of SIDE_ALLOWLIST) {
      expect(a.reason.length, a.includes).toBeGreaterThan(10);
      if (!lines.has(a.file)) lines.set(a.file, readFileSync(join(SCRIPTS, a.file), "utf8").split("\n").filter((l) => PATTERN.test(l)));
      expect(lines.get(a.file).some((l) => l.includes(a.includes)), `${a.file}: ${a.includes}`).toBe(true);
    }
  });
});
