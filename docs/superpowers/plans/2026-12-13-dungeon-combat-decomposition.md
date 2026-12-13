# Decompose `scripts/dungeon-combat.mjs` Implementation Plan (umbrella)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. This is an umbrella: Tasks 1 to 3 are the groundwork PRs, then each later task group is **one PR** that moves one cluster. Each PR is its own worker session and merge.

**Goal:** Shrink `scripts/dungeon-combat.mjs` (33,050 lines, 437 `export` lines, 1,236 top-level symbols) to the setup and orchestration core by moving cohesive clusters, unchanged, into their own modules, one cluster per PR, with no behaviour change and no global freeze.

**Architecture:** Bottom-up by dependency layer. A symbol-graph tool (Task 1) lists every top-level symbol, what it uses, its strongly connected component and its layer. A cluster module may import only already-extracted modules and non-combat modules, never `dungeon-combat.mjs`, so no cycle can arise; `dungeon-combat.mjs` re-exports every moved export so the 330 test files and the importing modules are untouched.

**Tech Stack:** Foundry VTT 14, Node 20 ESM, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-dungeon-combat-decomposition-design.md`; evidence in #2388's body; builds on `docs/architecture.md`, the `update-architecture-docs` skill and #2386's merge-time versioning.

## Global Constraints

- **No behaviour change.** A PR moves code verbatim (no renames, no refactors, no reformatting beyond import paths). The full suite passes with test edits only to import paths a PR must change. Moved symbols keep their names.
- **Re-exports.** Every export moved out of `dungeon-combat.mjs` is re-exported from it (`export { a, b } from "./combat-<cluster>.mjs"`), so `import ... from "./dungeon-combat.mjs"` still resolves to the same function. Non-exported moved symbols that other core code still uses are imported back into the core by name.
- **No upward imports.** A cluster module never imports `./dungeon-combat.mjs`. A symbol the cluster needs from the core is first moved down (into an earlier module) or the cluster waits until it is; the symbol-graph tool says which.
- **Module-level state moves with all its readers and writers** (the file has 48 module-level `let` or `new Map/Set` bindings; one 49-symbol strongly connected component exists and moves as one unit). A cluster is only extracted when its state is not shared with symbols that stay behind, or the sharing symbols move too.
- **Load behaviour is preserved.** Hook registrations and other load-time side effects in a moved cluster run when the new module loads, which happens when `dungeon-combat.mjs` imports it; the PR's load test asserts the same hooks are registered once, in the same relative order where order matters (`Hooks.on` order for `createChatMessage` handlers is listed in the test).
- **New code rule** (from the first PR on): new code goes into new or smaller modules, never `dungeon-combat.mjs`. The first PR adds a short "Combat code" note to CLAUDE.md; **the wording is the owner's to approve in that PR** (a peer message is not that approval).
- **Naming:** `scripts/combat-<cluster>.mjs`; the cluster names come from the symbol-graph report (Task 1), not from line ranges.
- **Every PR:** names the moved line ranges and symbol counts in its description; refreshes `docs/architecture.md` with `update-architecture-docs`; adds the re-export pin entries; runs the cycle check; gets a patch version from the assign-version job (no hand bump, #2386); "Refs #2388, stays open"; the ticket's progress line (clusters merged N of M, lines left) is updated in the same turn.
- **In-flight tickets:** no freeze. A ticket whose plan edits a moved region rebases onto the new module; the dispatcher serialises only those tickets (the PR description lists the moved ranges and the tickets known to touch them).
- **Done when:** `dungeon-combat.mjs` holds only setup and orchestration, is under the line target set in Task 1's report, and no cluster module imports it.
- Runtime change (`scripts/`, `tests/`, `tools/`, `docs/`): world reload after each update, no restart.

## Live shape of the fields read

This work moves code and reads no actor, item or spell data of its own; each moved function keeps reading what it read. The shapes that matter are the module's own: ES module export bindings (a re-export is a live binding to the same function object, checked by `Object.is` in the pin test) and Foundry hooks (`Hooks.on` handlers registered once at load). Task 1 confirms the counts below against `origin/main` and records them in the report.

| Fact | Planner measurement (origin/main, 2026-12-13) |
|---|---|
| file size | 33,050 lines; 437 lines starting `export`; 1,236 top-level symbols (functions, consts, classes) |
| module-level state bindings | 48 (`let` or `const x = new Map/Set`) |
| dependency structure | 1,180 strongly connected components, the largest of 49 symbols, the next 7; 23 layers; layer 0 (depends only on imports) 357 symbols |
| importers | 30 import statements of `dungeon-combat.mjs` under `scripts/` and `tools/`; 330 test files reference it |
| band coupling (13 bands of about 2,500 lines) | symbols used from other bands range from 17 (the sustained-effects band at the end) to 72 (the candidate-entry band); every band uses 22 to 143 symbols defined elsewhere in the file |

The last row is why the order is bottom-up by layer rather than leaf-by-line-range: even the leafiest band needs dozens of lower symbols that must already live in a module before it can leave the core without an upward import.

## Review Focus

- A moved export that disappears from `dungeon-combat.mjs` (the pin test fails on it) (Task 2).
- A cycle between combat modules, or a cluster module importing the core (Task 2's check).
- A load-time hook that stops registering or registers twice after a move (each PR's load test).
- A module-level `Map`/`Set`/`let` that ends up duplicated in two modules (the symbol-graph report flags shared state; each PR's test asserts one instance).
- Tests that import a moved private symbol by path (Task 3's recipe covers the fix: the symbol is exported from its new module and re-exported).

## Planner findings

- **Straight leaf-by-range extraction creates cycles immediately.** Even the leafiest band (sustained effects, the file's tail) uses 143 symbols defined earlier in the file; moving it while those stay in the core needs `import ... from "./dungeon-combat.mjs"`, a cycle. The plan therefore extracts a **foundation** first (the low layers other clusters need: readers, geometry, conditions, chat and flag helpers), then clusters on top, so every new module imports only modules that already exist.
- **The 49-symbol SCC** (and the 7-symbol one) are real mutual recursion; each moves as a unit, and the cluster that contains it is sized around it.
- **The spec's cluster order (leaf clusters first) is kept as the order of the cluster PRs,** but each cluster PR is preceded by whatever foundation PRs the symbol-graph report says it needs. The foundation PR count is not known until Task 1's report; the plan gives a bound (at most 8, each at most about 150 symbols) and the report fixes the list.
- **Load-order sensitivity:** the file has a single obvious top-level `Hooks.on` line but many registrations inside `Hooks.once` setup bodies and module registration in `module.mjs`; each PR's load test lists the hooks the moved code registers (there may be none).
- **`git blame` loss** is mitigated by PR descriptions recording origin line ranges (the spec's owner-review point).

---

### Task 1: The symbol-graph tool and the cluster report

**Files:**
- Create: `tools/combat-symbol-graph.mjs`, `docs/dungeon-combat-clusters.md` (the generated report, committed)
- Test: `tests/combat-symbol-graph.test.mjs` (new)

**Interfaces:**
- Produces: `parseSymbols(source) => [{ name, start, end, kind, exported, state }]` (top-level function, const, let, class declarations with line ranges; `state` true for `let` or `new Map/Set/WeakMap`); `symbolDeps(symbols, source) => Map<name, Set<name>>` (identifier references inside a symbol's range, comments stripped, to other top-level symbols); `components(deps) => string[][]` (Tarjan SCCs); `layers(deps) => Map<name, number>` (0 = depends on nothing in the file, over the condensation); `clusterReport(symbols, deps, assignments) => string` (markdown); CLI `node tools/combat-symbol-graph.mjs [--file scripts/dungeon-combat.mjs] [--check]` prints the report; `--check` exits non-zero when the current report differs from `docs/dungeon-combat-clusters.md`.

- [ ] **Step 1: Write the failing tests** on a small made-up source string: three functions where `a` calls `b` and `b` calls `a` form one SCC and `c` uses `a`; layers are 0 for a symbol with no in-file deps and one more than its highest dependency; an exported function and a `let counter = 0` are found with `exported` and `state` flags; identifiers in comments and strings are not counted as dependencies; a symbol used only in a template literal expression `${x}` is counted; `--check` passes when the file matches and fails when it does not.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/combat-symbol-graph.test.mjs` FAIL.
- [ ] **Step 3: Implement.** Node built-ins only. Use a tolerant tokenizer (strip `//`, `/* */`, string and template literal text but keep `${}` expressions); a regex declaration scan is acceptable for top-level symbols because the file's style puts declarations at column 0.
- [ ] **Step 4: Generate and read the report.** Run the tool on `origin/main`'s file and commit `docs/dungeon-combat-clusters.md` with: the confirmed counts (compare to the table above and note differences), the SCC list, the layer histogram, the 13 band clusters of the ticket map mapped onto symbols, the **foundation list** (the layer-0 to layer-N symbols used by more than one cluster, grouped by theme, at most 8 groups), the **ordered cluster list** (name, symbol count, line count, state bindings, what it needs from the foundation), the shared-state table, and the size target for the final core (computed from the setup and orchestration symbols plus 20 percent). **The owner reviews this report's cluster list and target in the Task 1 PR before Task 3 onward starts** (the PR carries a comment asking for the approval).
- [ ] **Step 5: Run to verify tests pass.** PASS.
- [ ] **Step 6: Commit** `feat(#2388): combat symbol graph and cluster report`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2388, stays open"), but **do not merge until the owner approves the cluster list**.

