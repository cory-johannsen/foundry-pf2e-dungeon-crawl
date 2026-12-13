# Diabolic Impalement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Diabolic Archdragon and its spellcaster variant can use Diabolic Impalement: an Athletics check against the Fortitude DC of a creature Grabbed or Restrained in its claw; a success deals 7d10 piercing (doubled on a critical success) and converts the grab in place into an impaling one (claw freed, carried along), which then deals 2d10 spirit damage at the end of the impaled creature's turns until the record clears.

**Architecture:** One reviewed row in `data/npc-carry-abilities.json` with a new `impale.trigger` kind `athleticsCheck` (validated in `scripts/npc-carry.mjs`), a Swallow-Whole-style gate and executor (`scripts/dungeon-combat.mjs`), an in-place record conversion helper `convertToImpaled` in `scripts/dungeon-strike-riders.mjs`, and a turn-end rider `applyImpaleTurnEnd` called from `runProximityTurnReactions` beside the end-of-turn reactions.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-diabolic-impalement-design.md`; builds on #1385 (carry), #1863 (the `impale` block, `recordGrab(..., { impaled })`, `carrierHasImpaled`) and #1862 (damage rider).

## Global Constraints

- Pinned items (`descriptionHash` of the 8.7.2 text): Diabolic Impalement on **both** Diabolic Archdragon and Diabolic Archdragon (Spellcaster), the same hash **`1d00c48f8cde05`** (Lost Omens Draconic Codex, `lost-omens-bestiary/draconic-codex/diabolic/`; item ids `lWf5BxzYmc6TjBgi` and `ECwNEXwdhZnBQhmb`). One table row with `heldBy: ["Diabolic Archdragon", "Diabolic Archdragon (Spellcaster)"]`. A changed text disables the row.
- **Cost:** the items' `system.actions.value` is 1 (action type `action`, traits attack and unholy), as the spec states; the row is `kind: "action"` and the executor reads the cost from the item.
- Row shape: `{ name: "Diabolic Impalement", descriptionHash, mode: "stride", kind: "action", speedFraction: 1, conditions: ["grabbed", "restrained"], impale: { trigger: "athleticsCheck", escapeDC: null, criticalRestrainedRounds: null, damage: { dice: "7d10", type: "piercing" }, endOfTurn: { dice: "2d10", type: "spirit" }, limbPattern: "claw" }, heldBy }`. `escapeDC: null` means the dragon's own Athletics DC at conversion time (`actor.skills.athletics.dc.value`), as the existing impale rows use.
- `validateCarryTable` accepts `athleticsCheck` (added to `IMPALE_TRIGGERS`): needs `kind: "action"`, `damage` `{ dice: /^\d+d\d+$/, type: string }`, `endOfTurn` the same shape, `limbPattern` a non-empty string; those three fields are only valid on this trigger. A malformed row is rejected with its problem line.
- Gate: the dragon holds a live grab record (`currentGrabTargets`) on a creature that is Grabbed or Restrained, whose record `limb` (a string) matches `limbPattern` as a substring (case-insensitive), that is not already `impaled`, and `carrierHasImpaled(combat, dragon.id)` is false. A record with no recorded limb does not qualify (the spec's owner-review point). One option per qualifying held creature.
- Resolution: an Athletics check (`rollSkillAgainstDc(actor, "athletics", dc)`, as `applyNpcSwallowWhole`) against `target.actor.saves.fortitude.dc.value`; the action's usage card posts first. Success: 7d10 piercing; critical success: doubled; failure: nothing changes; critical failure: a GM note only. Damage goes through `applyBasicSaveDamage(roll, "failure" | "criticalFailure", victim, dragon)` (a basic-save "critical failure" doubles, so the Athletics critical success maps to it; Task 2 Step 1 confirms), then `applyDefeatIfReducedToZero`.
- Conversion: after a successful hit, if the target is still alive and still Grabbed or Restrained, the record converts in place: `limb` cleared, `impaled: true`, `escapeDc` set, `expiresOnGrabberTurn` untouched, and the existing carry block (`setGrabCarry`/carry plan) keeps moving the creature (a record converted while the dragon is not yet carrying gets its carry block through the same path `recordGrab` uses for impaled records). The converted record satisfies `carrierHasImpaled`.
- Turn-end rider: at the end of the impaled creature's turn (the `previous` combatant in `runProximityTurnReactions`) the active GM rolls `endOfTurn` damage (2d10 spirit, no save) once per turn, stamped on the combat flag `impaleTurnEnd` as `${round}:${turn}:${combatantId}` (the Erosion Aura stamp pattern) so it cannot double with a second call; it stops when the record clears (Escape, defeat, release) because it reads `currentGrabTargets` for impaled records only. The "condemned to Hell" sentence is a GM note when the spirit damage defeats the creature.
- Left out: a second impaled creature (the text blocks it), the other impaling creatures (#1863), and any soul or resurrection mechanics.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2213, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (both dragon JSON files); the module's own sources show the live shapes. Task 2 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the item | `actionType.value: "action"`, `actions.value: 1`, traits `attack`, `unholy` | prepared `ActionPF2e` on `actor.itemTypes.action`; `name` and description hash as the table row pins |
| grab record | n/a | an entry in the combat flag's per-grabber list (an **Array** under `targets`): `{ targetId, limb, escapeDc?, impaled?, expiresOnGrabberTurn?, carry? }`; `limb` a string or null; read through `grabEntriesOf`/`currentGrabTargets` |
| Fortitude DC | n/a | `target.actor.saves.fortitude.dc.value` Number (derived), as the Swallow Whole and drain code read it |
| Athletics DC | n/a | `actor.skills.athletics.dc.value` Number (derived) |
| conditions | n/a | condition items; `actorHasAnyCondition(actor, ["grabbed", "restrained"])` |
| table row | `data/npc-carry-abilities.json` `entries[]` objects | loaded by `loadCarryTable`, `carryEntries(actor, table)` filters by name, hash and `heldBy` |
| turn ends | n/a | `runProximityTurnReactions(combat, changes)`; `combat.previous.combatantId` is the creature whose turn just ended |

Type branches: a record with a claw limb vs a non-claw limb vs null limb; Grabbed vs Restrained target; success vs critical success vs failure vs critical failure; already-impaled dragon vs not; both dragon variants. Each is in the tests.

## Review Focus

- A creature grabbed with no recorded limb, or in a non-claw limb, is never offered (Task 1).
- A critical success doubles the 7d10 and a failure changes nothing (Task 2).
- The converted record frees the claw (a second grab is possible) but a second impale is blocked (Task 2).
- The 2d10 spirit damage applies once per turn end, stops after Escape, defeat or release, and does not repeat when the end-of-turn path runs twice (Task 3).
- A malformed `athleticsCheck` row is rejected and a changed text disables the row (Task 1).

## Planner findings

- **Both variants share one description hash** (`1d00c48f8cde05`), so one table row covers them.
- **Swallow Whole is the closest precedent** for the gate and the Athletics-versus-DC roll (`swallowCandidate`, `applyNpcSwallowWhole`); the new code mirrors its candidate and executor shape rather than the Impaling Charge's Stride-and-Strike route (`impaleActionEntry` only matches `trigger === "action"`, so the new trigger is never misrouted there).
- **Basic-save doubling:** `applyBasicSaveDamage` takes a save outcome and halves or doubles; mapping the Athletics critical success to its "critical failure" outcome gives the doubled damage without a second damage path.
- **Turn-end seam:** `runProximityTurnReactions` already resolves the previous combatant's end-of-turn reactions; the rider joins it with its own stamp, so it neither doubles nor depends on those reactions.

---

### Task 1: The table row and validation

**Files:**
- Modify: `scripts/npc-carry.mjs` (`IMPALE_TRIGGERS`, `impaleProblems`), `data/npc-carry-abilities.json` (the row)
- Test: `tests/npc-carry.test.mjs`

**Interfaces:**
- Produces: `IMPALE_TRIGGERS` including `"athleticsCheck"`; the row above; `impaleProblems` rules for `damage`, `endOfTurn`, `limbPattern` on that trigger only.

- [x] **Step 1: Write the failing tests:** the shipped table still validates and contains the Diabolic Impalement row pinned to hash `1d00c48f8cde05` with both `heldBy` names; a row with trigger `athleticsCheck` and `kind: "passive"` is rejected; missing or malformed `damage`, `endOfTurn` or `limbPattern` are each rejected with a problem line; `damage` on a `strikeHit` row is rejected; the existing Impaling Charge and Tail Impalement rows still validate.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2213): athleticsCheck impale trigger and the Diabolic Impalement row`.

