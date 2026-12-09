# Go Dark Reveal to Hidden Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a wisp uses its named revealing attack while Invisible through Go Dark (hit or miss), add the native Hidden condition, and remove it, but only what the module added, when the creature changes square or elevation, stops being Invisible, or the combat ends.

**Architecture:** A new pure module `scripts/go-dark-reveal.mjs` (table match, trigger test, the reveal and clear transitions with injected deps) backed by `data/npc-go-dark-reveal.json`. `scripts/dungeon-combat.mjs` calls one helper, `maybeRevealGoDark`, at the same two Strike seams #1249 used (`maybeBreakStakePick`, near lines 12779 and 16851) and from a manual attack-roll `createChatMessage` handler; it also hosts the clear handlers. `scripts/module.mjs` registers the hooks, as it does for #1249. The helper is idempotent, so a roll seen by both paths reveals once.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-go-dark-reveal-design.md` (#1394; builds on #984)

## Global Constraints

- Reviewed table, pinned to the item text: each entry names the creature's Go Dark item (by `descriptionHash` of its text, from `scripts/npc-prose-table.mjs`) and the revealing attack (the Strike item's slug). Changed text disables that entry.
- Trigger: a Strike or attack roll with the named attack while the creature is Invisible, meaning the `go-dark` roll option is on (`actor.rollOptions.all["go-dark"] === true`, `rollOptionIsOn` in `scripts/npc-prose-toggle.mjs`) AND the actor carries the `invisible` condition. Hit or miss.
- Effect: `actor.increaseCondition("hidden")` and a `goDarkReveal` flag on the actor recording the token's grid cell and elevation at the reveal. If the actor already has Hidden from any source, add nothing and set no flag (so nothing is removed later). A public chat line "X's electricity gives away its position".
- Clear (removing the condition and the flag only when the flag is set): the token's grid cell or elevation changes (forced movement included; sub-cell snapping drift does not count); the actor's Invisible condition is deleted (Go Dark turned off, or any other end of Invisible); combat end. A Hidden the module did not add is never touched.
- A failed condition write is logged and nothing is flagged. The helper never throws, so the Strike result stands.
- Not in scope: per-observer hiding (#1424), other creatures' reveal rules, changing how Go Dark toggles.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/go-dark-reveal.mjs`, so Task 4 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **The shipped Go Dark prose table covers only the will-o'-wisp** (`data/npc-prose-abilities.json`, key `go-dark|will-o-wisp`, hash `0acd9f2b051865`). The spec names five wisps (will-o'-wisp, Urkhas, gloaming will-o'-wisp, Sacuishu, dread wisp). The reveal table here is its own and covers all five whose text the worker confirms, but for the other four the AI never turns Go Dark on (no prose entry), so the reveal fires only when a GM toggles the `go-dark` roll option by hand. Making those four AI-usable is a prose-table addition, not part of this ticket; the specifier is told.
- **Items.** The worker copies the five Go Dark action items and the five revealing attack items (shock attack for four, the draining touch Strike for the dread wisp) from the pf2e packs (`PF2E_SYSTEM_PACKS_DIR`, or `foundry-rest` against the live world) into `tests/fixtures/go-dark-reveal-slice.json`, and computes hashes from them. Only the will-o'-wisp's Go Dark text is committed today (in `tests/fixtures/npc-prose-audit.json`).
- **Invisible ends:** clearing on the deletion of the `invisible` condition item (a `deleteItem` hook) covers "Go Dark off" and any other end, and is simpler than watching the roll option.
- **Cell, not pixel:** the clear compares grid cells (`Math.round(x / grid)`), because `resnapDriftedTokens` and snap-to-grid can shift pixels without the creature moving.

## Review Focus

- A reveal when not Invisible, with a different Strike, or on a creature not in the table: nothing.
- A creature already Hidden from another source: no condition added, no flag, nothing removed when it moves.
- A miss and a critical failure: both reveal.
- The same roll seen by the Strike seam and the manual handler: revealed once.
- A one-pixel snap with no change of cell: stays Hidden. A real move or forced push: cleared.
- The `go-dark` option turned off by hand while the Hidden flag is set: cleared (the Invisible condition is deleted).
- Combat deleted or ended while revealed: cleared.
- A creature whose Hidden was removed by something else first: the flag clears on the next trigger without error.

---

### Task 1: Table, fixtures and the pure helper

**Files:**
- Create: `scripts/go-dark-reveal.mjs`, `data/npc-go-dark-reveal.json`, `tests/fixtures/go-dark-reveal-slice.json`
- Test: `tests/go-dark-reveal.test.mjs`

**Interfaces:**
- Consumes: `descriptionHash` from `scripts/npc-prose-table.mjs`; `rollOptionIsOn` from `scripts/npc-prose-toggle.mjs`.
- Produces:
  - `GO_DARK_REVEAL_FLAG = "goDarkReveal"`.
  - `goDarkRevealEntry(actor, table): { entry, goDarkItem } | null` (the actor holds an action named "Go Dark" whose text hash is in `table.entries[].goDarkHash`).
  - `revealsGoDark({ actor, item, entry }): boolean` (the used `item.slug` equals `entry.attackSlug`, the `go-dark` option is on and the actor has the `invisible` condition).
  - `revealGoDark({ actor, token }, deps): Promise<{ applied: boolean, reason?: string }>` (`deps`: `postChat(html)`; a pre-existing Hidden returns `{ applied: false, reason: "alreadyHidden" }`; a set flag returns `{ applied: false, reason: "alreadyRevealed" }`).
  - `shouldClearReveal({ flag, token, grid }): boolean` (cell or elevation differs from the flag).
  - `clearGoDarkReveal({ actor }, deps): Promise<boolean>` (removes Hidden only when the flag is set, then unsets the flag; each step isolated).
  - `loadGoDarkRevealTable()` (cached, never rejects, empty table disables the feature).

- [ ] **Step 1: Write the failing tests:** each fixture creature matches its entry and a one-word change to its Go Dark text, a missing Go Dark item, or a wrong attack slug yields null/false; `revealsGoDark` for on/off option, with and without the Invisible condition; `revealGoDark` adds the condition once, writes the flag with the token's cell and elevation, posts one chat line naming the actor, returns `alreadyHidden` for an actor with Hidden from elsewhere (no flag), `alreadyRevealed` on a second call, and a throwing `increaseCondition` returns `applied: false` with no flag; `shouldClearReveal` is false for the same cell with sub-cell pixel drift and true for a one-cell move or an elevation change; `clearGoDarkReveal` removes Hidden and the flag, and does nothing without the flag (a foreign Hidden stays).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/go-dark-reveal.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** The data file is `{ version, note, entries: [{ creature, goDarkHash, attackSlug, reviewer }] }`.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/go-dark-reveal.mjs data/npc-go-dark-reveal.json tests
git commit -m "feat: reviewed Go Dark reveal table and helpers (Refs #1394)"
```

### Task 2: Strike seams and the manual attack handler

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (new exported `maybeRevealGoDark(actor, item, deps)` and `handleManualGoDarkReveal(message, deps)` beside the #1249 helpers; one call after each of the two `maybeBreakStakePick` calls at the Strike seams)
- Modify: `scripts/module.mjs` (one `Hooks.on("createChatMessage", handleManualGoDarkReveal)` with a `#1394` comment, import added)
- Test: `tests/dungeon-combat-go-dark-reveal.test.mjs`

**Interfaces:**
- Consumes: Task 1. `maybeRevealGoDark` resolves the table (`cachedGoDarkRevealTable() ?? await loadGoDarkRevealTable()`), the token from `actor.getActiveTokens?.(false, true)?.[0]`, the grid from the scene, and never throws.

- [ ] **Step 1: Write the failing tests:** a module Strike with the shock attack while Invisible reveals on hit, miss and critical failure; a different Strike, or the attack while not Invisible, does not; `handleManualGoDarkReveal` reveals from an `attack-roll` chat message for the named attack (active GM only, any outcome), ignores damage rolls and other attacks and non-GM clients; the Strike seam and the manual handler seeing the same roll reveal once; the helper never throws (a deps failure is logged).
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-go-dark-reveal.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement**, mirroring `maybeBreakStakePick` and `handleManualStakePickBreak` (same speaker/item resolution).
- [ ] **Step 4: Run to verify pass:** `npx vitest run tests/dungeon-combat-go-dark-reveal.test.mjs tests/go-dark-reveal.test.mjs` Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/module.mjs tests/dungeon-combat-go-dark-reveal.test.mjs
git commit -m "feat: an Invisible wisp's revealing attack makes it Hidden (Refs #1394)"
```

### Task 3: Clearing the reveal

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (exported `handleGoDarkRevealTokenMoved(tokenDoc, changes)`, `handleGoDarkRevealInvisibleEnded(item)`, `clearGoDarkRevealsAtCombatEnd(combat)`)
- Modify: `scripts/module.mjs` (an `updateToken` hook, a `deleteItem` hook, and a call next to `endProseTogglesAtCombatEnd` in the combat-end sequence near line 1402)
- Test: `tests/dungeon-combat-go-dark-clear.test.mjs`

**Interfaces:**
- Consumes: `shouldClearReveal`, `clearGoDarkReveal`. All three handlers are active-GM only and never throw.

- [ ] **Step 1: Write the failing tests:** an `updateToken` carrying `x`, `y` or `elevation` changes that move the cell or elevation clears the reveal; a change that leaves the cell the same (pixel snap) and an update without position keys do not; deleting the actor's `invisible` condition clears it (and deleting another condition does not); the combat-end sweep clears every revealed actor in that combat and leaves unflagged actors alone; a foreign Hidden is never removed by any of the three; non-GM clients do nothing.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-go-dark-clear.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** and register the hooks.
- [ ] **Step 4: Run to verify pass:** same command plus Task 2's tests. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/module.mjs tests/dungeon-combat-go-dark-clear.test.mjs
git commit -m "feat: clear the Go Dark reveal on a move, on Invisible ending and at combat end (Refs #1394)"
```

### Task 4: Audit upkeep, architecture docs, full suite, version bump

**Files:**
- Modify: `data/npc-prose-abilities.json` (the will-o'-wisp Go Dark `limitations` entry about the shock reveal now points at #1394's reveal instead of "not modeled"; keep the hash and fixture), `tests/fixtures/npc-prose-audit.json` only if its golden changes, `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Reword the limitation and run the prose tests (`npx vitest run tests/npc-prose-table.test.mjs tests/dungeon-combat.npc-prose-wiring.test.mjs tests/dungeon-combat.npc-prose-execution.test.mjs`); the executor reports limitations to the GM, so adjust any test that asserts the old wording.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new `go-dark-reveal.mjs`, imported by `dungeon-combat.mjs`) and commit the doc.
- [ ] **Step 3: Full suite:** `npx vitest run` Expected: PASS.
- [ ] **Step 4:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 5: PR.** Body says "Refs #1394" (no closing keyword). It needs a live check (a wisp goes dark, shocks a character, appears Hidden, then moves and is unseen again), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open.
```bash
git add data docs module.json tests
git commit -m "chore: Go Dark limitation wording, architecture docs and version bump for #1394"
```
