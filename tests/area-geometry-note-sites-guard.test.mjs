import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

// #4306: every file in scripts/ that USES an area finder (`creaturesInEmanation`, `creaturesInShapeAt`, `computeAreaPlacements`) either prints the #4190 troop geometry note
// (it calls areaGeometryNote( / emanationGeometryNote( / shapeGeometryNote( ) or is listed in docs/area-geometry-note-inventory.md with a reason, so a later area executor cannot
// skip the note. The inventory is a table `| file | class | reason |` with class one of PRINTS / WIRED (the file must call a note helper), EXEMPT (a candidate builder, a gate, an
// ally-only area, a re-export: it resolves no effect), OWNED (another ticket owns it) or DEFINITION (it defines a finder). A listed file that no longer uses a finder, or a
// PRINTS/WIRED file with no note call, is stale and fails too. Same inventory-and-guard approach as damage-reaction-sites-guard (#4236). Comments and imports are not uses.
const SCRIPTS = new URL("../scripts/", import.meta.url);
const INVENTORY = new URL("../docs/area-geometry-note-inventory.md", import.meta.url);
const FINDERS = ["creaturesInEmanation", "creaturesInShapeAt", "computeAreaPlacements"];
export const CLASSES = ["PRINTS", "WIRED", "EXEMPT", "OWNED", "DEFINITION"];
const NOTE_CALL = /\b(?:areaGeometryNote|emanationGeometryNote|shapeGeometryNote)\s*\??\.?\(/;

/** The code lines of `text` that mention a finder: comments, trailing comments, import/export lists and bare name-list lines removed. Returns [{ line, name }]. */
export function usesIn(text) {
  const out = [];
  const lines = text.split("\n");
  let inBlock = false;
  let inList = false; // a multi-line `import {` / `export {` block
  lines.forEach((raw, i) => {
    let line = raw;
    if (inBlock) { if (line.includes("*/")) { inBlock = false; line = line.slice(line.indexOf("*/") + 2); } else return; }
    if (/^\s*\/\*/.test(line) && !line.includes("*/")) { inBlock = true; return; }
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
    line = line.replace(/\s\/\/.*$/, "");
    if (inList) { if (/\}\s*(from\b.*)?;?\s*$/.test(line)) inList = false; return; }
    if (/^\s*(import|export)\s*\{/.test(line)) { if (!/\}\s*(from\b.*)?;?\s*$/.test(line)) inList = true; return; }
    if (/^\s*import\b/.test(line)) return;
    if (/\bfunction\s+\w+\s*\(/.test(line) && FINDERS.some((n) => new RegExp(`\\bfunction\\s+${n}\\b`).test(line))) { out.push({ line: i + 1, name: FINDERS.find((n) => new RegExp(`\\bfunction\\s+${n}\\b`).test(line)), definition: true }); return; }
    for (const name of FINDERS) if (new RegExp(`\\b${name}\\b`).test(line)) out.push({ line: i + 1, name, definition: false });
  });
  return out;
}

/** The inventory rows: { file, cls, reason } from every `| file.mjs | CLASS | reason |` line. */
export function inventoryRows(md) {
  return [...md.matchAll(/^\|\s*`?([\w.-]+\.mjs)`?\s*\|\s*([A-Z]+)\s*\|\s*(.+?)\s*\|\s*$/gm)].map((m) => ({ file: m[1], cls: m[2], reason: m[3] }));
}

/** The problems: a file using a finder with neither a note call nor an inventory row; a bad class or empty reason; a stale row. */
export function problemsOf(files, rows) {
  const bad = [];
  const rowOf = new Map(rows.map((r) => [r.file, r]));
  for (const r of rows) {
    if (!CLASSES.includes(r.cls)) bad.push(`${r.file}: unknown class ${r.cls}`);
    if (!r.reason || r.reason.length < 8) bad.push(`${r.file}: the row needs a reason`);
  }
  for (const [file, text] of Object.entries(files)) {
    const uses = usesIn(text);
    const prints = NOTE_CALL.test(text.split("\n").filter((l) => !/^\s*(\*|\/\/)/.test(l)).join("\n"));
    const row = rowOf.get(file);
    if (uses.length && !prints && !row) bad.push(`${file}:${uses[0].line} uses ${uses[0].name} but prints no geometry note and is not in docs/area-geometry-note-inventory.md`);
    if (row && ["PRINTS", "WIRED"].includes(row.cls) && !prints) bad.push(`${file}: listed ${row.cls} but calls no note helper`);
    if (row && ["EXEMPT", "OWNED", "DEFINITION"].includes(row.cls) && !uses.length) bad.push(`${file}: listed ${row.cls} but no longer uses an area finder (stale row)`);
    if (row && ["EXEMPT", "OWNED"].includes(row.cls) && prints) bad.push(`${file}: listed ${row.cls} but prints a note (list it PRINTS or WIRED)`);
  }
  for (const r of rows) if (!(r.file in files)) bad.push(`${r.file}: listed but not in scripts/`);
  return bad;
}

const readScripts = () => Object.fromEntries(readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs")).map((f) => [f, readFileSync(new URL(f, SCRIPTS), "utf8")]));

describe("every area finder user prints the troop geometry note or is listed (#4306)", () => {
  it("scripts/*.mjs against docs/area-geometry-note-inventory.md", () => {
    const files = readScripts();
    const rows = inventoryRows(readFileSync(INVENTORY, "utf8"));
    expect(rows.length, "the inventory table was parsed").toBeGreaterThan(10);
    const seen = Object.values(files).reduce((n, t) => n + usesIn(t).length, 0);
    expect(seen, "the scan found the uses").toBeGreaterThan(15);
    expect(problemsOf(files, rows), "list the file in docs/area-geometry-note-inventory.md with a reason, or call a note helper").toEqual([]);
  });

  it("the scan is not vacuous: an unlisted user, a stale row, a wrong class and a missing reason each fail", () => {
    const user = "export async function run(combat) {\n  const hit = creaturesInShapeAt(combat, c, { feet: 10 });\n}\n";
    const printer = "export async function run(combat) {\n  const hit = creaturesInShapeAt(combat, c, { feet: 10 });\n  gm.push(...shapeGeometryNote(combat, me, c, { kind: 'burst', feet: 10, name: 'x' }));\n}\n";
    const none = "export const x = 1;\n";
    expect(problemsOf({ "a.mjs": user }, [])).toHaveLength(1);
    expect(problemsOf({ "a.mjs": printer }, [])).toEqual([]);
    expect(problemsOf({ "a.mjs": user }, [{ file: "a.mjs", cls: "EXEMPT", reason: "a candidate builder, no effect" }])).toEqual([]);
    expect(problemsOf({ "a.mjs": none }, [{ file: "a.mjs", cls: "EXEMPT", reason: "a candidate builder, no effect" }])[0]).toMatch(/stale/);
    expect(problemsOf({ "a.mjs": user }, [{ file: "a.mjs", cls: "WIRED", reason: "claims to print a note" }])[0]).toMatch(/calls no note helper/);
    expect(problemsOf({ "a.mjs": printer }, [{ file: "a.mjs", cls: "EXEMPT", reason: "a candidate builder, no effect" }])[0]).toMatch(/prints a note/);
    expect(problemsOf({ "a.mjs": user }, [{ file: "a.mjs", cls: "BOGUS", reason: "a candidate builder, no effect" }])[0]).toMatch(/unknown class/);
    expect(problemsOf({ "a.mjs": user }, [{ file: "a.mjs", cls: "EXEMPT", reason: "" }])[0]).toMatch(/needs a reason/);
    expect(problemsOf({}, [{ file: "gone.mjs", cls: "EXEMPT", reason: "a candidate builder, no effect" }])[0]).toMatch(/not in scripts/);
  });

  it("comments, trailing comments, imports, export lists and definitions are handled", () => {
    expect(usesIn("// creaturesInShapeAt(x)\n * creaturesInShapeAt(x)\nconst a = 1; // computeAreaPlacements\n")).toEqual([]);
    expect(usesIn("import { creaturesInShapeAt } from './x.mjs';\n")).toEqual([]);
    expect(usesIn("export {\n  creaturesInShapeAt,\n  other,\n} from './x.mjs';\n")).toEqual([]);
    expect(usesIn("import {\n  creaturesInShapeAt,\n  other,\n} from './x.mjs';\nconst z = creaturesInShapeAt(a);\n").map((u) => u.line)).toEqual([5]);
    expect(usesIn("export function creaturesInShapeAt(a) {\n}\n")[0]).toMatchObject({ name: "creaturesInShapeAt", definition: true });
    expect(usesIn("const placeArea = placers.area ?? computeAreaPlacements;\n")).toHaveLength(1);
  });
});