---

### Task 2: The gate, the check and the conversion

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`impalementCandidates`, `applyDiabolicImpalement`, vocabulary wiring beside the Swallow Whole entries, the executor dispatch), `scripts/dungeon-strike-riders.mjs` (`convertToImpaled`), `scripts/agent-candidates.mjs` (vocabulary kind, one entry per qualifying creature)
- Test: `tests/dungeon-combat-diabolic-impalement.test.mjs` (new), `tests/dungeon-strike-riders.test.mjs`

**Interfaces:**
- Produces: `impalementCandidates(combat, combatant, item) => [{ entry, target, record, dc }]` (empty with no row, a changed text, an impaled dragon or no claw-held creature); `applyDiabolicImpalement(combat, combatant, item, candidate) => { performed, attacks: 0, degree, tone, target, text }`; `convertToImpaled(combat, grabberId, targetId, { escapeDc }) => Promise<boolean>` (clears `limb`, sets `impaled`, keeps the carry block).

- [x] (skipped: live gate, left to the ops-verifier; `applyBasicSaveDamage` doubling proven from source and tests instead) **Step 1 (live gate, worker, read-only):** on the live world print one Diabolic Archdragon's grab record shape after a claw grab (the `limb` string) and `applyBasicSaveDamage`'s signature and behaviour for `"criticalFailure"`; confirm a doubled result; record on the ticket. If `limb` is not a string containing "claw" for a claw Grab, set `limbPattern` to the real slug and note it.
- [x] **Step 2: Write the failing tests:** one option per held creature in a claw with Grabbed or Restrained; none with a null limb, a "jaws" limb, an already-impaled record, a second impaled creature, a changed text or an NPC without the row; success rolls 7d10 piercing at the target, critical success the doubled result, failure and critical failure change nothing (critical failure adds the GM note); after success the record has `impaled: true`, no `limb`, the Escape DC from the dragon's Athletics, and `carrierHasImpaled` is true; the claw is free (a second `recordGrab` on another creature succeeds); the converted creature moves with the dragon (the carry block present); a target defeated by the damage ends the grab and does not convert; usage card posts before the roll; a throwing roll returns not performed. Fixtures carry the live shapes above as well as the compendium shape.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus `tests/dungeon-strike-riders*.test.mjs` and the Impaling Charge and Tail Impalement tests (name the real files). PASS.
- [x] **Step 6: Commit** `feat(#2213): Diabolic Impalement`.

