// #2728: a source-pin test must read the combat core through tests/helpers/combat-source.mjs, so a
// pin keeps seeing code the extraction series moves into a new module.  This guard fails on any test
// that still reads scripts/dungeon-combat.mjs as text on its own.
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const TESTS = fileURLToPath(new URL("./", import.meta.url));
/** The file routes its local read helper through the shared one (its definition now calls readScriptText). */
const ROUTED_HELPER = /\breadScriptText\s*\(/;

/**
 * Tests that read the core alone ON PURPOSE.  Each needs a one-line reason; add a name only with one.
 */
export const ALLOWLIST = {
  "combat-recursive-group.test.mjs": "structural: pins the core's own seam counts and the symbol graph of the file itself",
  "combat-state.test.mjs": "structural: pins the core's own wiring to the state leaf (balanced enter/leave counts)",
  "dungeon-combat-reexports.test.mjs": "structural: pins the core's export fixture (what stays, what moved and where)",
  "combat-symbol-graph.test.mjs": "structural: the symbol-graph tool's own line-count and report check of the core",
  "combat-ability-reactions-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-spell-executors-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-strike-reactions-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-death-and-movement-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-strike-executors-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-agent-turn-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-agent-loop-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-self-and-casts-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-npc-abilities-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-base-reactions-moved.test.mjs": "structural: pins which file declares each moved symbol, so it reads the core alone to prove the symbols left it",
  "combat-source-guard.test.mjs": "this guard: its scanner samples are inline strings that spell raw reads on purpose",
  "combat-source-helper.test.mjs": "the helper's own test: compares readCombatSource() against the raw core read",
  "finish-damage-by-sync.test.mjs": "per-file scan: lists each script file and asserts the callers per file, so a merged text would hide which file",
  "dungeon-combat-player-reactions.test.mjs": "per-file scan: SCANNED lists each file with its own expected reaction-seam rows",
  "module-roll-marker-sites.test.mjs": "per-file table: markers keyed by file name, scanned file by file",
};

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/^\s*(?:\/\/|\*).*$/gm, "");

/** The raw reads of the core in one test file's text: [{ kind, line }]. */
export function findRawCoreReads(text) {
  const code = stripComments(text);
  const found = [];
  // readFileSync(<anything up to the core's file name>): new URL(..), join(..), path.resolve(..), a template, a literal
  for (const m of code.matchAll(/\breadFileSync\s*\([^;]{0,200}?dungeon-combat\.mjs/g)) {
    found.push({ kind: "readFileSync", line: code.slice(0, m.index).split("\n").length });
  }
  // the core's path built for a read made elsewhere: const CORE = new URL("../scripts/dungeon-combat.mjs", import.meta.url).pathname
  for (const m of code.matchAll(/\b(?:new URL|join|resolve)\s*\([^;)]{0,120}?dungeon-combat\.mjs/g)) {
    if (!/\breadFileSync\s*\([^;]{0,200}?dungeon-combat\.mjs/.test(code.slice(Math.max(0, m.index - 60), m.index + m[0].length))) {
      found.push({ kind: "core path", line: code.slice(0, m.index).split("\n").length });
    }
  }
  // a local helper called with the core's name: src("dungeon-combat.mjs"), read("scripts/dungeon-combat.mjs"), text(`../scripts/...`)
  if (!ROUTED_HELPER.test(code)) {
    for (const m of code.matchAll(/\b(?:src|read|text|source|callers|load|readText)\(\s*(["'`])(?:\.\.\/)?(?:scripts\/)?dungeon-combat\.mjs\1/g)) {
      found.push({ kind: "local helper", line: code.slice(0, m.index).split("\n").length });
    }
  }
  return found;
}

describe("findRawCoreReads: the scanner itself (#2728)", () => {
  const raw = [
    'const src = readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8");',
    "const src = readFileSync(new URL('../scripts/dungeon-combat.mjs', import.meta.url), 'utf8');",
    'const s = readFileSync(join(SCRIPTS, "dungeon-combat.mjs"), "utf8");',
    'const s = readFileSync(join(ROOT, "scripts/dungeon-combat.mjs"), "utf8");',
    'const s = readFileSync(`${process.cwd()}/scripts/dungeon-combat.mjs`, "utf8");',
    'const s = readFileSync(path.resolve(__dirname, "..", "scripts", "dungeon-combat.mjs"), "utf8");',
    'const s = readFileSync(\n  new URL("../scripts/dungeon-combat.mjs", import.meta.url),\n  "utf8");',
    'expect(readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8")).toMatch(/x/);',
    'const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");\nexpect(src("dungeon-combat.mjs")).toMatch(/x/);',
    'expect(read("scripts/dungeon-combat.mjs")).toContain("x");',
    'const t = text(`../scripts/dungeon-combat.mjs`);',
    'const CORE = new URL("../scripts/dungeon-combat.mjs", import.meta.url).pathname;',
  ];
  for (const sample of raw) {
    it(`flags ${JSON.stringify(sample.slice(0, 70))}`, () => {
      expect(findRawCoreReads(sample).length).toBeGreaterThan(0);
    });
  }

  const clean = [
    'import { readCombatSource } from "./helpers/combat-source.mjs";\nconst src = readCombatSource();',
    'import { readScriptText } from "./helpers/combat-source.mjs";\nconst src = (f) => readScriptText(new URL(`../scripts/${f}`, import.meta.url));\nexpect(src("dungeon-combat.mjs")).toMatch(/x/);',
    'const s = readFileSync(new URL("../scripts/combat-leaves.mjs", import.meta.url), "utf8");',
    'import { resolveReactions } from "../scripts/dungeon-combat.mjs";',
    'const mod = await import("../scripts/dungeon-combat.mjs");',
    'vi.mock("../scripts/dungeon-combat.mjs", () => ({}));',
    '// const s = readFileSync(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8");',
    ' * readFileSync(new URL("../scripts/dungeon-combat.mjs"))',
    'it("dungeon-combat.mjs keeps only the call-throughs", () => {});',
    'const rows = [{ file: "dungeon-combat.mjs", fn: "x" }];',
  ];
  for (const sample of clean) {
    it(`passes ${JSON.stringify(sample.slice(0, 70))}`, () => {
      expect(findRawCoreReads(sample)).toEqual([]);
    });
  }
});

describe("every source-pin test reads the combat core through combat-source.mjs (#2728)", () => {
  const files = [
    ...readdirSync(TESTS).filter((f) => f.endsWith(".test.mjs")).map((f) => [f, join(TESTS, f)]),
    ...readdirSync(join(TESTS, "helpers")).filter((f) => f.endsWith(".mjs") && f !== "combat-source.mjs").map((f) => [`helpers/${f}`, join(TESTS, "helpers", f)]),
  ];

  it("finds the test files", () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it("no test outside the allowlist reads scripts/dungeon-combat.mjs as text on its own", () => {
    const bad = [];
    for (const [name, path] of files) {
      if (name in ALLOWLIST) continue;
      const hits = findRawCoreReads(readFileSync(path, "utf8"));
      if (hits.length) bad.push(`${name}: ${hits.map((h) => `${h.kind}@${h.line}`).join(", ")}`);
    }
    expect(bad, "read the core through readCombatSource()/readScriptText() from ./helpers/combat-source.mjs").toEqual([]);
  });

  for (const [name, reason] of Object.entries(ALLOWLIST)) {
    it(`allowlist entry ${name} exists and has a reason`, () => {
      expect(reason.length).toBeGreaterThan(10);
      expect(files.find(([n]) => n === name), `${name} exists`).toBeTruthy();
    });
  }
});
