import { describe, it, expect } from "vitest";
import { exportsOf, relativeImports, importGraph, findCycles, combatModuleProblems, buildFixture, pinProblems, CORE } from "../tools/check-combat-modules.mjs";

describe("exportsOf (#2388)", () => {
  it("reads declarations, export lists, aliases, re-exports, default and destructuring", () => {
    const src = `
export function a() {}
export async function b() {}
export const c = 1;
export let d = 2;
export class E {}
const f = 1, g = 2;
export { f, g as h };
export { i, j as k } from "./other.mjs";
export const { m, n: o } = obj;
export default thing;
// export function commented() {}
/* export const blocked = 1; */
`;
    expect(exportsOf(src)).toEqual(["E", "a", "b", "c", "d", "default", "f", "h", "i", "k", "m", "o"].sort());
  });
  it("reports a star re-export instead of guessing its names", () => {
    expect(exportsOf('export * from "./x.mjs";\nexport function z() {}\n')).toEqual(["*:./x.mjs", "z"]);
  });
  it("does not take an indented or in-string `export` for an export", () => {
    expect(exportsOf('function f() {\n  const s = "export function nope() {}";\n  return s;\n}\n')).toEqual([]);
  });
});

describe("importGraph and findCycles", () => {
  const files = { "dungeon-combat.mjs": 'import { x } from "./combat-a.mjs";\nexport { y } from "./combat-b.mjs";\nimport z from "./not-combat.mjs";', "combat-a.mjs": 'import { q } from "./combat-b.mjs";', "combat-b.mjs": "export const y = 1;" };
  const read = (f) => files[f];
  const graph = importGraph("/x", Object.keys(files), read);
  it("keeps only the static relative imports among the given files, `export from` included", () => {
    expect([...graph.get("dungeon-combat.mjs")].sort()).toEqual(["combat-a.mjs", "combat-b.mjs"]);
    expect([...graph.get("combat-a.mjs")]).toEqual(["combat-b.mjs"]);
    expect(relativeImports('import "./side.mjs";\nimport { a } from "../up.mjs";\nimport v from "pkg";').sort()).toEqual(["../up.mjs", "./side.mjs"]);
  });
  it("finds a two-module cycle and ignores an acyclic graph", () => {
    expect(findCycles(graph)).toEqual([]);
    const cyc = new Map([["a", new Set(["b"])], ["b", new Set(["a"])], ["c", new Set(["a"])]]);
    expect(findCycles(cyc)).toEqual([["a", "b"]]);
    expect(findCycles(new Map([["s", new Set(["s"])]]))).toEqual([["s"]]);
  });
  it("flags a cluster module that imports the core, and a cycle through a cluster module", () => {
    const bad = importGraph("/x", [CORE, "combat-x.mjs"], (f) => (f === CORE ? 'import { a } from "./combat-x.mjs";' : 'import { b } from "./dungeon-combat.mjs";'));
    const problems = combatModuleProblems(bad);
    expect(problems.some((p) => p.includes("combat-x.mjs imports dungeon-combat.mjs"))).toBe(true);
    expect(problems.some((p) => p.startsWith("import cycle"))).toBe(true);
    expect(combatModuleProblems(graph)).toEqual([]);
  });
});

describe("buildFixture and pinProblems", () => {
  const sources = { "dungeon-combat.mjs": 'export function stays() {}\nexport { moved } from "./combat-x.mjs";\n', "combat-x.mjs": "export function moved() {}" };
  const fixture = buildFixture("/x", (f) => sources[f], Object.keys(sources));
  it("records every core export, with the module that defines the moved ones", () => {
    expect(fixture.exports).toEqual({ moved: "combat-x.mjs", stays: null });
  });
  it("passes when the core still exposes every name, the moved ones as the same binding", async () => {
    const moved = () => {};
    expect(await pinProblems(fixture, { stays() {}, moved }, async () => ({ moved }))).toEqual([]);
  });
  it("fails when a name is removed from the core", async () => {
    const problems = await pinProblems(fixture, { moved() {} }, async () => ({ moved() {} }));
    expect(problems.join("\n")).toContain("stays no longer resolves");
  });
  it("fails when a moved name is a different function from the new module's", async () => {
    const problems = await pinProblems(fixture, { stays() {}, moved() {} }, async () => ({ moved() {} }));
    expect(problems.join("\n")).toContain("not the same binding");
  });
});