---

### Task 3: The turn-end spirit damage, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyImpaleTurnEnd(combat, previous)` called from `runProximityTurnReactions` before the end-of-turn reactions), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-diabolic-impalement.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `applyImpaleTurnEnd(combat, previous) => Promise<void>` (active GM only; never throws): for each dragon whose impaled record targets `previous` (and a row with `endOfTurn`), rolls `endOfTurn.dice` of `endOfTurn.type` once (stamp), applies it with no save, runs `applyDefeatIfReducedToZero`, and adds the condemned-to-Hell GM note when it defeats the creature.

- [x] **Step 1: Write the failing tests:** at the end of the impaled creature's turn it takes the 2d10 spirit damage once, a second call with the same round, turn and combatant does nothing, a different creature's turn end does nothing, a cleared record (Escape, defeat of the dragon, release) stops it, a non-impaled grab never triggers it, a defeat by the spirit damage posts the GM note and ends the record, a non-GM client does nothing, an error is logged and the end-of-turn reactions still run.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.** Then run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [x] (skipped: versions are assigned at merge) **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-carry.test.mjs tests/dungeon-combat-diabolic-impalement.test.mjs tests/dungeon-strike-riders.test.mjs`; PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#2213): Diabolic Impalement turn-end damage (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2213, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files and one table row); Task 3 confirms.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Diabolic Archdragon holding a creature in a claw uses Diabolic Impalement; on a success the creature takes the piercing damage, stays Grabbed and moves with the dragon, the dragon can Grab another creature, and the impaled creature takes 2d10 spirit damage at the end of each of its turns until it Escapes.
- **Owner-review points:** (1) "in its claw" reads the grab record's limb, so a creature grabbed with no recorded limb does not qualify; (2) the turn-end damage runs on its own per-turn stamp and was checked not to double with the other end-of-turn reactions; (3) the Hell-condemnation sentence is a GM note only.
