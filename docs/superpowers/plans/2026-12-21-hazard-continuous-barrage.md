# Hazard Capability C: Continuous Barrage and the Poisoned Dart Gallery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Poisoned Dart Gallery fires its Continuous Barrage dart Strike at a creature that finishes an action in the gallery, and its routine launches one dart at every creature in it, with Flesset Poison applied on a hit.

**Architecture:** A new `actionFinished` trigger kind in the hazard-reaction table, resolved by the existing `strike` kind. A new leaf `scripts/hazard-action-trigger.mjs` fires it for AI creatures after each recorded agent action and whispers the GM a one-click button for a player-character action message. One reviewed routine row, one reviewed affliction row, one audit flip.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-hazard-continuous-barrage-design.md` (Refs #3446, #3251, #3028, #2311, #3390).

**Depends on:** nothing unmerged (capabilities A and B are built, PR #3390).

## Global Constraints

- The capability is **"a creature finishes an action"**, not a turn start (the pf2e 8.7.2 text: "Trigger: A creature within the active gallery finishes an action. Effect: The trap makes a poisoned dart Strike against the triggering creature.").
- Poisoned Dart: Strike +21, 3d4 piercing, **no multiple attack penalty**, attack effect `flesset-poison`. Flesset Poison: Fortitude DC 22, maximum 6 rounds; Stage 1 1d6 poison and Clumsy 1, Stage 2 2d6 and Clumsy 2, Stage 3 3d6 and Clumsy 3, each for 1 round.
- Continuous Barrage is a free action: it does not use the reaction budget. The hazard's own actions and darts never trigger it (no loop). Dart Volley (reaction) stays with the GM; the row's reviewer note records it.
- The module never auto-fires on a player character (it cannot see action boundaries reliably): a one-click GM button per action-use message instead. This is the spec's call; the PC count stays the GM's.
- Entries are hash-pinned (`descriptionHash`); a changed text disables the entry. Hazard code stays out of `dungeon-combat.mjs` (frozen, #2388); the AI seam is one call in `combat-leaves-2.mjs` `recordAgentAction`.
- Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor | `type: "hazard"`, `system.details.isComplex`, `system.details.routine` an HTML string; actions are items `type: "action"` (Dart Volley `reaction`, Continuous Barrage `free`) and the dart a `melee` item | the pack file `hazards/poisoned-dart-gallery.json` (read at planning) | the pack; hazard-turn.mjs:13 |
| hazard area | `hazardAreaFor(scene, token, { combatants })` returns combatants (`.token.x`, `.actor.type !== "hazard"`, no hazard flag) in the module room tile, or null with no room | n/a | hazard-area.mjs:31 |
| table entry | `{ key, hazard, reaction, descriptionHash, trigger:{kind}, resolve:{kind}, notes:[], status, reason, reviewer }` | same (data/hazard-reactions.json) | hazard-reactions.mjs:27 |
| agent action record | `recordAgentAction(combat, combatant, candidate, executionResult, rationale, source, info)`, `executionResult.performed` boolean | n/a | combat-leaves-2.mjs:3613 |

## Review Focus

- A creature **outside** the gallery's room finishing an action draws no dart; one inside draws exactly one.
- A disabled or destroyed hazard (`trapDisabled` flag, 0 HP) and a hazard not joined to the combat draw none.
- A hazard combatant's own action, and the dart's own damage or save messages, never trigger it (no loop).
- A PC action message whispers the button and does **not** fire; a damage or save roll message does not whisper.
- A changed hazard text disables the entry (the drift whisper), and the Strike uses no multiple attack penalty.
- Flesset Poison's stage applies on a failed Fortitude save and the first stage is Clumsy 1 plus 1d6 poison.

## File Structure

- Create `scripts/hazard-action-trigger.mjs`, `tests/hazard-action-trigger.test.mjs`.
- Modify `scripts/hazard-reactions.mjs` (the kind), `data/hazard-reactions.json`, `data/hazard-routines.json`, `data/npc-afflictions.json`, `tests/fixtures/hazard-routine-audit.json`, `scripts/combat-leaves-2.mjs` (one call), `scripts/module.mjs` (install), `docs/architecture.md`.

---

### Task 1: The data rows and the trigger kind

**Files:** Modify `scripts/hazard-reactions.mjs:15`, `data/hazard-reactions.json`, `data/hazard-routines.json`, `data/npc-afflictions.json`, `tests/fixtures/hazard-routine-audit.json`; Test `tests/hazard-reactions-*.test.mjs` (the existing table tests) and a new data test.

**Interfaces:**
- Produces: `"actionFinished"` in `HAZARD_TRIGGER_KINDS`; entry key `continuous-barrage` (hazard "Poisoned Dart Gallery", reaction "Continuous Barrage", `trigger.kind: "actionFinished"`, `resolve.kind: "strike"`, `status: "on"`); a routine row (`strike` step, `targets: "hazardArea"`); the affliction row slug `flesset-poison`.

- [ ] **Step 1: Write the failing tests:** `validateHazardReactionTable` accepts `actionFinished`; the Continuous Barrage row's `descriptionHash` equals `descriptionHash` of the pack item text (read from `~/pf2e-data/packs/pf2e/hazards/poisoned-dart-gallery.json`, the same helper the existing hash tests use), as does the routine row's hash for the hazard's routine text; the audit fixture's Poisoned Dart Gallery row is `entered` with a reason; the affliction row parses (`validateAfflictionTable`) with three stages matching Global Constraints and hash/text equal to the pack's Flesset Poison.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-reactions-table.test.mjs tests/hazard-routine-audit.test.mjs tests/npc-afflictions*.test.mjs` (use the real file names; `ls tests | grep -i "hazard-r\|afflict"`). Expected: FAIL.
- [ ] **Step 3: Implement** the kind, the three data rows (pack text and hashes computed, never typed from memory; the reviewer note says: Dart Volley stays with the GM; the PC seam is a GM button) and the audit flip.
- [ ] **Step 4: Check the affliction wiring.** Read how a hazard Strike's `attackEffects` reaches the afflictions table (`grep -rn "attackEffects" scripts`; start with `dungeon-strike-riders.mjs` and the trap-combat strike branch at `trap-combat.mjs:71, 222`). If a hazard dart does not start the affliction, add the wiring in `scripts/hazard-action-trigger.mjs` (Task 2) by starting `flesset-poison` through the afflictions API on a hit; record which case it was in the PR body. Test the stage on a failed save in Task 2.
- [ ] **Step 5: Run to verify pass:** the same files. Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "feat(#3446): Continuous Barrage, the gallery routine row and Flesset Poison data"`.

### Task 2: The trigger module and the AI seam

**Files:** Create `scripts/hazard-action-trigger.mjs`, `tests/hazard-action-trigger.test.mjs`; Modify `scripts/combat-leaves-2.mjs` (`recordAgentAction`, one call line), `scripts/module.mjs`.

**Interfaces:**
- Produces: `fireActionFinished(combat, combatant, deps = {}): Promise<{ fired: string[] }>` (the hazards that fired a dart at `combatant`); `onActionMessage(message, deps = {}): Promise<void>` (the PC whisper); `installHazardActionTrigger(deps = {})`.
- Consumes: `hazardReactionsFor` / the `actionFinished` entries, `hazardAreaFor`, `isHazardCombatant`, the reaction runtime's `fireStrike` service (export a thin `fireHazardStrike(entry, ctx, deps)` from `hazard-reaction-runtime.mjs` if it is not exported).

- [ ] **Step 1: Write the failing tests** (live-shaped hazard: `type: "hazard"`, `isComplex`, routine HTML; tokens in a module room tile): a creature in the gallery finishing an action draws one dart; one outside draws none; a disabled gallery draws none; a hazard combatant as the actor draws none; the dart's own action does not re-trigger (a re-entrancy guard keyed on the hazard id); a PC action message (attack roll, spell cast, skill check, action card) whispers a one-click button and fires nothing, while a damage roll and a save roll message whisper nothing; the Flesset stage applies on a failed save (from Task 1 Step 4); a changed text disables the entry.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/hazard-action-trigger.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `fireActionFinished`: for each joined, enabled complex hazard whose `actionFinished` entry is on, if `hazardAreaFor(scene, hazardToken, { combatants })` includes `combatant`, resolve the entry's `strike` with no multiple attack penalty through the existing strike service. `onActionMessage` classifies the message by `flags.pf2e.context.type` (`attack-roll`, `spell-cast`, `skill-check`, `action` yes; `damage-roll`, `saving-throw` no) and whispers the button for the in-room PC. Never throws.
- [ ] **Step 4: The AI seam:** add one line at the end of `recordAgentAction` (`combat-leaves-2.mjs:3613`) calling `fireActionFinished(combat, combatant)` when `executionResult?.performed`, wrapped so a failure never reaches the turn; install the chat hook from `module.mjs`.
- [ ] **Step 5: Run to verify pass:** the new test, the hazard-reaction and hazard-turn tests, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "feat(#3446): fire Continuous Barrage when a creature finishes an action"`.

