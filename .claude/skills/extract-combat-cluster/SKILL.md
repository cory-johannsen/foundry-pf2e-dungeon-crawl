---
name: extract-combat-cluster
description: Use when moving a cluster of code out of scripts/dungeon-combat.mjs into its own scripts/combat-<cluster>.mjs module (#2388). Gives the per-PR recipe, the guards to run (export pin, cycle check, symbol graph, load test) and what the PR description must say.
---

# Extract a combat cluster (#2388)

`scripts/dungeon-combat.mjs` is being decomposed one cluster per PR, with no behaviour change and no global
freeze. Plan: `docs/superpowers/plans/2026-12-13-dungeon-combat-decomposition.md`; spec:
`docs/superpowers/specs/2026-12-13-dungeon-combat-decomposition-design.md`; the cluster list and order:
`docs/dungeon-combat-clusters.md` (the owner-approved one, not a fresh guess).

## Rules

- Move code **verbatim** (no renames, refactors or reformatting beyond import paths). Moved symbols keep their names.
- **No upward imports.** A `combat-*.mjs` module never imports `./dungeon-combat.mjs`. If it needs a symbol that is
  still in the core, that symbol moves down first (its own foundation PR).
- **Re-exports.** Every export that leaves the core is re-exported from it
  (`export { a, b } from "./combat-<cluster>.mjs"`), so every `import ... from "./dungeon-combat.mjs"` still resolves to
  the same function.
- **Module-level state moves with all its readers and writers** (the report's state table lists who touches each
  binding). Never leave two instances of one `Map`/`Set`/`let`.
- New code goes into new or smaller modules, never into `dungeon-combat.mjs`.
- Work in your own worktree off `origin/main`; rebase onto the latest `main` right before you open the PR (other
  workers keep editing the core, and a moved range may have changed).

## Recipe

1. Read the cluster's row in `docs/dungeon-combat-clusters.md`. Run
   `node tools/combat-symbol-graph.mjs --needs <cluster>`: it lists what the cluster uses from outside it. Anything
   that is neither in an extracted module nor in a non-combat module must be extracted first (a foundation PR).
2. Create `scripts/combat-<cluster>.mjs`. Move the symbols in their original order with their comments; give the module
   the imports they need (non-combat modules and earlier combat modules only).
3. In `dungeon-combat.mjs` delete the moved range, add `export { <moved exports> } from "./combat-<cluster>.mjs"`, and
   `import { <moved non-exported symbols the core still uses> } from "./combat-<cluster>.mjs"` (export those from the new
   module).
4. Regenerate the guards' data and check them:
   - `node tools/check-combat-modules.mjs --write-fixture` (sets `movedTo` for each moved name in
     `tests/fixtures/dungeon-combat-exports.json`);
   - `node tools/check-combat-modules.mjs` (no cluster module imports the core, no cycle through one);
   - `node tools/combat-symbol-graph.mjs > docs/dungeon-combat-clusters.md` (the snapshot; `--check` shows the drift).
5. If the moved code registers hooks or has other load-time side effects, add `tests/combat-<cluster>-load.test.mjs`
   using `hooksRegisteredOnLoad` from `tests/helpers/combat-module-load.mjs`, and assert the registrations (event
   names, once each, order where it matters) are the ones the core made for this code before the move.
6. Run the targeted tests: `tests/dungeon-combat-reexports.test.mjs`, `tests/combat-module-cycles.test.mjs`,
   `tests/combat-symbol-graph.test.mjs`, the cluster's own test files, and every test file that imports a moved symbol
   by path (`grep -ln`). Test edits are limited to import paths. The full suite runs in CI as the `test` check; follow the
   Testing section of CLAUDE.md (no full local run).
7. Run the `update-architecture-docs` skill (the PR rewires `scripts/` imports) and commit `docs/architecture.md`.
8. Open the PR. The description names: the origin line ranges and symbol counts moved, the exports re-exported, the
   state bindings moved, the tickets known to touch those ranges (the dispatcher serialises only those), and
   "Refs #2388, stays open" (no closing keyword, not even negated). Merge with `--auto --squash` and an explicit
   `--subject/--body`. Versioning follows the Versioning section of CLAUDE.md (and the dispatcher's current rule).
9. Update the ticket's progress line in the same turn: clusters merged N of M, `dungeon-combat.mjs` line count.

## Pitfalls

- A pre-existing `combat-*.mjs` module (`combat-rewards.mjs`) is imported by the core; the fixture pins only what the
  core itself exports.
- A moved private symbol that a test imports by path: export it from the new module and re-export it from the core.
- The guards only fail on a removed or changed name; they do not catch behaviour. Move verbatim and let the cluster's
  own tests prove it.
