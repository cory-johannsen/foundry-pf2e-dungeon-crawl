# Drench Single-Square Variants Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Water Wisp and Weak Water Wisp can use Drench on a single 5-foot square (their own or an adjacent one holding a lit fire).

**Architecture:** `extinguishFires` gains an optional `squareFeet: 5`, mutually exclusive with `radiusFeet`. `scripts/fire-sources.mjs` gains pure square helpers. `scripts/npc-prose-abilities.mjs` emits one candidate per fire-bearing square (the Direct Halo pattern: `point` on the entry, slug suffix `:on:gx,gy`); `scripts/npc-prose-execute.mjs` re-resolves the chosen square's fires live and resolves them as today. Two new table entries.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-drench-single-square-design.md` (#1592)

## Global Constraints

- Text (Water Wisp, monster-core-2): "The wisp puts out all fires in a single 5-foot square. They extinguish non-magical fire of that size or smaller automatically and attempt to counteract magical fires (counteract modifier +6)." 1 action.
- The six emanation entries (`drench|water-mephit`, `water-scamp`, `living-waterfall`, `muraxi`, `tidal-master`, and the tsunami one) behave exactly as before.
- Entries are pinned by `descriptionHash`; a changed text disables only that entry.
- Out of scope: any range beyond the wisp's own square plus squares within 5 ft.
- Foundry 14 only. Deployment impact: none. Architecture impact: none expected (edits to existing files, no new import edge); the last task confirms with `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **The registry does record extent.** Every source from `fireSourcesOnScene` carries `width` and `height` in cells (`fire-sources.mjs`). So "that size or smaller" is decidable: a non-magical source with `width > 1` or `height > 1` is oversized and skipped with a note; a magical source of any size is counteracted (the text limits only the automatic part). The spec's "no extents" fallback is not needed.
- **Counteract data is already there**: `counteractFireSource` (`npc-prose-execute.mjs`) reads `source.casterDc`/`spellRank`; the +6 comes from the item's own Counteract enricher. No change.
- **Weak Water Wisp is not in the local `/home/cjohannsen/pf2e-data` packs** (only Water Wisp, `pathfinder-monster-core-2/water-wisp.json`). The worker finds the Weak Water Wisp item text (another pack, or the live world through the `foundry-rest` skill, read-only) before pinning its hash. If its wording cannot be found, ship Water Wisp only and report it on #1592.
- `fireSourcesNear`, `fireSourcesInEmanation` and `extinguishFire` are wired in `proseDeps()` at `dungeon-combat.mjs:22759`; the new dep goes there.

## Review Focus

- A fire in the wisp's own square, in each of the 8 adjacent squares, and in a square 2 away (not a candidate).
- Several fires in one square: one candidate counting them; the squares are ranked by fire count, ties by the wisp's own square first.
- A 2x2 non-magical fire is skipped with a note and the action is still spent only if something else was resolved (nothing else resolved means no candidate is offered for it at all).
- A magical fire of any size is counteracted, not skipped; an unlit source is ignored.
- The chosen square's fire went out between candidate and execution: the action is not spent and nothing breaks.
- `squareFeet` with `radiusFeet` in one step, `squareFeet: 10`, and neither field are rejected by both validators.

---

### Task 1: `squareFeet` in the table and schema, and the square helpers

**Files:**
- Modify: `scripts/npc-prose-table.mjs:129-131`, `data/schema/npc-prose-abilities.schema.json` (the `extinguishFires` branch near line 445), `scripts/fire-sources.mjs`
- Test: `tests/npc-prose-table.test.mjs`, `tests/fire-sources.test.mjs` (create if absent)

**Interfaces:**
- Produces in `fire-sources.mjs`:
  - `isOversizedFire(source): boolean`: `!source.magical && ((source.width ?? 1) > 1 || (source.height ?? 1) > 1)`.
  - `fireSquaresNear(sources, token, { gridSize = 100, gridDistanceFt = 5 }): Array<{ gx: number, gy: number, x: number, y: number, fires: Source[] }>`: every grid cell the token's footprint occupies or that lies within one cell (`squareFeet / gridDistanceFt`, passed as 1 for 5 ft: add a `squares = 1` option) of it, holding at least one lit source whose footprint covers the cell and that is not `isOversizedFire`; `x`/`y` the cell's top-left pixel; sorted by `fires.length` descending, then the token's own cells first, then `gy`, `gx`.
  - `fireSourcesInSquare(sources, { gx, gy }, { gridSize = 100 }): Source[]`: lit sources whose footprint covers the cell (oversized ones included, so the executor can note them).
- Step shape: `{ op: "extinguishFires", squareFeet: 5 }`.

- [x] **Step 1: Write failing tests.** Table: `{ op: "extinguishFires", squareFeet: 5 }` valid under both the hand validator and the JSON schema; `{ squareFeet: 5, radiusFeet: 5 }`, `{ squareFeet: 10 }`, `{}` each rejected with a message naming the field. Fire helpers: own square, adjacent square, 2-away square (absent), two fires in one square (count 2, ranked first), oversized non-magical (excluded from `fireSquaresNear`, present in `fireSourcesInSquare`), magical 2x2 (included), unlit (excluded).
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-table.test.mjs tests/fire-sources.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the validator branch (exactly one of `radiusFeet` positive number or `squareFeet === 5`), the schema `oneOf` split for the two shapes, and the helpers. Cell of a source is `floor(position / gridSize)`.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1592: squareFeet on extinguishFires and fire square helpers`.

