# Hazard Parts: the Module Places and Links the Part Tokens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A parts hazard (Malevolent Mannequins, Telekinetic Swarm Trap) gets its full set of part tokens from its one world actor, placed in its module room, and every part is one combatant: generation places them, and a join tops up a short set. #3690 (random spawn at activation) builds nothing: no hazard needs it.

**Architecture:** A new leaf `scripts/hazard-part-placement.mjs` (`placeHazardParts`) creates the missing `count - existing` tokens from the anchor's own actor (`actor.getTokenDocument` plus `scene.createEmbeddedDocuments("Token")`) at free cells of the anchor's module room (`freeSpotInRect`, `scripts/placement.mjs`); `populateSlotTrap` (`scripts/dungeon-scene.mjs`) and `joinHazard` (`scripts/hazard-turn.mjs`) call it; `joinHazard` returns `"already"` for a sibling part token.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-hazard-part-placement-design.md` (Refs #3688, #3690, #3451, #3581).

**Depends on:** nothing unmerged (#3451 `bindParts` and #3581 part state are on `main`).

## Global Constraints

- **Placement:** `placeHazardParts(scene, anchorToken, row, { seed, deps }): Promise<{ created: string[], total: number } | null>` creates `row.parts.count - existing` tokens (existing = `bindParts`' own count of the anchor's actor's tokens in the anchor's module room), each from the anchor's own world actor so `actor.id` is shared (`bindParts` accepts them as they stand), copying the anchor's size (`width`, `height`), `disposition`, `hidden`, the `dungeonSlot`/`trapHazard` flags and naming it `row.parts.name`. Cells: `freeSpotInRect` over the room's grid rect with every occupied cell (tokens, walls, the anchor) in `occupied`; `freeSpotInRect` is a deterministic ring search from the rect centre (not random), so the same dungeon places the same way for the same occupancy; `seed` only picks among equal candidates through the dungeon's seeded rng if Task 1 finds ties worth breaking, otherwise it is unused. A part never goes on an occupied or wall square; no free cell: no token created, a console warning and the GM card (`null`).
- **Two call sites, one function:** generation: `populateSlotTrap` calls it after the spawn when the trap's reviewed routine row has `parts` (the row read through `routineFor`/the same table `hazardTurn` uses; a hazard with no row or no `parts` is untouched). Join-time top-up: `joinHazard` calls it before creating the combatant when the anchor's room holds fewer than `count` tokens of the actor. Too many tokens is never fixed (an extra token would be a guess, #3251): the routine stays a GM card.
- **One combatant per hazard:** `joinHazard` returns `{ joined: false, combatantId, reason: "already" }` when a sibling token of the same actor (`actor.id`) in the same module room already has a hazard combatant in this combat, so a second part token never becomes a second combatant.
- **Mid-encounter deletion:** the module never re-creates a token deleted during the fight; `bindParts` then returns null and the card reads "2 of 3 mannequin tokens found: place the third or delete the others" (the `why` text of `hazardTurn`'s GM card, a plain-words reason). A destroyed part stays on the map at 0 HP and is still bound.
- **Home positions:** each placed token's `home` for the stateful rows (#3581: `hazardPartState.home`) is its placement cell (`designateParts` already keeps an existing `home`; the new token's state is written with `home: { x, y }` at creation when the row is stateful).
- **#3690:** stated on both tickets: no activation-time spawn is built; the same function is the one to call if a hazard needs it later.
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| part token | an UNLINKED token (`actorLink` false) whose `token.actor` is a synthetic actor of the same world actor (`actor.id` equal) | n/a | hazard-parts.mjs:8 |
| anchor | the scene token the generator spawned: hidden, disposition 0, flags `{ dungeonSlot, trapHazard }` | n/a | dungeon-scene.mjs:1455 |
| room | the Tile `roomTileOf(scene, token)` (x, y, width, height in pixels) | n/a | hazard-area.mjs |
| grid | `scene.grid.size` px; cells `{ gx, gy }` | n/a | dungeon-scene.mjs:1590 |
| combatants | `combat.combatants` with the flag `hazardCombatant` and `tokenId` | n/a | hazard-turn.mjs:44 |
| row | `routineFor(actor).parts = { count, name, lostWhen? }` | `data/hazard-routines.json` | hazard-parts.mjs:25 |

## Review Focus

- A room with one token gets two more sharing the `actor.id`, and `bindParts` then returns 3; a second run places nothing (idempotent).
- A room with 4 tokens places nothing and stays a GM card; a room with no module room places nothing.
- Two part tokens that both trigger joins give one combatant.
- The placement never lands on an occupied cell, a wall or off the room, and the same dungeon places the same cells twice.
- A throwing token create is caught: no half-set is left silently (the card says how many were found).
- A hazard with no `parts` row and a single-token hazard are untouched.

## File Structure

- Create `scripts/hazard-part-placement.mjs`, `tests/hazard-part-placement.test.mjs`.
- Modify `scripts/dungeon-scene.mjs`, `scripts/hazard-turn.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend `tests/hazard-turn*.test.mjs`, the parts tests.

