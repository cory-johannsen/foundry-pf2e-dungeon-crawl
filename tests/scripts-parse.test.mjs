import { readdirSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

// #1862 hotfix: dungeon-combat.mjs imported `conditionValueOf` twice, a
// SyntaxError ("redeclaration of import") that killed the whole module on a
// live world, yet CI stayed green because no test imports that file. Parse every
// shipped script with `node --check` so a duplicate declaration (or any other
// syntax error) fails here.
const run = promisify(execFile);
const ROOT = new URL("../scripts/", import.meta.url).pathname;

function mjsFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? mjsFiles(p) : name.endsWith(".mjs") ? [p] : [];
  });
}

describe("every scripts/**/*.mjs parses as an ES module", () => {
  it("has no syntax errors or duplicate declarations", async () => {
    const files = mjsFiles(ROOT);
    expect(files.length).toBeGreaterThan(100);
    const bad = [];
    for (let i = 0; i < files.length; i += 12) {
      await Promise.all(
        files.slice(i, i + 12).map((f) =>
          run(process.execPath, ["--check", f]).catch((e) => bad.push(`${f}: ${String(e.stderr ?? e.message).split("\n").slice(0, 4).join(" | ")}`)),
        ),
      );
    }
    expect(bad).toEqual([]);
  }, 120_000);
});