### Task 2: Candidates and execution

**Files:**
- Modify: `scripts/npc-prose-abilities.mjs:119-125`, `scripts/npc-prose-execute.mjs:253-290`, `scripts/dungeon-combat.mjs` (`proseDeps`, near 22759)
- Test: `tests/npc-prose-execute-fire.test.mjs` (extend), `tests/npc-prose-abilities-fire-square.test.mjs`

**Interfaces:**
- Consumes: `fireSquaresNear`, `fireSourcesInSquare`, `isOversizedFire` (Task 1).
- Produces deps: `fireSquaresNear(combatant): Array<{ gx, gy, x, y, fires }>` and `fireSourcesInSquare(combatant, point: { x, y }): Source[]` on `proseDeps()` (point is the cell's top-left pixel; `gridSize` from the scene).
- Candidate: for a `squareFeet` entry, one `npcSelf` entry per square with `slug: "${slug}:on:${gx},${gy}"`, `point: { x, y }`, `summary: "${item.name}: extinguish ${n} fire(s) in the square at ${gx},${gy}"`; none when there are no squares. A `radiusFeet` entry is unchanged.

- [x] **Step 1: Write failing tests:** candidates for the review-focus placements (own, adjacent, none, ranking, oversized-only gives none); execution of a chosen square puts out a non-magical fire automatically, counteracts a magical one through the existing `counteractFireSource` path (rng stubbed), notes and skips an oversized non-magical fire, and throws `no lit fire in range` (action unspent) when the square holds nothing; the existing radius tests still pass untouched.
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-execute-fire.test.mjs tests/npc-prose-abilities-fire-square.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement.** In the abilities builder, branch on `fireStep.squareFeet` before the radius code and emit the per-square entries (copy the Direct Halo entry shape). In `runStep` `extinguishFires`: when `step.squareFeet`, `fires = deps.fireSourcesInSquare(combatant, ctx.candidate?.point) ?? []`, push a note `"<kind> is larger than a 5-foot square; not put out automatically"` for each `isOversizedFire` source and drop it from `fires`; if none remain throw the existing error; the rest of the loop is unchanged. Wire both deps in `proseDeps()` beside `fireSourcesNear`.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-prose-coverage.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1592: Drench single-square candidates and execution`.

### Task 3: Entries, audit and release

**Files:**
- Modify: `data/npc-prose-abilities.json` (append `drench|water-wisp` and `drench|weak-water-wisp`), any audit fixture or coverage list that names the wisps' Drench rows (`grep -l "Wisp" tests/fixtures/*.json tests/npc-prose*.test.mjs`; the ratchet tests `tests/npc-prose-coverage.test.mjs` and `tests/npc-prose-long-tail-coverage.test.mjs` say what is missing), `module.json`
- Test: `tests/npc-prose-coverage.test.mjs`, `tests/npc-prose-long-tail-coverage.test.mjs`

**Interfaces:**
- Entry shape: copy `drench|water-mephit` (`source: "pathfinder-monster-core-2"`, `cost: 1`, `requirements: []`, `steps: [{ op: "extinguishFires", squareFeet: 5 }]`, `limitations` naming that only registered fire sources are put out and that a non-magical fire larger than one square is skipped, `summary: "Drench: put out all fires in a single 5-foot square (non-magical ones that size or smaller automatically, magical ones by a counteract check)"`, a `reviewer` line, `fixture: { name: "Drench", cost: 1, descriptionHash }`). Each hash is `descriptionHash(item.system.description.value)` of its own real item (the two wordings differ).

- [x] **Step 1: Write failing tests:** the audit/coverage tests demand both entries (add the Weak Water Wisp item to the slice the coverage test reads once its text is found; see Planner findings).
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-coverage.test.mjs tests/npc-prose-long-tail-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Add** the two entries and update the fixtures and lists the tests name.
- [x] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** confirm with `update-architecture-docs` that no import edge changed (expected: none); fetch `origin/main`, bump `module.json` (patch); commit `#1592: Water Wisp and Weak Water Wisp Drench (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1592`, no closing keyword; the ticket moves to `verification` for a live check: a Water Wisp beside a tagged torch token puts it out.
