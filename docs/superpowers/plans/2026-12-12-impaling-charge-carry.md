# Impaling Charge carry variants Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Horned dragons, Athervox, Cuetzmonquali (Impaling Charge) and the Pagulin (Tail Impalement) impale a creature on a hit: it is Grabbed, carried along when the carrier moves, held without the carrier's actions, and escapes by the normal Escape (a fixed DC for Cuetzmonquali). No second creature can be impaled while one is.

**Architecture:** An optional `impale` block on a carry-table row (`{ escapeDC, criticalRestrainedRounds }`, plus `trigger` and a size immunity for the Pagulin). An action row becomes a Stride-then-Strike move descriptor whose hit records a grab marked `impaled` (with the row's Escape DC and no expiry). The existing #1385 carry block moves the creature and `settleCarry`/`clearGrab` end it. The "none impaled" gate reads the grab records.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-impaling-charge-carry-design.md` (Refs #1863, stays open).

## Global Constraints

- pf2e 8.7.2 texts. Horned dragons and Athervox: "Requirements The dragon doesn't have a creature impaled on their horn. ... They Stride, then attempt a horn Strike. On a hit, the target becomes impaled on the dragon's horn. The creature is Grabbed while on the horn (and can attempt to Escape as normal). ... If the dragon moves, they bring the grabbed creature along with them." Cuetzmonquali: Escape DC is 40 rather than its Athletics DC; "If Cuetzmonquali critically hit the creature to impale it, that creature is Restrained for 1 round, in addition to being grabbed and impaled." Pagulin Tail Impalement (passive): a creature hit by the pagulin's tail becomes impaled, Grabbed, carried along; "Large and larger creatures are immune."
- Four reviewed rows, each pinned by `descriptionHash` (`npc-prose-table.mjs`), authored from the real 8.7.2 items. Left out: Diabolic Impalement (#2213), the narwhal's Impaling Charge (#1038, timed grab, unchanged), the Karkadann's bleed.
- A critical hit adds Restrained for `criticalRestrainedRounds` only where the row sets it.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1863, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- A second Impaling Charge while one creature is already impaled is not offered (Task 2); a carrier with a plain (non-impaled) Grab is not blocked by the impale gate (Task 2).
- A miss does nothing; a hit on a creature immune to Grabbed or with no actor must not throw or leave a half record (Task 2).
- Pagulin tail hit on a Large, Huge or Gargantuan creature: no impale, no Grabbed (Task 3); on a Medium creature: impaled (Task 3); only the Tail Strike, not Jaws or Claw (Task 3).
- The impaled creature must stay Grabbed across the carrier's own turn boundaries (no `expiresOnGrabberTurn`) and move with every Stride, Fly or Swim the carry table already allows (Task 2).
- Cuetzmonquali's Escape DC is 40 for the AI and player Escape paths; the others use the carrier's Athletics DC (Task 2).
- A critical hit Restrained for 1 round ends on its own and does not outlast the impale record being cleared early (Task 2).
- Impaled creature defeated, Escaped or released: the record, elevation and Encumbered are cleaned by the existing hooks (Task 2).

## Planner findings

- **The grab store is changing under this ticket.** #1865's spec turns the one-record-per-grabber map (`readGrabs(combat)[grabber.id]`, `dungeon-strike-riders.mjs:367-392`) into a list of targets per grabber, old records reading as a list of one. This plan is written against the shape on `main` today and touches it in three places only: `storeGrab`, `readGrabs` consumers for the gate, and `settleCarry`. **Serialize: land #1865 first if both are in flight, and then re-read the record shape; if #1865 is not merged when this is dispatched, the worker implements against the current shape and #1865's worker rebases.** The `impaled` flag lives on the record (or the list entry after #1865); Task 2 isolates it behind `isImpaled(record)` and `carrierHasImpaled(combat, carrierId)` so the shape change is a one-function edit.
- `storeGrab` writes `escapeDc` only together with `expiresOnGrabberTurn` (`:388`); an impaled record has an Escape DC and no expiry, so Task 2 adds an `impaled`/`escapeDc` pair written independently of expiry. The Escape paths already read `grab.escapeDc` when finite and fall back to the grabber's Athletics DC (`dungeon-combat.mjs:6134-6140`), so no Escape change is needed beyond storing the DC. Confirm the AI creature's own Escape candidate reads the same field.
- The Stride-then-Strike action reuses `executeNpcMoveStrike` (`dungeon-combat.mjs:19099`) and `applyGrabOnHit` (`npc-move-trailing.mjs:35`), the narwhal's #1038 path: `plan.grabOnHit = { escapeDc, untilNextTurn }`. Task 2 extends `grabOnHit` with `{ impaled: true, criticalRestrainedRounds }` and makes `untilNextTurn: false`; `applyGrabOnHit` then records the impaled grab and, on a critical, Restrained for the rounds. `carryActionDescriptor` (`:17302`) is the model for building a descriptor from a carry row; the impale descriptor sets `plan.strike = { limbs: [<horn>], timing: "end" }` and `plan.grabOnHit`.
- After the Strike, `executeNpcMoveCandidate` releases the grab for a strike plan (`:18823`, the `else releaseGrab` branch). The impaled record is written AFTER that release (inside `executeNpcMoveStrike`), so it survives; but a later plain Stride must go through `beginCarryOrRelease`, which needs the carry entry to permit the move: the impale row itself must be a carry row that permits `stride` for the held condition `grabbed`, so a dragon's ordinary Stride keeps its impaled creature. Task 1 requires `impale` rows to also declare `mode` (the table already requires it) and `speedFraction`.
- Tail Impalement is a passive Strike rider, not an action: the Pagulin's `Tail` melee Strike hit triggers it. Task 3 is the only task that hooks the Strike-hit path; the gate step finds the shared post-hit rider call (`GRAB_RIDER_SLUGS`, `dungeon-strike-riders.mjs:~186`, and its caller) before coding.
- The fixture `tests/fixtures/npc-carry-ability-slice.json` lists these rows under `excluded` ("impale (#1863)", "impale"); the four modelled rows move to `entries`, while Diabolic Impalement and Electrifying Pierce stay excluded. #1862 (Rough Rampage) edits the same table and fixture: serialize with it.

---

### Task 1: The `impale` block, the four rows and the fixture

**Files:**
- Modify: `scripts/npc-carry.mjs` (`entryProblems`, `:22-47`)
- Modify: `data/npc-carry-abilities.json` (four rows, the `note`)
- Modify: `tests/fixtures/npc-carry-ability-slice.json`
- Test: `tests/npc-carry.test.mjs`

**Interfaces:**
- Produces: a carry entry may carry `impale: { escapeDC: null | positive integer, criticalRestrainedRounds: null | positive integer, trigger: "action" | "strikeHit", strikeLimb?: string, immuneAtSizeOrLarger?: size }`. `validateCarryTable` rejects (with a problem naming `impale.<field>`) a non-integer or non-positive number, an unknown `trigger`, `strikeLimb` or `immuneAtSizeOrLarger` set on an `action` trigger, a `strikeHit` trigger without `strikeLimb`, a size not in `SIZES`, or `impale` on a row whose `conditions` lacks `grabbed`. An `action` trigger needs `kind: "action"`; a `strikeHit` trigger needs `kind: "passive"`.

- [ ] **Step 1: Write the failing tests** in `tests/npc-carry.test.mjs`: the shipped table loads with no problems and contains the four rows (the horned dragon row matched by name `Impaling Charge` and its hash; Athervox's own hash; Cuetzmonquali with `escapeDC: 40, criticalRestrainedRounds: 1`; the Pagulin `Tail Impalement` with `trigger: "strikeHit"`, `strikeLimb: "tail"`, `immuneAtSizeOrLarger: "large"`); each malformed variant above fails with the right field name while the other rows load; the carry-slice fixture test sees the four rows in `entries` (each with the right `heldBy`: the horned dragon family list from the real packs, Athervox, Cuetzmonquali, Pagulin) and Diabolic Impalement and Electrifying Pierce still excluded.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry.test.mjs` FAIL.
- [ ] **Step 3: Implement** the validation and author the rows from the real 8.7.2 items (`~/pf2e-data/packs/pf2e`, grep `Impaling Charge` and `Tail Impalement`; the texts differ between dragons, Athervox and Cuetzmonquali, so each distinct text is its own row with its own hash; `heldBy` is the list of actors with that exact text). Rows use `mode: "stride"` (and the others the text allows), `speedFraction: 1`, `conditions: ["grabbed"]`. Update the table `note` (impale rows are modelled by `impale`).
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/npc-carry.test.mjs tests/npc-carry-vocabulary.test.mjs tests/npc-carry-move.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1863): impale block and the four impale rows` (Refs #1863, stays open).

---

### Task 2: Impaling Charge as an action: gate, hit, impaled record, Escape DC

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (`storeGrab` `:367`, `recordGrab` `:337`, new `isImpaled`, `carrierHasImpaled`)
- Modify: `scripts/npc-move-trailing.mjs` (`applyGrabOnHit` `:35`)
- Modify: `scripts/dungeon-combat.mjs` (`impaleActionDescriptor` beside `carryActionDescriptor` `:17302`, wired where `carryActionDescriptor` is used `:18409`, `:18791`, and the move-vocabulary builder)
- Test: `tests/dungeon-strike-riders-carry.test.mjs`, `tests/npc-carry-move.test.mjs`, a new `tests/npc-impale.test.mjs`

**Interfaces:**
- Consumes: Task 1's `impale` block via `carryEntries(actor, getCarryTable())`.
- Produces: `recordGrab(combat, grabber, target, { limb, expiresOnGrabberTurn, escapeDc, impaled = false })`: when `impaled`, the record stores `{ impaled: true, escapeDc }` and no expiry, and a re-record of the same target keeps them. `isImpaled(record) -> boolean`; `carrierHasImpaled(combat, carrierId) -> boolean`. `applyGrabOnHit` honours `grab.impaled === true` (records with `impaled`, no `untilNextTurn`) and, on `criticalSuccess` with `grab.criticalRestrainedRounds`, applies Restrained for that many rounds through the module's timed-condition helper (the one the narwhal path and `applyNpcAbilityDegree` use for `durationSeconds`) and returns it in `note`. `impaleActionDescriptor(combat, combatant, item) -> descriptor | null`: null when the item matches no `impale` action row, when `carrierHasImpaled`, or when the hash drifted.

- [ ] **Step 1: Write the failing tests.** `recordGrab` with `impaled: true, escapeDc: 40` stores the pair and no expiry; `releaseExpiredGrab` never releases it at the carrier's turn start; a re-record of the same target keeps `impaled`. `carrierHasImpaled` is true only for an impaled record (a plain Grab and a #1038 timed grab are false). `impaleActionDescriptor`: offered for each of the three action rows with no impaled creature; null with one impaled; null on a drifted hash; the descriptor's plan has `strike` limbs for the horn and `grabOnHit: { escapeDc: <row>, impaled: true, criticalRestrainedRounds: <row> }`. Hit/miss/critical through `executeNpcMoveCandidate` (the `npc-carry-move.test.mjs` harness): a hit leaves the target Grabbed and impaled; a miss leaves no record; a critical on Cuetzmonquali adds Restrained 1 round; on a dragon a critical adds none; a target whose actor is gone does not throw. After the Strike, a plain Stride by the carrier (`beginCarryOrRelease`) keeps the impaled creature and moves it; Escape uses DC 40 for Cuetzmonquali (the record's `escapeDc`) and the carrier's Athletics DC for the dragon (no `escapeDc` stored); Escape, defeat of the target, and `clearGrabsInvolving` all clear the record, restore elevation and remove Encumbered.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-impale.test.mjs tests/dungeon-strike-riders-carry.test.mjs tests/npc-carry-move.test.mjs` FAIL.
- [ ] **Step 3: Implement** the pieces above. `impaleActionDescriptor` returns a parse-shaped descriptor like `carryActionDescriptor`, with `cost` from the item and the plan's `modes: ["land"]`; wire it into the same `parseMovementAbility(...) ?? carryActionDescriptor(...) ?? ...` chains and into the move-vocabulary builder that lists carry actions (find where `carryActionDescriptor` feeds `buildNpcMoveVocabulary`).
- [ ] **Step 4: Run to verify they pass.** Same command plus `tests/npc-carry.test.mjs tests/npc-carry-vocabulary.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1863): Impaling Charge impales on a hit and keeps the creature carried`.

---

### Task 3: Pagulin Tail Impalement (a Strike rider) and the version bump

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (the post-hit rider dispatch; new `applyTailImpale`)
- Modify: `module.json` (`version`, `download`)
- Test: `tests/npc-impale.test.mjs`, the existing strike-rider tests

**Interfaces:**
- Consumes: Task 1's `strikeHit` row, Task 2's `recordGrab(..., { impaled: true })` and `carrierHasImpaled`.
- Produces: `applyTailImpale({ combat, attacker, target, strike, outcome, table }) -> { impaled, note }`, never throwing: runs only for a hit by the attacker's strike whose slug/label equals the row's `strikeLimb`, a row matched by `carryEntries`, no creature already impaled, and a target smaller than `immuneAtSizeOrLarger` (size read through the same size helper the carry table uses, `actorSizeOf`); it increases Grabbed and records the impaled grab.

- [ ] **Step 1 (gate): find the shared post-hit rider call** in `dungeon-strike-riders.mjs` and its caller in `dungeon-combat.mjs` (where `GRAB_RIDER_SLUGS` is evaluated after a Strike hit) and confirm it receives the attacker, target, strike slug and outcome. Record the hook point in a comment. If it cannot be reached with those inputs, stop and tell the planner.
- [ ] **Step 2: Write the failing tests:** a Tail hit on a Medium target impales; on Large, Huge and Gargantuan it does nothing (no Grabbed, no record); a Jaws or Claw hit does nothing; a miss does nothing; with a creature already impaled nothing; a Pagulin whose item text drifted (hash mismatch) does nothing; an unreadable target size does nothing (fail closed) and does not throw; the impaled target then moves with the pagulin's Stride (Task 2's carry) and clears on Escape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-impale.test.mjs` FAIL.
- [ ] **Step 4: Implement** `applyTailImpale` and call it from the hook found in Step 1.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/npc-impale.test.mjs tests/dungeon-strike-riders-carry.test.mjs tests/npc-carry.test.mjs tests/npc-carry-move.test.mjs tests/npc-carry-vocabulary.test.mjs tests/npc-carry-swim-placement.test.mjs` PASS (one full suite on the branch before the PR).
- [ ] **Step 7: Commit** `feat(#1863): Pagulin Tail Impalement (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1863, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files). If a new `scripts/` file or import edge appears, run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a horned dragon impales a PC with one Impaling Charge, then Strides: the PC moves along, stays Grabbed through the dragon's next turn, a second Impaling Charge is not offered, and the PC's Escape frees it.
- **Owner review points:** (1) serialization with #1865 (grab store shape) and #1862 (same table and fixture); (2) the Pagulin's tail hit impales on any hit, including a Strike made as a reaction; (3) the critical-Restrained duration is by rounds, not "until the start of its next turn".
