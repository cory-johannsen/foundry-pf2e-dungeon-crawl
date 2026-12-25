# Xill Implant: Gestation Tracked as the Xill Eggs Disease Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Xill's Implant exposes its target to the reviewed `Xill Eggs` disease (Fortitude DC 24, stages of 8, 8, 4 and 1 hours, Sickened locked, 2d6 bleed on stage 4) through `applyExposure`, so the gestation runs on the world clock instead of a GM note.

**Architecture:** A new hash-pinned row `xill-eggs` in `data/npc-afflictions.json` (#3562's engine already supports hour stages, `maxDuration`, locked conditions and per-stage damage); the `implant` card kind in `scripts/willing-card-abilities.mjs` gains an `exposure: { affliction, slug }` like `expose` and `vargouilleKiss`, and its execution calls the same `deps.exposeAffliction`. No new module file.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-xill-implant-eggs-design.md` (Refs #3672, #3377, #3562).

**Depends on:** nothing unmerged. Shared seam: the #3671 plan (Warding Shift) also edits `willing-card-abilities.mjs` (the `wardingShift` branches), so later merges rebase.

## Global Constraints

- **Texts (pf2e 8.7.2, Xill level 6; read from the pack, never memory):** Implant, 2 actions, manipulate: requirements "adjacent to an Unconscious, willing, or Paralyzed creature"; "The xill implants xill eggs in the creature's flesh." The Xill carries a `Xill Eggs` disease item: Fortitude DC 24; Maximum Duration 24 hours; Stage 1 no ill effect (8 hours); Stage 2 Sickened 1 (8 hours); Stage 3 Sickened 2 (4 hours); Stage 4 Sickened 2 and 2d6 bleed damage "as larval xills burrow out of the body and immediately fade away into the Ethereal Plane" (1 hour); Sickened "doesn't improve on its own until the disease is cured or runs its course". Cure: a 10-minute operation, Medicine DC 26, 4d6 slashing to the host (the GM's; not Treat Disease).
- **The row (`xill-eggs`):** `traits ["disease"]`, `level 6`, `save { type: "fortitude", dc: 24 }`, `maxDuration: 86400`, stages `duration` 28800, 28800, 14400, 3600 (seconds); stages 2 to 4 carry `lockedCondition: "sickened"`; stage 2 Sickened 1, stages 3 and 4 Sickened 2; stage 4 `damage: [{ formula: "2d6", type: "bleed" }]` on entry; stage-1 text "infested, no ill effect". Hash-pinned to the Xill's own item with `reviewed { book, textHash, sourceText }` (hash by `descriptionHash` in a throwaway script from the pack item, never typed) and a reviewer line citing this plan. A changed text fails the pin: `applyExposure` whispers "text changed" and throws, and the existing Implant catch posts the GM note (the card stays, as now).
- **Implant:** the `implant` entry gains `exposure: { affliction: "Xill Eggs", slug: "xill-eggs" }`; its card/`gmNote` stay as the fallback and the one-line cure note ("cure: a 10-minute operation, Medicine DC 26, 4d6 slashing to the host") is added to the card text. Targets unchanged (adjacent Unconscious, willing, Paralyzed); a target already carrying the eggs (`afflictedWith`) or immune to disease is not exposed again; the one-day AI guard stays as a second reason not to re-offer.
- **Stage 4's larvae are narration;** nothing is placed. Entering stage 4 applies the 2d6 bleed once.
- **Final stage versus maximum:** the stage durations total 21 hours and the maximum is 24; Task 1 records which ends the disease and the plan ships the engine's behaviour, reporting it for the owner if it differs from "runs to 24 h" (RAW states both numbers; no silent pick).
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| carrier item | the actor's `Xill Eggs` item, description HTML in `system.description.value` (`applyExposure` finds it by name) | the pack item | afflictions.mjs:434 |
| implant entry | `cardKind: "implant"`, `states`, `card { text, gmNote }`, new `exposure { affliction, slug }` | `data/npc-grab-save-abilities.json` | willing-card-abilities.mjs:77 |
| marker | the module's record flag on an effect item (`findAfflictions(actor)`, `recordOf`), `stage`, `afflictedAt` | n/a | afflictions.mjs |
| clock | `game.time.worldTime` seconds; the affliction turn seam also runs on the world clock out of combat | n/a | afflictions.mjs:481 |
| immunity | `actor.system.attributes.immunities` Array of `{ type }` ("disease") | n/a | afflictions.mjs:136 |

## Review Focus

- The offer needs an adjacent Unconscious, willing or Paralyzed target; a target already carrying `xill-eggs` or immune to disease is not offered or not exposed (the immunity post says so).
- A failed Fortitude DC 24 save creates the marker at Stage 1; the clock advances 8 h, 8 h, 4 h, 1 h; Sickened is locked in stages 2 to 4 (a recurring save cannot lower it); entering stage 4 deals 2d6 bleed once.
- The disease ends at the engine's rule for the 21 h / 24 h gap, recorded in Task 1, never silently different.
- A changed `Xill Eggs` text exposes nobody and Implant posts the card with the GM note; a changed Implant text disables the row (existing pin).
- A success on the initial save leaves no marker; the card still names the cure.

## File Structure

- Modify `data/npc-afflictions.json` (the `xill-eggs` row), `data/npc-grab-save-abilities.json` (the Implant entry), `scripts/willing-card-abilities.mjs`, `docs/architecture.md`; extend `tests/willing-card-abilities.test.mjs`, `tests/afflictions*.test.mjs` (the table-validation test), and the row-hash guard.

---

### Task 1: The final stage versus the maximum duration

**Files:** Test `tests/xill-eggs.test.mjs`.

- [ ] **Step 1: Write the characterisation test** `a final stage shorter than the maximum`: with a stub def of stage durations 28800, 28800, 14400, 3600 and `maxDuration` 86400, drive `onAfflictionTurn` and `hasExpired` over world times 0, 21 h, 24 h after `afflictedAt` and record (a) whether a recurring save is rolled at stage 4 after its 1 hour (`nextSaveDue`), (b) what `decideNextStage` does from stage 4 on each degree (success reducing the stage, or ending at stage count), (c) when `hasExpired` first ends the marker. Assert the observed behaviour exactly and write it in the PR body for the owner; do not change the engine.
- [ ] **Step 2: Run:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/xill-eggs.test.mjs` Expected: PASS (it pins the existing behaviour). If the behaviour makes the disease unreasonable (for example an endless stage-4 save loop that re-applies 2d6 bleed), stop and report to the dispatcher before Task 2.

### Task 2: The row and the Implant exposure

**Files:** Modify `data/npc-afflictions.json`, `data/npc-grab-save-abilities.json`, `scripts/willing-card-abilities.mjs`; Test `tests/willing-card-abilities.test.mjs`, `tests/xill-eggs.test.mjs`.

**Interfaces:**
- Produces: `cardProblems` accepts `exposure` on an `implant` entry (the same shape check as `expose`); `cardTargets` skips a target already carrying `entry.exposure.slug` for `implant`; `applyWillingCard` for `implant` calls `deps.exposeAffliction(target, entry.exposure.affliction)` and returns `{ performed: true, tone, text, gmNote }` with the cure note, falling back to the existing GM note when it throws.

- [ ] **Step 1: Write the failing tests** (an unlinked Xill with its real Implant and Xill Eggs items from `~/pf2e-data/packs/pf2e`, an unconscious foe and a willing ally, live shape): the offer needs an adjacent Unconscious, willing or Paralyzed target; Implant calls `exposeAffliction` once with "Xill Eggs"; a target already carrying the marker is not offered; a disease-immune target is told it is unaffected and no marker is made; a throwing exposure posts the fallback GM note with `performed: true`; the row resolves by hash (`resolveAfflictionForItem`) to `xill-eggs`, with DC 24, `maxDuration` 86400, durations 8/8/4/1 h, the locked Sickened and the 2d6 bleed only on stage 4; a changed `Xill Eggs` text no longer matches and exposes nobody; table validation accepts the row; the Implant entry validates with `exposure` and an `implant` entry without it still validates.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/willing-card-abilities.test.mjs tests/xill-eggs.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** the `xill-eggs` row (hash from the pack item via a throwaway script); the `implant` validation and execution branches in `willing-card-abilities.mjs`; the Implant entry's `exposure`, card text, `limitations` (the first and second limitations updated: the gestation is now tracked, the cure is the GM's) in `data/npc-grab-save-abilities.json` with its hash unchanged; no other card kind changes.
- [ ] **Step 4: Run to verify pass:** the two files, `tests/afflictions*.test.mjs`, `tests/npc-grab-save*.test.mjs`, the row-hash guards and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3672): Xill Implant exposes the target to the Xill Eggs disease"`.

### Task 3: Docs and the live check

**Files:** Modify `docs/architecture.md`.

- [ ] **Step 1: Architecture docs** via `update-architecture-docs`: the #3377 and #3562 paragraphs (Implant now exposes through the affliction table); no new file or import expected, so `GROUPS` and the Mermaid block are unchanged.
- [ ] **Step 2: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Xill Implants an unconscious scratch PC: the Fortitude DC 24 save prompt appears; on a failure a Stage 1 marker exists; advancing the world clock 8 h gives Sickened 1 locked, then 8 h more Sickened 2, then 4 h the 2d6 bleed once; a second Implant on the same creature is not offered; a disease-immune creature is unaffected.
- [ ] **Step 3: Commit** `git commit -m "docs(#3672): document the Xill Eggs exposure"`.

## Gate

- Targeted tests, the row-hash guards and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 2); the ticket goes to `verification`. The 21 h / 24 h finding from Task 1 is in the PR body for the owner.

## Self-review

- Spec coverage: the reviewed `xill-eggs` row (Task 2); Implant exposes through `applyExposure` with immunity and already-infected checks (Task 2); the one-day AI guard kept (unchanged); the cure stays the GM's, stated on the card (Task 2); stage 4 narration only (Global Constraints); a changed text keeps the card (Task 2 test); the first plan task on the final-stage question (Task 1); the four spec tests (Task 2 and the live check).
- Found beyond the spec: the `expose` card kind already exists (#3698) with the same `exposure` shape, so the `implant` kind reuses its validator and `deps.exposeAffliction` rather than a new kind; the shared seam with #3671 in `willing-card-abilities.mjs`.
- Left to code reads at implementation: Task 1's observation, the pack text of both items for the hashes and the stage condition values.
- Types: `exposure`, `xill-eggs`, `exposeAffliction`, `afflictedWith` are named the same in every task.
