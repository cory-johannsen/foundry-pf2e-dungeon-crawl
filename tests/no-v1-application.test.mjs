import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// #2350: the console warning "V1 Application framework is deprecated" on a human check dialog is pf2e 8.7.2's own (CheckModifiersDialog is a
// foundry.appv1.api.Application opened by Check.roll), not ours. This guard keeps it that way: nothing under scripts/ may add a V1 class.
// Spec: docs/superpowers/specs/2026-12-20-v1-application-warning-upstream-design.md
const PATTERNS = [
  /extends\s+(?:foundry\.appv1\.api\.)?(?:Application|FormApplication)\b/,
  /\bnew\s+Application\s*\(/,
  /\bFormApplication\b/,
  /foundry\.appv1/,
  /\bnew\s+Dialog\s*\(/,
];

/** `file:line: text` for every non-comment line that uses a V1 Application API. Pure. */
export function findV1Usage(srcMap) {
  const out = [];
  for (const [file, text] of Object.entries(srcMap)) {
    text.split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const code = line.replace(/\/\/.*$/, "");
      if (PATTERNS.some((re) => re.test(code))) out.push(`${file}:${i + 1}: ${line.trim()} (V1 Application API; see docs/superpowers/specs/2026-12-20-v1-application-warning-upstream-design.md)`);
    });
  }
  return out;
}

const SCRIPTS = join(import.meta.dirname, "..", "scripts");
const walk = (dir) => readdirSync(dir).flatMap((e) => (statSync(join(dir, e)).isDirectory() ? walk(join(dir, e)) : e.endsWith(".mjs") ? [join(dir, e)] : []));

describe("no V1 Application classes (#2350)", () => {
  it("reports each of the five patterns with file:line", () => {
    const planted = {
      "a.mjs": "class X extends Application {}\n",
      "b.mjs": "class Y extends foundry.appv1.api.FormApplication {}\n",
      "c.mjs": "const w = new Application({});\n",
      "d.mjs": "const q = foundry.appv1.sheets.ActorSheet;\n",
      "e.mjs": "new Dialog({ title: 'x' }).render(true);\n",
      "f.mjs": "const f = FormApplication;\n",
    };
    const found = findV1Usage(planted);
    expect(found).toHaveLength(6);
    for (const file of Object.keys(planted)) expect(found.some((l) => l.startsWith(`${file}:1:`))).toBe(true);
  });
  it("does not report V2 classes, mixins, or a V1 name in a comment", () => {
    expect(findV1Usage({
      "ok.mjs": [
        "const d = new foundry.applications.api.DialogV2({});",
        "class A extends foundry.applications.api.ApplicationV2 {}",
        "class B extends HandlebarsApplicationMixin(ApplicationV2) {}",
        "// a FormApplication was removed here",
        " * new Dialog( is V1",
        "const note = 1; // not a new Application( call",
      ].join("\n"),
    })).toEqual([]);
  });
  it("the module has none today (every scripts/ file, subfolders included)", () => {
    const srcMap = Object.fromEntries(walk(SCRIPTS).map((f) => [relative(SCRIPTS, f), readFileSync(f, "utf8")]));
    expect(Object.keys(srcMap).length).toBeGreaterThan(400);
    expect(findV1Usage(srcMap)).toEqual([]);
  });
});
