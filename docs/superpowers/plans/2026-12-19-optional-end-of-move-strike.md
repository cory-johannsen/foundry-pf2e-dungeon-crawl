# Optional End-of-Move Strike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wailing Dive (Kongamato, Tamikan) and Water Sprint (Bog Strider) take their optional end-of-movement Strike whenever a target is in reach, and skip it otherwise, instead of the AI never taking it.

**Architecture:** `plan.strike` gains `optional: true` (same `limbs`, `timing: "end"`). A required end Strike keeps its current branch of `planNpcMove` (`combat-leaves-4.mjs` ~3640-3690) unchanged. For an **optional** one `planNpcMove` plans the move as the plain move (so the move-through save, the walk and `finishMoveSave` all still run) and **adds** `optionalStrike: { action }` to the returned `kind: "move"` plan when a ready Strike reaches the target from the last step, else `strikeSkipped: "no target in reach"` / `"no ready Strike"`. The executor, after the plain move and its effects, makes the Strike through the existing `executeNpcMoveStrike` (called with the steps already walked), so no Strike logic is duplicated.

**Plan departure from the spec (not a rules change, flagged for review):** the spec says an optional Strike with a target in reach returns the existing `kind: "strike"` plan. That plan skips `finishMoveSave` and the AI's `planned.walk` scoring (`combat-leaves-4.mjs` ~3886, `dungeon-combat.mjs` ~9084), so Wailing Dive's fly-over saves would not happen. This plan keeps `kind: "move"` and attaches the Strike, which preserves #2380's saves.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-optional-end-of-move-strike-design.md`. Refs #2809, #2380, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Wailing Dive, Kongamato** `0d209b26a2d71c` and **Tamikan** `127c2c9f4e39be` (2 actions): "The kongamato Flies while emitting a terrifying screech. Each creature the kongamato flies over must succeed at a Will save (DC 30; 37 for the Tamikan) or become Frightened 1 (Frightened 2 on a critical failure). After attempting their saves, the creatures are temporarily immune for 1 hour. At the end of their movement, the kongamato can make a beak Strike."
  - **Water Sprint, Bog Strider** `15ce36722e559f` (3 actions): "The bog strider Strides up to three times in a straight line across smooth water. They can make a single Strike against a creature at the end of this movement."
