import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripSource, parseSymbols, symbolDeps, components, layers, assignBands, clusterNeeds, buildReport, BANDS } from "../tools/combat-symbol-graph.mjs";

import { SERIES_MODULES } from "./helpers/combat-source.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
// The symbols of the core PLUS every series module, counted with the same tokenizer.  Moving code conserves symbols, so this total
// only ever goes UP when new code lands: NEVER lower SERIES_SYMBOL_FLOOR (it was 387 after #2728 PR 5: core 215, base 68, ability 63,
// spell-executors 41).  Raise it when a PR adds symbols.  There is deliberately no floor on the core alone: the core is meant to shrink.
const SERIES_SYMBOL_FLOOR = 387;

const SAMPLE = `import { x } from "./x.mjs";

const SECRET = "a() b() c()"; // a() in a comment
/* block mentioning c() */
export function a(n) {
  return b(n - 1);
}

function b(n) {
  return n > 0 ? a(n) : 0;
}

export async function c() {
  return a(1) + \`value \${leaf()} and text a()\`;
}

function leaf() {
  return 1;
}

let counter = 0;
const cache = new Map();
const plain = 5;
function useState() {
  counter += 1;
  return cache.size + plain;
}

Hooks.on("ready", () => leaf());
`;

describe("stripSource", () => {
  it("blanks comments, strings and template text but keeps ${} code and line numbers", () => {
    const out = stripSource(SAMPLE);
    expect(out.split("\n")).toHaveLength(SAMPLE.split("\n").length);
    expect(out).not.toContain("in a comment");
    expect(out).not.toContain("block mentioning");
    expect(out).toContain("leaf()");
    expect(out).not.toContain("text a()");
  });
  it("does not take a division or a regex literal for a string start", () => {
    const out = stripSource("const r = /it's \"x\"/g;\nconst q = 4 / 2;\nfunction f() { return q; }\n");
    expect(out).toContain("function f()");
    expect(out).toContain("4 / 2");
  });
  it("handles nested templates", () => {
    const out = stripSource("const t = `a ${`b ${inner()} c`} d`;\nfunction inner() {}\n");
    expect(out).toContain("inner()");
    expect(out).toContain("function inner");
  });
});

describe("parseSymbols", () => {
  const symbols = parseSymbols(SAMPLE);
  const by = (n) => symbols.find((s) => s.name === n);
  it("finds functions, consts and lets with kind, export and state flags", () => {
    expect(by("a")).toMatchObject({ kind: "function", exported: true, state: false });
    expect(by("c")).toMatchObject({ kind: "function", exported: true });
    expect(by("b")).toMatchObject({ exported: false });
    expect(by("counter")).toMatchObject({ kind: "let", state: true });
    expect(by("cache")).toMatchObject({ kind: "const", state: true });
    expect(by("plain")).toMatchObject({ kind: "const", state: false });
  });
  it("gives each symbol its own line range, without the blank lines after it", () => {
    expect(by("a")).toMatchObject({ start: 5, end: 7 });
    expect(by("b")).toMatchObject({ start: 9, end: 11 });
  });
  it("records a load-time statement and skips imports", () => {
    const stmt = symbols.find((s) => s.kind === "statement");
    expect(stmt.name).toBe("<statement:29>");
    expect(symbols.find((s) => s.name === "x")).toBeUndefined();
  });
  it("counts an `export { a }` list as exporting the local symbol", () => {
    const syms = parseSymbols("function z() {}\nexport { z };\n");
    expect(syms.find((s) => s.name === "z").exported).toBe(true);
  });
  it("reads a destructuring declaration as several names", () => {
    const syms = parseSymbols("const { p, q: r } = obj();\n");
    expect(syms.map((s) => s.name)).toEqual(["p", "r"]);
  });
});