---

### Task 2: The guards (re-export pin, cycle check, load test helper)

**Files:**
- Create: `tools/check-combat-modules.mjs`, `tests/fixtures/dungeon-combat-exports.json` (every current export name of `dungeon-combat.mjs` with the module that defines it, generated), `tests/dungeon-combat-reexports.test.mjs`, `tests/combat-module-cycles.test.mjs`
- Test: those test files

**Interfaces:**
- Produces: `exportsOf(source) => string[]` (names exported by a module source: `export function/const/class/let` and `export { ... }` and `export { ... } from`); `importGraph(dir, files) => Map<file, Set<file>>` (relative `.mjs` imports only); `findCycles(graph) => string[][]`; the pin test asserts that for each name in the fixture, `import * as core from "../scripts/dungeon-combat.mjs"` exposes it and, for a name recorded as moved, `Object.is(core[name], (await import(movedModule))[name])`; the cycle test asserts `findCycles` over `scripts/combat-*.mjs` plus `dungeon-combat.mjs` finds no cycle that includes a `combat-*` module, and that no `combat-*.mjs` imports `./dungeon-combat.mjs`.
- Consumes: Task 1's tool for the symbol tables (the fixture is generated by a small script mode `node tools/check-combat-modules.mjs --write-fixture`).

- [ ] **Step 1: Write the failing tests:** `exportsOf` handles all four export forms on made-up sources; `findCycles` finds a two-module cycle and ignores acyclic graphs; the pin test fails when a name in the fixture is removed from a stub core; the cycle test fails on a stub `combat-x.mjs` that imports `./dungeon-combat.mjs`.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement,** generate the fixture from the current core (every name defined in `dungeon-combat.mjs` today, `movedTo: null`), and confirm the real tests pass against the real tree (no `combat-*` modules exist yet: the cycle test is vacuous until the first PR, which is fine).
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `test(#2388): combat export pin and cycle guards`.

