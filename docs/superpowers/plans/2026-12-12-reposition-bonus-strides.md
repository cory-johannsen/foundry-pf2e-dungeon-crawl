# Reposition For Bonus Stride-And-Strike Entries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Offer the `reposition` posture for plain Stride-and-Strike entries (`plan.strike`) that carry a `strikeDamageBonus`, against an opponent already in melee reach, when a real first Stride of at least one square ends in reach on a free cell; the Strike then applies the bonus.

**Architecture:** Extend `planNpcMove`'s strike branch (`scripts/dungeon-combat.mjs`) with a `reposition` case built on the existing `planRepositionWalk` (#1564), add `reposition` to the posture list `buildNpcMoveEntries` tries for bonus entries, let `buildNpcMoveVocabulary` (`scripts/agent-candidates.mjs`) pass it through, and word it in `describeNpcMove` (`scripts/npc-move-parse.mjs`). `executeNpcMoveStrike` already walks `planned.steps` and applies `plan.strikeDamageBonus`, so it needs no new path.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-reposition-bonus-strides-design.md`; builds on #1564 (`planChainReposition`, `planRepositionWalk`) and #1345 (`applyStrikeDamageBonus`).

## Global Constraints

- Scope: an entry whose `plan.strike` is set (not `strideStrikes`/`strideStrikeChain`, which #1564 already covers) and whose `plan.strikeDamageBonus` is non-null (the pack's "Strides and makes a horns/claw Strike with a +4 (or +2) circumstance bonus to damage" family, about ten creatures). Entries with no bonus, chain entries and every other posture are unchanged.
- Offered only when the target is **already in melee reach** of the start cell (`npcMoveStrikeFrom` at the start) AND `planRepositionWalk` finds a walk of at least one square, within the move budget, ending on a free cell from which `npcMoveStrikeFrom` still reaches the target, under the same terrain, edge-blocking and token-occupancy rules as an approach. Otherwise `planNpcMove` returns `{ ok: false, reason }` (`"not-in-reach"` when not adjacent, the walk's status otherwise) and nothing is offered.
- The planned result is `{ ok: true, kind: "strike", budget, start, steps: <walk steps>, action: <the strike action at the end cell>, retreatSquares: 0, reposition: true }`, the same shape `executeNpcMoveStrike` already runs. The `already-in-reach` refusal for `approach` stays exactly as it is.
- Decision: the AI model only. `npcMove` candidates exist only from the model's picks (`buildNpcMoveCandidates` returns none without `picks`), so the fallback heuristic never selects `reposition`; a test pins that.
- Display: `describeNpcMove` words it as "circles <target>, then Strikes with +<amount> circumstance damage" (the amount from `plan.strikeDamageBonus.amount`). Reactions and the damage bonus follow the existing Stride and `applyStrikeDamageBonus` handling.
- Left out: retreat postures for these entries and an automatic rule for when the bonus is worth two actions.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2159, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium: the pack texts "Strides and makes a horns Strike with a +4 circumstance bonus to damage" (5 creatures), claw (4), claw +2 (1); parsed by `parseMovementAbility`. Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / parsed shape | Live shape |
|---|---|---|
| `plan.strike` | `{ limbs: [names], timing: "end" \| "any" }` | the same object on the cached parsed descriptor; `limbs` an Array of strings |
| `plan.strikeDamageBonus` | `{ amount: Number, type: string }` or `null` (set at `npc-move-parse.mjs:589`) | the same; the `type` string is the bonus's damage-type word (for example `"circumstance"`) |
| candidate `posture` | `"approach" \| "retreat" \| "hitAndRun" \| "reposition"` strings | the same; the id is `npcMove:<itemId>:<posture>:<targetId>` so `reposition` is its own candidate |
| tokens | n/a | `combatant.token` a TokenDocument with `x`, `y`, `width`, `height`; cells via `tokenCell(token, gridSize)`; `planRepositionWalk(...).path` an Array of cells |
| strike actions | n/a | `npcMoveStrikeActions(actor, limbs, gridDistanceFt)` returns the actor's live `system.actions` strikes filtered by limb; `.slug` names the action |

Type branches: bonus vs no bonus; target in reach vs farther; a free 1+ square cell in reach vs boxed in; `timing: "end"` vs `"any"`; the model's pick vs no pick. Each is in the tests.

## Review Focus

- A boxed-in mover (no free cell in reach) is not offered `reposition` (Task 1).
- A bonus entry still gets `approach` for a farther target and never `reposition` there (Task 1).
- A no-bonus `plan.strike` entry, a chain entry and a non-move entry get no new posture (Tasks 1, 2).
- The bonus is applied on the Strike after the Stride (Task 2).
- The fallback never picks it (Task 2).

## Planner findings

- **The executor needs no change:** `executeNpcMoveStrike` walks `planned.steps` and applies `plan.strikeDamageBonus` already (`dungeon-combat.mjs` ~20514); the plan only has to produce a `kind: "strike"` result with the walk's steps.
- **The vocabulary needs no new flag:** `strikeOptions` is built from `planNpcMove` results (`buildNpcMoveEntries` ~19672), and `buildNpcMoveVocabulary` passes `strikeOptions` through for `kind: "strike"`; the spec's `bonus: true` flag is carried by the entry's `strikeOptions` containing a `reposition` option, so no extra field is read from the plan in the vocabulary (the entry already comes from the plan).
- **Fallback:** `npcMove` candidates require model `picks`, so no heuristic can choose `reposition`.
- **Rarity:** only the model spends the extra action, so these moves may be rare (the spec's owner-review point).

---

### Task 1: Plan the reposition and offer it

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`planNpcMove` strike branch ~19322-19340; `buildNpcMoveEntries` posture list ~19672)
- Test: `tests/dungeon-combat-npc-reposition.test.mjs` (extend)

**Interfaces:**
- Produces: `planNpcMove(combat, combatant, descriptor, "reposition", target)` for a `plan.strike` plan with `strikeDamageBonus` returning the strike-kind result above; `buildNpcMoveEntries` adds `"reposition"` to `postures` when `plan.strikeDamageBonus` is set (`["approach", "reposition"]`, or with `hitAndRun` for `timing: "any"`).
- Consumes: `planRepositionWalk(combat, combatant, target, speedSquares, { mode, inReach })`, `npcMoveStrikeFrom`, `npcMoveStrikeActions`.

- [x] **Step 1 (live gate, worker, read-only):** on the live world print a bonus creature's parsed descriptor `plan.strike` and `plan.strikeDamageBonus` (one of the pack horns creatures) to confirm both shapes; record on the ticket.
- [x] **Step 2: Write the failing tests** (the existing reposition test's fixtures, plus a compendium-shaped and a live-shaped descriptor): a bonus entry adjacent to the target with a free neighbouring cell in reach gets an `ok` strike-kind `reposition` plan with at least one step ending on a free cell still in reach and `retreatSquares: 0`; the same entry and a farther target gets `approach` and `reposition` returns `not-in-reach`; boxed in (every in-reach cell occupied or walled) gives `{ ok: false }`; `approach` against an adjacent target still returns `already-in-reach`; a no-bonus `plan.strike` entry returns `posture` for `reposition`; a chain entry still goes through `planChainReposition`; `buildNpcMoveEntries` lists a `reposition` strike option for the adjacent target of a bonus entry and none for a no-bonus entry.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-npc-reposition.test.mjs` FAIL.
- [x] **Step 4: Implement.** In the strike branch, handle `posture === "reposition"` before the `posture !== "approach"` check, only when `plan.strikeDamageBonus` is non-null.
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2159): reposition plan for bonus strides`.

---

### Task 2: Vocabulary, wording, execution and the fallback

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (`describeNpcMove` ~927), `scripts/agent-candidates.mjs` (only if `strikeOptions` filtering needs the posture; no change expected)
- Test: `tests/npc-move-parse.test.mjs`, `tests/agent-candidates-npc-move.test.mjs`, `tests/dungeon-combat-npc-reposition.test.mjs`

**Interfaces:**
- Produces: `describeNpcMove` for `plan.strike` with posture `reposition` returns text containing "circles <target>" and "+<amount> circumstance damage"; `buildNpcMoveVocabulary` carries a `reposition` entry for a `strike` kind with that option.

- [x] **Step 1: Write the failing tests:** the description wording for a +4 and a +2 entry; `buildNpcMoveVocabulary` over a strike entry with `strikeOptions: [{ posture: "reposition", targetId }]` returns an `npcMove` entry whose posture is `reposition`; `executeNpcMoveCandidate` for such a candidate walks at least one step, then Strikes, and the Strike's damage includes the bonus (`applyStrikeDamageBonus` called with the entry's amount); a move disrupted during the Stride makes no Strike; `buildNpcMoveCandidates` with no `picks` returns `[]` (the fallback never selects it); the candidate id contains `:reposition:`.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `tests/agent-candidates.test.mjs` and `tests/ai-action-hover-tooltip.test.mjs` (names the real files that cover the display). PASS.
- [x] **Step 5: Commit** `feat(#2159): reposition wording and execution`.

---

### Task 3: Version bump

**Files:**
- Modify: `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1 (skipped, #2386: the assign-version job versions the merge; no hand bump):** Bump the version (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/dungeon-combat-npc-reposition.test.mjs tests/npc-move-parse.test.mjs tests/agent-candidates-npc-move.test.mjs`; PASS; one full suite on the branch before the PR. No `docs/architecture.md` change (no file or import added); confirm with `git diff --stat`.
- [ ] **Step 2: Commit** `feat(#2159): reposition for bonus strides (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2159, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (edits to existing files).
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an NPC with a +4 horns Stride-and-Strike adjacent to a PC, when the model picks the entry against the adjacent target, moves at least one square to another cell still in reach and Strikes with the bonus on a hit; it is not offered when boxed in or for a no-bonus entry.
- **Owner-review points:** only the model spends the extra action, so these moves may be rare; the posture is not offered to the fallback heuristic.
