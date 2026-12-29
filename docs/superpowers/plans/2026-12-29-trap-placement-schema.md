# Trap Placement Schema Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `data/schema/trap-placement.schema.json` lists the fields #756 added (`pack`, `name`, `status`, `reason`) and mirrors the runtime rules, and a new test validates the shipped table against it and keeps it in step with the runtime validator.

**Architecture:** One schema edit and one new Ajv test. No script, data or loader change, no behaviour change.

**Tech Stack:** JSON Schema draft-07, Ajv (`new Ajv({ allErrors: true, strict: false })`, the repo pattern, e.g. `tests/afflictions-logic.test.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-trap-placement-schema-design.md` (#4167, PR #4218).

## Global Constraints

- Only `data/schema/trap-placement.schema.json` and the new `tests/trap-placement-schema.test.mjs` change (plus the plan's checkboxes). `data/trap-placement.json`, `scripts/trap-placement.mjs` and the loader are untouched.
- Schema `entry` gains: `pack` and `name` (string, `minLength` 1), `status` (`enum` `["on","off"]`), `reason` (string, `minLength` 6, matching the loader's "over 5 characters"). `trigger` and `textHash` stay as they are; `additionalProperties: false` stays.
- Rules mirrored: `dependencies` (`pack` requires `name`, `name` requires `pack`); `if` `status` is `off` `then` `required: ["reason"]`, `else` `reason` is not allowed (`not: { required: ["reason"] }`); a missing `status` means no `reason` (the `else` branch must also apply when `status` is absent: use `if: { required: ["status"], properties: { status: { const: "off" } } }`).
- The key format (`rowKey(pack, name)`) is not expressible in the schema; the test runs the runtime validator over the shipped table for it.
- Shipped table today: 122 rows (24 original, 90 `off` with `pack`/`name`/`reason`, 8 `on` with `pack`/`name` and no `reason`). The test asserts these counts so a table change is noticed and the test updated deliberately.
- Fixtures use made-up names for negative cases; the shipped table is read as-is (public repo precedent). Agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| `data/trap-placement.json` | `{ version, note?, traps: { [key]: entry } }`; key is the bare name (base pack `pf2e.hazards`) or `<pack>/<name>`; entry `{ tag, trigger, textHash, reviewer, minCells?, pack?, name?, status?, reason? }` | the shipped file and `validateTrapPlacementTable` (`scripts/trap-placement.mjs`) |
| Runtime field list | the literal array in `entryProblems`: `["tag","minCells","trigger","textHash","reviewer","pack","name","status","reason"]` | `scripts/trap-placement.mjs` |

The test reads the real file, not a hand-built copy.

## Review Focus

- The 98 adventure rows pass the schema and the runtime validator (Task 1 test).
- An `off` row with no `reason`, an `on` row (or a row with no `status`) with a `reason`, `pack` without `name`, an unknown field, a bad `status`, a 5-character `reason` are each rejected by Ajv (Task 1).
- A new field added to the runtime list but not the schema (or the reverse) fails the parity test (Task 1).
- A table edit that changes the row counts fails the count assertion with a clear message (Task 1).

## File Structure

- Modify `data/schema/trap-placement.schema.json`.
- Create `tests/trap-placement-schema.test.mjs`.

### Task 1: Schema and test

**Files:**
- Modify: `data/schema/trap-placement.schema.json`
- Create: `tests/trap-placement-schema.test.mjs`

**Interfaces:**
- Consumes: `validateTrapPlacementTable`, `rowKey`, `TRAP_TAGS`, `TRAP_TRIGGERS` from `scripts/trap-placement.mjs`.
- Produces: nothing other tasks use.

- [ ] **Step 1: Write the failing test** `tests/trap-placement-schema.test.mjs` (load JSON with `readFileSync` and `new URL("../…", import.meta.url)` as the afflictions test does):
  - `the shipped table validates against the schema`: `ajv.compile(schema)(table)` is true (print `ajv.errors` on failure), and `validateTrapPlacementTable(table).problems` is `[]`.
  - `the table has the rows #756 recorded`: 122 rows; counts by shape 24 (no `pack`), 90 (`status: "off"`, each with `pack`, `name`, `reason`), 8 (`status: "on"`, no `reason`).
  - `Ajv rejects` (each built by cloning one valid shipped adventure row and changing it, wrapped in `{ version: 1, traps: { k: row } }`): an `off` row without `reason`; an `on` row with a `reason`; a row with no `status` and a `reason`; `pack` without `name`; `name` without `pack`; an unknown field `colour`; `status: "maybe"`; a `reason` of 5 characters; an empty `pack`.
  - `Ajv accepts` a base row with none of the new fields, an `off` row with a 6-character reason and an `on` row with `pack`/`name`.
  - `the runtime validator agrees on every negative case`: `validateTrapPlacementTable` reports a problem for each of the same rows (the key set to `rowKey(pack, name)` where the row names a pack).
  - `parity`: the field list read from the runtime validator equals `Object.keys(schema.definitions.entry.properties)` as sets. The runtime list is the literal array in `entryProblems`; the test extracts it from `readFileSync("scripts/trap-placement.mjs")` with `/\[("tag"[^\]]*)\]\.includes\(k\)/` and fails loudly ("the runtime field list moved; update this test") when the pattern no longer matches. Also assert the schema's `tag` and `trigger` enums equal `TRAP_TAGS` and `TRAP_TRIGGERS`.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/trap-placement-schema.test.mjs`. Expected: FAIL (the shipped table does not validate; parity differs).

- [ ] **Step 3: Edit the schema** per the Global Constraints (properties, `dependencies`, the `if/then/else`). Keep the existing required list (`tag`, `trigger`, `textHash`, `reviewer`).

- [ ] **Step 4: Run the test** (as Step 2) plus `tests/trap-placement.test.mjs`, `tests/trap-placement-sites.test.mjs` and any test that reads `data/trap-placement.json` (`grep -ln "trap-placement" tests/*.test.mjs`). Expected: PASS.

- [ ] **Step 5: Commit** `chore(#4167): trap placement schema lists pack, name, status and reason`.

## Gate

- The new test and the trap-placement tests above pass.
- **Architecture impact:** none (no `scripts/` change, no imports).
- **Deployment impact:** `data/` and `tests/` change; no behaviour change, nothing different at runtime after a reload.
- No `module.json` change; the PR says "Refs #4167" with no closing keyword unless the owner wants the chore closed on merge (a chore with no live check can close at merge: the dispatcher decides).

## Self-review

- **Spec coverage:** four fields and their types (Step 3); the mirrored rules and the answer on `reason` (Step 3); the key format kept in the runtime validator and run by the test (Step 1); Ajv test, negative cases and parity (Step 1); only the schema and the test change.
- **Decisions beyond the spec:** the parity check reads the runtime field list by pattern from the source file, because the list is not exported and the spec forbids a script change; if it is exported later the test switches to the export. The row-count assertion pins today's 122/24/90/8 split.
- **Type consistency:** the field names, the `if/then/else` shape and the test names match the Global Constraints.
- **Proportion:** one task for a one-file schema change and its test.
