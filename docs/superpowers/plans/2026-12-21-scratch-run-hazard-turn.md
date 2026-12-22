# Scratch-Only API to Run One Hazard Turn Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `module.api.runHazardTurn(combatId, opts?)` runs the production hazard turn once on a scratch combat held by `holdAi`, so the ops-verifier can check hazard routines live.

**Architecture:** A new leaf `scripts/scratch-hazard-turn.mjs` validates the scratch guards, calls the existing `playHazardTurn(combat, combatant)` unchanged, and returns plain JSON; `scripts/module.mjs` wires one `api` entry. No gameplay path changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-scratch-run-hazard-turn-design.md` (Refs #3458, #3251, #3028, #3061, #3082).

**Depends on:** nothing unmerged.

## Global Constraints

- GM only (the active GM client, as `scratch-hold-ai.mjs` `activeGm`). Checked **before anything runs**: the combat's scene is flagged `holdAi` (`aiTurnsHeld(combat)`), `isRealPlayScene(scene)` is false, the current (or `opts.combatantId`) combatant is a hazard combatant (`isHazardCombatant`), and no call is already running. A failure throws with the wording style of `markHoldAi` ("holdAi: ... refusing ...") and touches nothing.
- It runs exactly the production `playHazardTurn(combat, combatant)` (`hazard-turn-runtime.mjs`): no new path for real play, the hold stays on for AI combatants.
- Returns plain serialisable JSON for the REST relay: `{ ok, ran, reason, row, steps, hazard: { name, hp, id }, targets: [{ name, id }], messages, round, turn }`; `ran`/`reason` come from `hazardTurn`'s own result (`ran`, `gmCard`, `noArea`, `noGm`, `error`); `row` is `{ name, descriptionHash }` of the matched routine row or null; `steps` is the number of routine steps that ran; `messages` are the ids of chat messages created during the call; `round`/`turn` read after the hazard ends its turn.
- Live writes stay with the ops-verifier in the zz scratch scope; this plan's live check is the verifier's. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| scene flag | `scene.getFlag("pf2e-dungeon-crawl", "holdAi") === true` (`readFlag`/`aiTurnsHeld`) | n/a | scratch-hold-ai.mjs:20 |
| hazard combatant | a Combatant with module flag `hazardCombatant === true`; `combatant.actor.type === "hazard"` | n/a | hazard-turn.mjs:18 |
| playHazardTurn | returns `hazardTurn`'s `{ ran, reason }`, ends the turn via `combat.nextTurn()` | n/a | hazard-turn-runtime.mjs:16 |
| chat messages | `game.messages.contents` (a Collection's array); new ids are those absent from a before-snapshot | n/a | Foundry API |

## Review Focus

- A held scratch combat with a Gravehall Trap row returns `ran: true`, the row, the step count and message ids; a hazard with no row returns `reason: "gmCard"` and `ran: false`.
- A scene without `holdAi` throws and runs nothing; a real-play scene (encounter scene, dungeon run, built-room tile) throws even with the flag set.
- A current combatant that is not a hazard combatant throws; a second concurrent call is refused (the in-flight guard clears on success and on a throw); a non-GM is refused.
- The result is JSON-serialisable (no Documents, no Sets, no undefined-only cycles).
- `opts.combatantId` selects another hazard combatant and a missing id throws.

## File Structure

- Create `scripts/scratch-hazard-turn.mjs`, `tests/scratch-hazard-turn.test.mjs`.
- Modify `scripts/module.mjs` (one `api` entry beside `startCombat`, line ~747), `docs/architecture.md`, and the ops-verifier harness notes (the file documenting `startCombat`/`holdAi`: `grep -rln "startCombat" .claude docs --include=*.md` finds `docs/architecture.md`; if no harness-notes file exists, add the paragraph to the `docs/architecture.md` scratch section and say so in the PR).
- GROUPS entry in `tools/generate-architecture-graph.mjs`.

---

### Task 1: The scratch hazard-turn runner

**Files:** Create `scripts/scratch-hazard-turn.mjs`, `tests/scratch-hazard-turn.test.mjs`; Modify `scripts/module.mjs`.

**Interfaces:**
- Produces: `runHazardTurn(combatId, opts = {}, deps = {}): Promise<Result>`, `deps = { getCombat, isGm, play, messageIds, isRealPlayScene }` (all defaulted to the live globals and `playHazardTurn`, injectable in tests); `assertScratchHazardTurn(combat, combatant): void` (throws per Global Constraints). Imports `aiTurnsHeld` from `scratch-hold-ai.mjs`, `isRealPlayScene` from `scratch-rewards.mjs`, `playHazardTurn` from `hazard-turn-runtime.mjs`, `isHazardCombatant`/`routineFor`/`getRoutineTable` from `hazard-turn.mjs`.

- [ ] **Step 1: Write the failing tests** (live-shaped: a Combat-like with `scene.getFlag`, `combatants` a Collection-like with `.contents`, `combatant` flagged `hazardCombatant` with a `type: "hazard"` actor, `system.attributes.hp`, `system.details.routine`; the real Gravehall Trap row; an injected `play` that records its call and returns `{ ran: true }`; an injected message list): the held scratch call returns `{ ok: true, ran: true, reason: null, row: { name, descriptionHash }, steps, hazard, targets, messages, round, turn }` and `play` was called with exactly `(combat, combatant)`; a hazard with no row returns `ran: false, reason: "gmCard"` and `row: null`; no `holdAi` throws and `play` is never called; a real-play scene throws; a non-hazard current combatant throws; a second call while the first is pending throws and the guard clears after the first settles and after a throw; a non-GM throws; `JSON.parse(JSON.stringify(result))` equals the result; `opts.combatantId` picks the named hazard and a missing id throws.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scratch-hazard-turn.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the module; read `steps` and `targets` from the matched row (`routineFor(actor)`: its `steps.length`; targets from `routineTargets` evaluated **before** the turn, since the turn changes positions) and the new message ids from a before/after snapshot of `game.messages`; wire `runHazardTurn: (combatId, opts) => runHazardTurn(combatId, opts)` in `module.mjs` next to `startCombat` with a `// #3458: TEST/VERIFICATION entry point` comment.
- [ ] **Step 4: Run to verify pass:** the new test, `tests/scratch-hold-ai*.test.mjs`, `tests/scratch-rewards*.test.mjs`, `tests/hazard-turn*.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Docs.** Run `update-architecture-docs`: `scratch-hazard-turn.mjs` imported by `module.mjs`, importing `hazard-turn-runtime.mjs`, `scratch-hold-ai.mjs`, `scratch-rewards.mjs` and `hazard-turn.mjs`; GROUPS and prose; no Mermaid edit. Add the "run one hazard turn" paragraph (the call, its guards, its result fields) to the harness notes named in File Structure.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** `startCombat` on a scratch scene with a Gravehall Trap and two creatures, then `runHazardTurn`: it returns `ran: true` with the row and the damage message ids; on a scene without `holdAi` it throws.
- [ ] **Step 7: Commit** `git commit -m "feat(#3458): a scratch-only API to run one hazard turn"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 1 Step 6) by the ops-verifier; the ticket goes to `verification`.

## Self-review

- Spec coverage: the call and its default combatant (Task 1); the scratch guards checked first with the `markHoldAi` wording, hazard-only, single-flight, GM-only (Task 1); the JSON result and its fields (Task 1); no gameplay change (production `playHazardTurn` called as is); the docs paragraph and architecture line (Task 1 Step 5); the six spec tests (Task 1 Step 1).
- Left to code reads at implementation: how the live GM check is spelled elsewhere (reuse `scratch-hold-ai.mjs`'s `activeGm`, export it if needed with no behaviour change) and the exact harness-notes file.
- Types: `runHazardTurn`, `assertScratchHazardTurn` and the result fields are named the same throughout.