### Task 3: Architecture docs and live check

**Files:** Modify `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

- [ ] **Step 1:** run `update-architecture-docs`: the new leaf `hazard-action-trigger.mjs` and its two importers (`module.mjs`, `combat-leaves-2.mjs`); GROUPS entry; no Mermaid edit.
- [ ] **Step 2: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Poisoned Dart Gallery in a module room, one AI creature inside and one outside: the inside creature takes one dart after an action, Flesset Poison starts on a hit, the outside creature none; a PC action whispers the button.
- [ ] **Step 3: Commit** `git commit -m "docs(#3446): architecture note for the hazard action trigger"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 2); the ticket goes to `verification`.

## Self-review

- Spec coverage: `actionFinished` kind and entry (Task 1); the module with the area/enabled/no-loop rules (Task 2); AI seam and PC button (Task 2); routine row, Flesset Poison row and wiring check (Task 1); the audit flip (Task 1); tests as listed; architecture (Task 3).
- Gaps closed at implementation by reading code: whether a hazard Strike's attack effects start the affliction (Task 1 Step 4), and whether `fireStrike` in the runtime needs exporting (Task 2).
- Types: `fireActionFinished`, `onActionMessage`, `installHazardActionTrigger`, the `actionFinished` kind and the `continuous-barrage` key are named the same in every task.
