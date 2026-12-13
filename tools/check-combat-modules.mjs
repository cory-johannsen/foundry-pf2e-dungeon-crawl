#!/usr/bin/env node
/**
 * #2388: guards for the decomposition of `scripts/dungeon-combat.mjs`.
 *
 *   exportsOf(source)        the names a module exports (all `export` forms)
 *   importGraph(dir, files)  the static relative `.mjs` imports among `files` of `dir`
 *   findCycles(graph)        the import cycles (strongly connected sets of more than one file, or a self import)
 *   combatModuleFiles(dir)   `dungeon-combat.mjs` plus every `combat-*.mjs` in `dir`
 *
 * CLI:  node tools/check-combat-modules.mjs [--write-fixture]
 *   (no flag)         exit 1 when a combat-* module sits in a cycle or imports dungeon-combat.mjs
 *   --write-fixture   regenerate tests/fixtures/dungeon-combat-exports.json from the current tree: every export of
 *                     dungeon-combat.mjs and of each combat-*.mjs, with the module that defines it (null while it
 *                     is still defined in dungeon-combat.mjs)
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const CORE = "dungeon-combat.mjs";
export const FIXTURE_PATH = "tests/fixtures/dungeon-combat-exports.json";

/** The source with `//` and block comments blanked (strings are left: an `export` only counts at the start of a line). */
function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p) => p + " ".repeat(m.length - p.length));
}

/**
 * The names a module exports: `export function/async function/class/const/let/var NAME`, `export { a, b as c }`,
 * `export { a, b as c } from "./x.mjs"` (the exported names, `c` for an alias) and `export default` (as `default`).
 * `export * from` cannot be listed from the text and is reported as `*:<specifier>`.
 */
export function exportsOf(source) {
  const src = withoutComments(source);
  const names = new Set();
  for (const m of src.matchAll(/^export\s+(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of src.matchAll(/^export\s+(?:const|let|var)\s*[{[]([^}\]=]*)[}\]]/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.split(":").pop().split("=")[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
    }
  }
  for (const m of src.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(",")) {
      const p = part.trim();
      if (!p) continue;
      names.add(p.split(/\s+as\s+/).pop().trim());
    }
  }
  if (/^export\s+default\b/m.test(src)) names.add("default");
  for (const m of src.matchAll(/^export\s*\*\s*from\s*["']([^"']+)["']/gm)) names.add(`*:${m[1]}`);
  return [...names].sort();
}

/** The relative `.mjs` specifiers a module loads statically (`import ... from`, `import "x"`, `export ... from`). */
export function relativeImports(source) {
  const src = withoutComments(source);
  const out = new Set();
  for (const m of src.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s*["'](\.[^"']+)["']/gms)) out.add(m[1]);
  for (const m of src.matchAll(/^import\s*["'](\.[^"']+)["']/gm)) out.add(m[1]);
  return [...out];
}

/** `Map<file, Set<file>>` of the static relative imports between `files` (names within `dir`); imports of other files are left out. */
export function importGraph(dir, files, read = (f) => readFileSync(join(dir, f), "utf8")) {
  const known = new Set(files);
  const graph = new Map();
  for (const f of files) {
    const deps = new Set();
    for (const spec of relativeImports(read(f))) {
      const target = spec.replace(/^\.\//, "");
      if (known.has(target)) deps.add(target);
    }
    graph.set(f, deps);
  }
  return graph;
}

/** The import cycles of a graph: each a sorted array of files in one strongly connected set of more than one, or a file importing itself. */
export function findCycles(graph) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];
  let counter = 0;
  const visit = (v) => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!graph.has(w)) continue;
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), index.get(w)));
      }
    }
    if (low.get(v) === index.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || graph.get(v)?.has(v)) cycles.push(comp.sort());
    }
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

/** `dungeon-combat.mjs` and every `combat-*.mjs` in `dir`, sorted. */
export function combatModuleFiles(dir) {
  return [CORE, ...readdirSync(dir).filter((f) => /^combat-.+\.mjs$/.test(f))].sort();
}

/**
 * What is wrong with a set of combat modules: a list of strings, empty when fine. A combat-* module may not import
 * the core and may not sit in any cycle (a cycle that touches only non-combat modules is not this guard's business).
 */
export function combatModuleProblems(graph) {
  const problems = [];
  for (const [file, deps] of graph) if (file !== CORE && deps.has(CORE)) problems.push(`${file} imports ${CORE} (a cluster module never imports the core)`);
  for (const cycle of findCycles(graph)) if (cycle.some((f) => f !== CORE)) problems.push(`import cycle: ${cycle.join(" <-> ")}`);
  return problems;
}

/** The fixture body: `{ version, exports: { name: movedToModuleOrNull } }` for the combat modules in `dir`. */
export function buildFixture(dir, read = (f) => readFileSync(join(dir, f), "utf8"), files = combatModuleFiles(dir)) {
  const moved = new Map();
  for (const f of files.filter((x) => x !== CORE)) for (const name of exportsOf(read(f))) if (!moved.has(name)) moved.set(name, f);
  // only the core's own export surface is pinned: a combat-* module (combat-rewards.mjs predates this work) may export
  // more than the core re-exports, and those extra names are not the core's to keep
  const names = exportsOf(read(CORE)).filter((n) => !n.startsWith("*:"));
  const out = {};
  for (const n of names) out[n] = moved.get(n) ?? null;
  return { version: 1, note: "Every export of scripts/dungeon-combat.mjs; the value is the combat-*.mjs module that now defines it, or null while it is defined in dungeon-combat.mjs. Regenerate with `node tools/check-combat-modules.mjs --write-fixture` when a cluster PR moves code.", exports: out };
}

/**
 * What is wrong with the core's export surface against the fixture: a list of strings, empty when fine.
 * `core` is the namespace of dungeon-combat.mjs; `loadModule(file)` imports a combat-* module namespace. A name must still
 * resolve on the core, and one recorded as moved must be the very same binding (`Object.is`) as the new module's.
 */
export async function pinProblems(fixture, core, loadModule) {
  const problems = [];
  for (const [name, movedTo] of Object.entries(fixture.exports ?? {})) {
    if (!(name in core)) {
      problems.push(`${name} no longer resolves from ${CORE}${movedTo ? ` (moved to ${movedTo}: add \`export { ${name} } from "./${movedTo}"\`)` : " (restore the export, or if the removal is intended regenerate the fixture with `node tools/check-combat-modules.mjs --write-fixture`)"}`);
      continue;
    }
    if (movedTo) {
      const mod = await loadModule(movedTo);
      if (!Object.is(core[name], mod[name])) problems.push(`${name} from ${CORE} is not the same binding as ${movedTo}'s`);
    }
  }
  return problems;
}

function main(argv) {
  const dir = join(ROOT, "scripts");
  if (argv.includes("--write-fixture")) {
    writeFileSync(join(ROOT, FIXTURE_PATH), `${JSON.stringify(buildFixture(dir), null, 2)}\n`);
    return 0;
  }
  const problems = combatModuleProblems(importGraph(dir, combatModuleFiles(dir)));
  for (const p of problems) console.error(p);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