- **Where each is read (Tasks 1 and 3):** Wailing Dive is a reviewed row of the move-save table (#2380, `data/npc-move-save-abilities.json`, its descriptor built by `moveSaveDescriptor`, `npc-move-save.mjs` ~179); its row gains an optional `endStrike: { limb: "beak" }` field (validator: only a string slug) and `moveSaveDescriptor` builds `plan.strike = { limbs: [limb], timing: "end", optional: true }` from it instead of `strike: null`; the row's GM note ("the module does not plan it") is removed. Water Sprint is read by the parser: two reviewed sentence forms added to `scripts/npc-move-parse.mjs` next to `CONDITIONAL_STRIKE_SENTENCE` (~132), each producing `plan.strike = { limbs, timing: "end", optional: true }`: `OPTIONAL_END_STRIKE_SENTENCE = ^At the end of (?:their|its) movement, <subject> can make an? <limb> Strike\.?$` and `OPTIONAL_SINGLE_STRIKE_SENTENCE = ^(?:They|It) can make a single Strike against a creature at the end of this movement\.?$` (limbs `[]` = any melee Strike). **A reviewed-text-only gate** (`reviewedIds`, as `flying-leap` ~396): the sentences parse only for the reviewed ids `wailing-dive` and `water-sprint` (matched by `descriptionHash` through the existing reviewed-id mechanism), so any other creature's text stays unparsed; the existing conditional sentence keeps its **required** Strike. (Task 3 Step 1 checks whether Wailing Dive's remaining sentences parse at all or the move-save row is the only reader; if the move-save row is the only reader the first sentence form is not added.)
- **Planning (Task 2):** for `plan.strike.optional` and posture `approach`: plan the plain move (the existing `!plan.strike` branch semantics: budget, walk, `straightLine`, move-save scoring); after the walk, `npcMoveStrikeActions(actor, limbs, gridDistanceFt)`: none ready -> `strikeSkipped: "no ready Strike"`; otherwise `npcMoveStrikeFrom(...)` from the last step (or the start when the walk has no steps): found -> `optionalStrike: { action }`, else `strikeSkipped: "no target in reach"`. The result is always `ok: true, kind: "move", budget, walk, ...`; the required-Strike branch still fails with `out-of-reach` / `no-ready-strike`, unchanged. An optional-strike move whose plain move is itself impossible fails as a plain move does.
- **Execution (Task 2):** `dungeon-combat.mjs` ~9084 after `finishMoveSave` (and the other post-move steps): **one call-through line** `if (planned.optionalStrike) await takeOptionalEndStrike(...)`, implemented in the existing helper path as `executeNpcMoveStrike(combat, combatant, candidate, { ...planned, kind: "strike", steps: [], start: here, action: planned.optionalStrike.action }, plan, result, target, opts)` so the Strike uses the real MAP, damage, riders and card; a `strikeSkipped` plan sets `result.strikeSkipped` to its string (the display already prints "no Strike (...)", `agent-action-display.mjs` ~246). The Strike is taken only if the mover is still alive and not disrupted (`walk.disrupted`).
- **AI:** the optional Strike changes nothing about how the move is offered or scored (the movement has value of its own); `hits` scoring stays on the path.
- **Display:** the card names the move, the effects on creatures flown over, and either the Strike or the skip.
- **Left out:** Rolling Charge (Living Boulder, its Strike also gains Knockdown) and Aquatic Dash (Merfolk Warrior, two alternative patterns).
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2809, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| move descriptor | n/a | `{ cost, frequency, rechargeFormula, mode, plan }` as `moveSaveDescriptor` builds it; Task 1 Step 1 prints a live Kongamato's and a Bog Strider's descriptors (`npcMoveDescriptorFor`) |
| ready Strikes | `melee` items | `npcMoveStrikeActions(actor, limbs, gridDistanceFt)` over the live actor: the beak slug on a Kongamato (printed in Step 1) |
| token cells | n/a | `tokenCell(token, gridSize)` `{ gx, gy }`; the last walk step as a cell, as `planNpcMove` already reads |
| ability item | `type: "action"`, `actions.value` 2 or 3 | same live; hashes printed in Step 1 |

Type branches: target in reach versus out of reach at the last step; no ready Strike; the required Sudden Charge Strike unchanged; a changed text unparsed.

## Review Focus

- Wailing Dive still rolls its fly-over saves when the Strike is taken, and also when it is skipped (Task 2).
- The Strike is taken whenever a target is in reach at the end of the move and skipped (with the reason) otherwise; it uses the real MAP and card (Task 2).
- Sudden Charge-style required Strikes still fail with `out-of-reach` when nothing is in reach (Task 2).
- A changed or unlisted text is not parsed with the optional sentence (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test builds a live-shaped Kongamato and Bog Strider with a target, runs the real descriptor, `planNpcMove` and the executor path (stubbed dice and saves), and must **fail** while the flag, the plan field or the call-through line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** making the optional Strike required (Task 2); dropping `finishMoveSave` when the Strike is taken (Task 2); parsing the sentence for an unreviewed id (Task 3); changed hash (Task 1).

---

### Task 1: The move-save row and descriptor

**Files:** Modify `scripts/npc-move-save.mjs` (validator `endStrike`, `moveSaveDescriptor`), `data/npc-move-save-abilities.json` (the two Wailing Dive rows gain `endStrike`, their GM note removed). Test: `tests/npc-move-save-end-strike.test.mjs`; regression `tests/npc-move-save*.test.mjs`.

- [x] **Step 1 (live gate, read-only):** print the three hashes (expect those above; a mismatch stops the task), a live Kongamato's beak Strike slug and both move descriptors; paste on #2809.
- [x] **Step 2: Write the failing tests:** both rows validate with `endStrike`; a non-slug is rejected; the descriptor carries `strike { limbs: ["beak"], timing: "end", optional: true }`; the other move-save rows still carry `strike: null`; a changed text drops the row. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/npc-move-save-end-strike.test.mjs tests/npc-move-save*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2809: Wailing Dive's optional beak Strike in the descriptor`).

### Task 2: Planning and execution

**Files:** Modify `scripts/combat-leaves-4.mjs` (`planNpcMove`: the optional branch), `scripts/dungeon-combat.mjs` (**one call-through line** after the post-move steps ~9084), `scripts/agent-action-display.mjs` only if the skip text needs a new reason. Test: `tests/plan-npc-move-optional-strike.test.mjs`, `tests/npc-move-optional-strike-execution.test.mjs`; regression `tests/plan-npc-move*.test.mjs`, `tests/npc-move*.test.mjs`.

**Interfaces:** `planNpcMove(...)` for an optional plan returns `{ ok: true, kind: "move", budget, walk, optionalStrike?: { action }, strikeSkipped?: string }`.

- [x] **Step 1: Write the failing tests** (Review Focus lines 1-3, live-shaped descriptor and token cells beside the compendium shape): target in reach gives `optionalStrike`, none in reach gives `strikeSkipped`, no ready Strike gives `strikeSkipped`; Sudden Charge's required Strike still returns `out-of-reach`; Wailing Dive's saves run on both paths; the Strike runs once with the turn's MAP; a disrupted or defeated mover takes no Strike. FAIL.
- [x] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/plan-npc-move-optional-strike.test.mjs tests/npc-move-optional-strike-execution.test.mjs tests/plan-npc-move*.test.mjs tests/npc-move*.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#2809: plan and take the optional end Strike`).

### Task 3: Water Sprint's reviewed sentences

> **Worker note (#2809):** Step 1 found that Water Sprint's FIRST sentence ("Strides up to three times in a straight line across smooth water") is not in the move grammar, and a land Stride cannot enter `water` terrain (`terrain-modes.mjs`), so the ability cannot be modelled without inventing a surface-of-water movement. It stays unparsed (fail-closed); Wailing Dive is read only by the move-save row, so no sentence form is added either. Task 3 is the pin tests and the README limit; no parser change.

**Files:** Modify `scripts/npc-move-parse.mjs` (the sentence forms, `reviewedIds` gate, the parse branch ~917). Test: `tests/npc-move-parse-optional-strike.test.mjs`; regression `tests/npc-move-parse*.test.mjs`.

- [x] **Step 1 (live gate, read-only):** parse the three texts with the real parser and print the descriptors (Water Sprint's first sentence and `straightLine`, Wailing Dive's); paste on #2809.
- [x] **Step 2: Write the failing tests:** Water Sprint parses to a move plan with `straightLine` and the optional Strike (limbs `[]`); another creature's identical sentence with an unreviewed hash does not parse; the required conditional sentence is unchanged. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/npc-move-parse-optional-strike.test.mjs tests/npc-move-parse*.test.mjs tests/npc-self-parse-coverage.test.mjs`. PASS (regenerate the self-parse coverage golden only if the audit's counts legitimately change, and say so in the PR).
- [x] **Step 5: Commit** (`#2809: Water Sprint's optional Strike sentence`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`, only if imports changed); Test `tests/optional-end-strike-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** run `update-architecture-docs`; no new file is expected, so refresh only if imports changed.
- [ ] **Step 6 (live, verification):** a Kongamato Wailing Dives over PCs and ends beside one (fly-over saves and the beak Strike), and once with none in reach (saves, "no Strike"); a Bog Strider Water Sprint. Note results on the ticket. **Step 7: Commit** (`#2809: wire the optional end Strike`).

---

## Gate

- **Architecture impact:** none expected (no new file); Task 4 Step 5 refreshes `docs/architecture.md` only if imports changed (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) the Strike is taken whenever a target is in reach (the module has no reason to decline a free attack), skipped otherwise; (2) **plan departure:** the optional Strike rides on the plain `kind: "move"` plan, not the `kind: "strike"` plan, so #2380's fly-over saves still run (explained above); (3) Rolling Charge and Aquatic Dash stay out; (4) Wailing Dive is read by the move-save row, Water Sprint by the parser.
- **Ordering:** 1, 2, 3 in order, 4 last. `combat-leaves-4.mjs`, `dungeon-combat.mjs` and `npc-move-parse.mjs` seams overlap other open plans (#2691): run one at a time.