---

### Task 3: The extraction recipe and the first PR's CLAUDE.md note

**Files:**
- Create: `.claude/skills/extract-combat-cluster/SKILL.md` (agent guidance for the recipe below; docs-only path)
- Modify: `CLAUDE.md` (the "Combat code" note, **wording for the owner's approval in this PR**)
- Test: none (guidance only)

**The recipe each cluster PR follows (the skill's body, one per-cluster step list):**
1. Read the cluster's row in `docs/dungeon-combat-clusters.md`; confirm its needs are all already in extracted modules or non-combat modules (the tool's `--needs <cluster>` mode lists what is missing; if anything is missing, extract that foundation piece first).
2. Create `scripts/combat-<cluster>.mjs`; move the symbols verbatim, in their original order, with their comments; give the new module the imports they need (from non-combat modules and earlier combat modules, never the core).
3. In `dungeon-combat.mjs`: delete the moved range, add `export { <moved exports> } from "./combat-<cluster>.mjs"` and `import { <moved non-exported symbols the core still uses> } from "./combat-<cluster>.mjs"` (exporting those symbols from the new module).
4. Update `tests/fixtures/dungeon-combat-exports.json` (`movedTo` for each moved name); run the pin, cycle and symbol-graph `--check` tests; regenerate `docs/dungeon-combat-clusters.md`.
5. Add the cluster's load test if it registers hooks (`tests/combat-<cluster>-load.test.mjs`: loads the module with a stub `Hooks` and asserts the same registrations once).
6. Run the targeted tests named in the PR (the cluster's own test files and the pin and cycle tests), plus one full suite on the branch (the project's rule: one per branch); no test edits except import paths.
7. Run `update-architecture-docs`; open the PR with the moved line ranges and symbol counts, the tickets known to touch them, "Refs #2388, stays open", `--auto` with an explicit `--subject/--body`; update the ticket progress line.

- [ ] **Step 1:** write the skill file with exactly the recipe above and the symbol-graph commands.
- [ ] **Step 2:** draft the CLAUDE.md "Combat code" note: "`scripts/dungeon-combat.mjs` is being decomposed (#2388). New code goes in a new or smaller module under `scripts/`, never in `dungeon-combat.mjs`; extraction PRs follow `.claude/skills/extract-combat-cluster`." and put it in the PR for the owner to approve or reword; **do not merge this PR until the owner approves the wording**.
- [ ] **Step 3: Commit** `docs(#2388): combat code rule and extraction recipe`.

---

### Task group 4: Foundation PRs (count and contents fixed by Task 1's report; at most 8)

Each foundation PR is one run of the recipe in Task 3 for one theme of low-layer shared symbols from the report's foundation list (the planner expects themes such as: scene geometry and distance, actor and item readers, condition and effect helpers, chat and whisper helpers, flag and turn-state accessors, targeting and opponent resolution; the report decides). Each ends with the module existing, the core re-exporting, and the pin, cycle and symbol-graph checks green.

- [ ] **Step 1 (per PR):** follow the Task 3 recipe for the foundation group.
- [ ] **Step 2 (per PR):** merge; update the ticket progress line (foundation PRs merged N of M).

### Task group 5: Cluster PRs in the spec's order (leaf clusters first)

One PR per cluster, each preceded by any missing foundation PR. The order follows the spec and the ticket map, with line ranges as of the report, to be refreshed from Task 1's report:

1. sustained effects and compulsion (file tail);
2. summoning, own-state, purge, corpses and souls;
3. feat executors (Spellstrike, charge, coordinated, mythic);
4. executors (cast/spell, damage, save, area, multi-strike, riders, dispel);
5. timed and self effects, maneuvers, antagonize, curses, turn state;
6. reactions to damage, strike and attack execution;
7. strike and move planning, carry, stride, trample, posture;
8. vocabulary and candidate entries, runes, kinetic, movement walk state;
9. death-triggered and other-creature reactions, own-event triggers, save and condition reactions, condition negation;
10. soul abilities, self/heal/area entries, corpses, maneuvers, feats;
11. external agent-controlled turn decisions, Swallow Whole and leaving the swallower;
12. non-player turn automation, spell scope, area and range helpers.

The setup, initiative and small per-creature special cases (the first band) stay in `dungeon-combat.mjs` as the core. A cluster that proves to share state with another (the report's shared-state table) merges into it or is extracted later; the report may reorder or merge entries and the owner approves that in Task 1's PR.

- [ ] **Step 1 (per PR):** follow the Task 3 recipe for the cluster.
- [ ] **Step 2 (per PR):** merge; update the ticket progress line (clusters merged N of M, `dungeon-combat.mjs` line count).

### Task 6: Close-out

- [ ] **Step 1:** when the core is under the target and the cycle test shows no `combat-*` module imports it, regenerate `docs/dungeon-combat-clusters.md`, run `update-architecture-docs`, and move the ticket to `verification`; the live check is the Gate's.

---

## Gate

- **Architecture impact:** every PR rewires imports; each refreshes `docs/architecture.md` in the same merge (a refresh alone is docs-only), and the cluster report is regenerated.
- **Deployment impact:** `scripts/` changes in every PR: world reload after each update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification` after the last PR):** after the final PR, reload a live world, run a short combat (a Strike, a spell, a reaction, a sustained effect, a summon) and confirm no console errors and the same chat output as before; the per-PR check is the full suite plus the pin, cycle and load tests.
- **Owner-review points:** (1) the cluster list and final size target in Task 1's report, approved before any extraction; (2) the CLAUDE.md "Combat code" note wording (Task 3); (3) moved code loses `git blame` continuity, mitigated by the PR descriptions.