---

### Task 1: Live reads

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only live check** (ops-verifier or read-only REST query, no writes): (a) that an unlinked token created from the world actor (`actor.getTokenDocument()`) has `token.actor.id` equal to the anchor's (the spec's first task); (b) the live shape of the room Tile (`x`, `y`, `width`, `height`) against the `rect` cells `populateSlotTrap` is given, and which function turns one into the other; (c) whether the anchor token's `texture.src`/name come from the actor and so need no copy; (d) whether cell ties exist in practice (two candidates at equal ring distance) so the seed has a job.

### Task 2: The placement leaf

**Files:** Create `scripts/hazard-part-placement.mjs`, `tests/hazard-part-placement.test.mjs`.

**Interfaces:**
- Produces: `placeHazardParts(scene, anchorToken, row, { seed, deps }): Promise<{ created, total } | null>`; `missingPartCount(scene, anchorToken, row, combatants): number` (0 when none or too many); `roomRectOf(scene, anchorToken): { gx, gy, gw, gh } | null`.

- [ ] **Step 1: Write the failing tests** (an unlinked Malevolent Mannequins and Telekinetic Swarm Trap token with the real pack actors, scene stubs with `createEmbeddedDocuments`): a room with one token gets two more sharing `actor.id` and `bindParts` returns 3; a second run places nothing; a room with 4 tokens places nothing (`missingPartCount` 0); a seeded run gives the same cells twice and none occupied; no free cell creates nothing and returns null; a throwing create returns null without throwing; the new tokens copy size, disposition, hidden and the `dungeonSlot`/`trapHazard` flags and take the row's name; a stateful row's token gets `hazardPartState.home` at its cell.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-part-placement.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (imports `freeSpotInRect` from `placement.mjs`, `bindParts` and `roomTileOf` from the parts/area leaves; no combat core).
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3688): place a parts hazard's tokens from its one actor"`.

### Task 3: The call sites, one combatant, docs and the live check

**Files:** Modify `scripts/dungeon-scene.mjs`, `scripts/hazard-turn.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test `tests/hazard-turn*.test.mjs`, `tests/hazard-part-placement.test.mjs`.

- [ ] **Step 1: Write the failing tests:** `populateSlotTrap` for a parts trap creates the full set after the spawn and one for a non-parts trap is unchanged (a `createEmbeddedDocuments` spy); `joinHazard` tops up a short set before joining, never when there are too many, and returns `"already"` for a second part token (one combatant for two part-token joins); the mid-encounter card reads "2 of 3 mannequin tokens found: place the third or delete the others"; the existing `joinHazard` tests pass unchanged.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-turn*.test.mjs tests/hazard-part-placement.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** the call in `populateSlotTrap` after the spawn (parts rows only), the top-up and sibling check in `joinHazard`, the plain-words card reason in `hazardTurn`'s `why` for a part-count mismatch; imports only elsewhere.
- [ ] **Step 4: Run to verify pass:** the two test groups, the parts tests (`tests/hazard-parts*.test.mjs`), `tests/dungeon-scene*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-part-placement.mjs` imported by `dungeon-scene.mjs` and `hazard-turn.mjs`; the #3451 and #3581 paragraphs and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** generate a scratch room with a Malevolent Mannequins trap: three tokens share the actor, the routine binds and runs and the hazard is one combatant; delete one token before the encounter: the join tops it up; delete one mid-fight: the GM card names "2 of 3".
- [ ] **Step 7: Commit** `git commit -m "feat(#3688): the hazard parts are placed at generation and topped up on join"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); both tickets go to `verification`; the PR comment on #3690 states that no activation-time spawn was built.

## Self-review

- Spec coverage: the placement leaf from the one actor (Task 2); both call sites (Task 3); one combatant (Task 3); mid-encounter deletion keeps the card with the reason (Task 3); home positions (Task 2); #3690 stated (Global Constraints, Gate); the five spec tests (Tasks 2-3); the first task on the shared actor id (Task 1(a)).
- Found beyond the spec: `freeSpotInRect` is a deterministic ring search, not seeded, so "seeded" holds through determinism and the seed breaks ties only if Task 1(d) finds any; the module room is a Tile, so a tile-to-grid-rect step is needed (Task 1(b)).
- Left to code reads at implementation: Task 1's four results.
- Types: `placeHazardParts`, `missingPartCount`, `roomRectOf`, `bindParts`, `"already"` are named the same in every task.
