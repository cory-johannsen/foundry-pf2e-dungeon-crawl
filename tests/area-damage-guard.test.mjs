import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";

// #3385: every applyBasicSaveDamage( call must classify itself: it either passes areaDamageOptionsFor( (so an area-damage weakness or
// resistance applies, pf2e tests the roll option) or carries a `// not-area: <reason>` marker. A new caller therefore cannot silently skip the
// option. Whole-scripts scan like strike-damage-guard (#1284). The function's own definition and comments are not calls.
const SCRIPTS = new URL("../scripts/", import.meta.url);
const SKIP_FILES = new Set([]);

/** The balanced `(...)` starting at `i`. */
function balanced(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === "(") depth++;
    else if (text[j] === ")" && --depth === 0) return text.slice(i, j + 1);
  }
  return text.slice(i);
}

// A call classifies itself with `// not-area: <reason>`, or, where it only hands on the options its caller chose (rollSharedDamageAndSaves), with
// `// area-option-from-caller: <reason>`; that function's own callers pass areaDamageOptionsFor( (or nothing, for a not-area caller).
const MARKER = /\/\/\s*(?:not-area|area-option-from-caller):\s*\S/;

/** Every real call in `text`: { line, ok } where ok is true when the call (or the rest of its last line) classifies itself. */
export function callsIn(text) {
  const out = [];
  for (const m of text.matchAll(/applyBasicSaveDamage\(/g)) {
    const lineStart = text.lastIndexOf("\n", m.index) + 1;
    const before = text.slice(lineStart, m.index);
    if (/^\s*(\*|\/\/|\/\*)/.test(before) || /\/\/[^\n]*$/.test(before)) continue; // a comment
    if (/function\s+$/.test(before)) continue; // the definition
    const open = m.index + "applyBasicSaveDamage".length;
    const call = balanced(text, open);
    const endOfLine = text.indexOf("\n", open + call.length);
    const tail = text.slice(open + call.length, endOfLine === -1 ? text.length : endOfLine);
    const ok = call.includes("areaDamageOptionsFor(") || MARKER.test(call) || MARKER.test(tail);
    out.push({ line: text.slice(0, m.index).split("\n").length, ok });
  }
  return out;
}

describe("every applyBasicSaveDamage call classifies itself (#3385)", () => {
  it("scripts/*.mjs: each call passes areaDamageOptionsFor( or carries // not-area: <reason>", () => {
    const bad = [];
    let seen = 0;
    for (const file of readdirSync(SCRIPTS).filter((f) => f.endsWith(".mjs") && !SKIP_FILES.has(f))) {
      for (const c of callsIn(readFileSync(new URL(file, SCRIPTS), "utf8"))) {
        seen += 1;
        if (!c.ok) bad.push(`${file}:${c.line}`);
      }
    }
    expect(seen, "the scan found the calls").toBeGreaterThan(10);
    expect(bad, "pass { rollOptions: areaDamageOptionsFor({ ... }) } or add // not-area: <reason> (scripts/area-damage-option.mjs)").toEqual([]);
  });

  it("the scan is not vacuous: it fails an unmarked call and a marker with no reason, passes the classified ones", () => {
    expect(callsIn("await applyBasicSaveDamage(roll, outcome, t, a);\n")).toEqual([{ line: 1, ok: false }]);
    expect(callsIn("await deps.applyBasicSaveDamage(roll, outcome, t, a); // not-area:\n")).toEqual([{ line: 1, ok: false }]);
    expect(callsIn("await deps.applyBasicSaveDamage(roll, outcome, t, a); // not-area: one target\n")).toEqual([{ line: 1, ok: true }]);
    expect(callsIn("await applyBasicSaveDamage(r, o, t, a, { rollOptions }); // area-option-from-caller: the caller's result\n")).toEqual([{ line: 1, ok: true }]);
    expect(callsIn("await applyBasicSaveDamage(r, o, t, a, { rollOptions }); // area-option-from-caller:\n")).toEqual([{ line: 1, ok: false }]);
    expect(callsIn("await applyBasicSaveDamage(roll, outcome, t, a, { rollOptions: areaDamageOptionsFor({ area: \"burst\" }) });\n")).toEqual([{ line: 1, ok: true }]);
    expect(callsIn("await applyBasicSaveDamage(\n  roll, outcome, t, a,\n  { rollOptions: areaDamageOptionsFor({ item }) },\n);\n")).toEqual([{ line: 1, ok: true }]);
  });

  it("the function definition and comment mentions are not calls", () => {
    expect(callsIn("export async function applyBasicSaveDamage(damageRoll, outcome) {}\n")).toEqual([]);
    expect(callsIn(" * rollSave, applyBasicSaveDamage(roll, outcome, t, a)\n// applyBasicSaveDamage(x)\n")).toEqual([]);
  });
});