describe("symbolDeps, components, layers", () => {
  const symbols = parseSymbols(SAMPLE);
  const deps = symbolDeps(symbols, SAMPLE);
  it("a() and b() call each other: one component; c uses a", () => {
    const comps = components(deps).filter((c) => c.length > 1);
    expect(comps).toHaveLength(1);
    expect([...comps[0]].sort()).toEqual(["a", "b"]);
    expect(deps.get("c").has("a")).toBe(true);
  });
  it("identifiers in comments and strings are not dependencies; a ${} expression is", () => {
    expect(deps.get("c").has("leaf")).toBe(true);
    // `SECRET` mentions a(), b() and c() only inside a string and a comment
    expect(deps.get("SECRET").size).toBe(0);
  });
  it("a property access is not a reference; a symbol never depends on itself", () => {
    const src = "function a() {}\nfunction b() { return o.a + a(); }\nfunction c() { return o.a; }\n";
    const d = symbolDeps(parseSymbols(src), src);
    expect(d.get("b").has("a")).toBe(true);
    expect(d.get("c").has("a")).toBe(false);
    expect(d.get("a").has("a")).toBe(false);
  });
  it("a spread of a top-level symbol is a reference, in a call and an object spread alike (the first extraction PR lost one this way)", () => {
    const src = "const base = () => ({});\nconst more = { y: 1 };\nfunction f() { return { ...base(), ...more, o: o.base }; }\nfunction g() { return o.base; }\n";
    const d = symbolDeps(parseSymbols(src), src);
    expect([...d.get("f")].sort()).toEqual(["base", "more"]);
    expect(d.get("g").size).toBe(0);
  });
  it("layer 0 for no in-file deps; one more than the highest dependency; a cycle shares a layer", () => {
    const l = layers(deps);
    expect(l.get("leaf")).toBe(0);
    expect(l.get("a")).toBe(0);
    expect(l.get("b")).toBe(0);
    expect(l.get("c")).toBe(1);
    const src = "function x() { return y(); }\nfunction y() { return z(); }\nfunction z() { return 1; }\n";
    const l2 = layers(symbolDeps(parseSymbols(src), src));
    expect([l2.get("z"), l2.get("y"), l2.get("x")]).toEqual([0, 1, 2]);
  });
  it("copes with a deep chain without overflowing the stack", () => {
    const n = 5000;
    const src = Array.from({ length: n }, (_, i) => `function f${i}() { return ${i + 1 < n ? `f${i + 1}()` : "0"}; }`).join("\n");
    const l = layers(symbolDeps(parseSymbols(src), src));
    expect(l.get("f0")).toBe(n - 1);
  });
});

describe("bands and needs", () => {
  it("scales the ticket's 13 bands to the file length", () => {
    expect(BANDS).toHaveLength(13);
    const syms = [{ name: "first", start: 5 }, { name: "mid", start: 16000 }, { name: "last", start: 33000 }];
    const a = assignBands(syms, 33351);
    expect(a.get("first")).toBe("setup-core");
    expect(a.get("last")).toBe("sustained-effects");
    expect(a.get("mid")).toBe("agent-turns");
  });
  it("lists what a cluster uses from outside it and not yet extracted", () => {
    const src = "function core() {}\nfunction shared() { return core(); }\nfunction leaf() { return shared(); }\n";
    const symbols = parseSymbols(src);
    const deps = symbolDeps(symbols, src);
    const assignments = new Map([["core", "setup-core"], ["shared", "setup-core"], ["leaf", "sustained-effects"]]);
    expect(clusterNeeds("sustained-effects", symbols, deps, assignments)).toEqual(["shared"]);
    expect(clusterNeeds("sustained-effects", symbols, deps, assignments, new Set(["shared"]))).toEqual([]);
  });
});

describe("the report and --check", () => {
  const cli = (args) => spawnSync(process.execPath, [join(ROOT, "tools/combat-symbol-graph.mjs"), ...args], { encoding: "utf8" });
  it("is deterministic and has the sections the plan asks for", () => {
    const r = buildReport(SAMPLE, "sample.mjs");
    expect(buildReport(SAMPLE, "sample.mjs")).toBe(r);
    for (const h of ["## Counts", "## Strongly connected components", "## Layer histogram", "## Bands", "## Foundation list", "## Ordered cluster list", "## Module-level state", "## Size target"]) expect(r).toContain(h);
  });
  it("--check passes when the report file matches the source and fails when it does not", () => {
    const dir = mkdtempSync(join(tmpdir(), "csg-"));
    const src = join(dir, "sample.mjs");
    const rep = join(dir, "report.md");
    writeFileSync(src, SAMPLE);
    writeFileSync(rep, buildReport(SAMPLE, src));
    expect(cli(["--file", src, "--report", rep, "--check"]).status).toBe(0);
    writeFileSync(src, `${SAMPLE}\nfunction extra() {}\n`);
    expect(cli(["--file", src, "--report", rep, "--check"]).status).toBe(1);
  });
});

// The committed docs/dungeon-combat-clusters.md is deliberately NOT compared to the live file in the suite: workers keep
// editing dungeon-combat.mjs (no freeze), so such a test would turn main red on the next unrelated merge. Regenerate the
// report with the tool (`--check` reports the drift) when a cluster PR needs fresh numbers.
describe("the real dungeon-combat.mjs", () => {
  it("parses into symbols with a plausible shape (a guard on the tokenizer, not on the numbers)", () => {
    const src = readFileSync(join(ROOT, "scripts/dungeon-combat.mjs"), "utf8");
    const symbols = parseSymbols(src);
    // The core shrinks as clusters leave it (#2388, #2728), so the old floor of 300 is checked over the core PLUS every module of the
    // series (moving code conserves symbols; same tokenizer on each file), and the core alone gets one small fixed floor.
    const perModule = SERIES_MODULES.map((f) => [f, parseSymbols(readFileSync(join(ROOT, "scripts", f), "utf8")).length]);
    const total = symbols.length + perModule.reduce((n, [, c]) => n + c, 0);
    expect(total).toBeGreaterThanOrEqual(SERIES_SYMBOL_FLOOR); // dropping a module from the manifest, or deleting a moved symbol, trips this
    for (const [f, c] of perModule) expect(c, `${f} contributes no symbols`).toBeGreaterThanOrEqual(1);
    const names = new Set(symbols.map((s) => s.name));
    // #2728 PR 12: armAgentTimeout (the last seam function) left the core, which now DECLARES no symbol at all (parseSymbols finds only column-0
    // statements), so the core sentinel becomes: the module declares it and the core still holds its registerSeam line (the registration stays here).
    expect(symbols.filter((s) => s.kind !== "statement").map((s) => s.name)).toEqual([]);
    expect(parseSymbols(readFileSync(join(ROOT, "scripts/combat-agent-loop.mjs"), "utf8")).some((s) => s.name === "armAgentTimeout")).toBe(true);
    expect(readFileSync(join(ROOT, "scripts/dungeon-combat.mjs"), "utf8")).toContain('registerSeam("armAgentTimeout", armAgentTimeout);');
    expect(perModule.find(([f]) => f === "combat-self-and-casts.mjs")[1]).toBeGreaterThan(0);
    expect(parseSymbols(readFileSync(join(ROOT, "scripts/combat-self-and-casts.mjs"), "utf8")).some((s) => s.name === "executeNpcSelfCandidate")).toBe(true);
    // The dependency-depth check runs over the core PLUS every series module as one source (#2728): the core alone loses depth as its
    // layers leave it (PR 9 took it from 11 to 10), but the combined graph keeps every cross-module edge (35 deep after PR 9), so the
    // threshold of 10 is NOT lowered.
    const combined = [src, ...SERIES_MODULES.map((f) => readFileSync(join(ROOT, "scripts", f), "utf8"))].join("\n");
    const deps = symbolDeps(parseSymbols(combined), combined);
    const l = layers(deps);
    expect(Math.max(...l.values())).toBeGreaterThan(10);
  });
});
