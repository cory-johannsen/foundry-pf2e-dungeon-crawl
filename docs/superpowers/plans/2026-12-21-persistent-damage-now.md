# Apply Persistent Damage Now Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pure-ish helper that makes a creature take its persistent damage immediately, by calling the system's own `ConditionPF2e#onEndTurn`, and the three abilities that need it: Tissue Siphon, Wound Thief and Blood Siphon.

**Architecture:** New `scripts/persistent-now.mjs` (`applyPersistentNow`, `persistentAmountNow`) with no new damage code: the posted tick, the roll, resistance and immunity are the system's. Rows are hash-pinned to their pack text and hosted in the families that already hold "regains HP equal to the bleed damage dealt" abilities.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-persistent-damage-now-design.md` (Refs #3600, #3377, #2088, #2368).

**Depends on:** Task 2 (Tissue Siphon) edits the Tissue Siphon row that #3377's plan (`2026-12-21-willing-creature-abilities.md`, Task 2) adds, and #3377's code is not merged. Tasks 1 and 3 do not depend on it. The implementer runs Tasks 1 and 3 first; if #3377's code has not merged when Task 2 is reached, Task 2 waits (the PR may ship without it and the ticket stays open at `in progress` for the Task 2 follow-up). No `blocked` label, because the ticket has independent work.

## Global Constraints

- **Pack texts (8.7.2; read each from the pack, never from memory):** Tissue Siphon (Fleshforged Conformer, Fortitude DC 26): "on a failure, they become Drained 1 and take damage from their persistent bleed damage, even though it isn't the end of their turn." Blood Siphon (Bloodlash Bush): siphons blood "with persistent bleed damage, causing the victim to immediately take that amount of bleed damage (basic Reflex DC 17)"; the bush regains **double** the damage dealt. Wound Thief (Harakasura, unholy): "it causes the target to immediately take damage equal to its persistent bleed value"; the harakasura gains temporary Hit Points equal to the damage taken until the start of its next turn.
- **`applyPersistentNow(actor, { types, token, withRecovery = false })`:** for each active `persistent-damage` condition whose `system.persistent.damageType` is in `types`, call the system's `condition.onEndTurn({ token })`. The condition stays and still ticks at its real end of turn. `withRecovery` defaults to false (the texts say only "take the damage"; a specifier call); `true` calls `rollRecovery()`.
- **Return:** `{ ticks: [{ type, formula, taken }], total }`, `taken` the HP and temp HP actually lost (before and after, so resistance applies). A creature with no such condition, or immune, returns an empty result (`{ ticks: [], total: 0 }`).
- **Blood Siphon is not a tick:** a basic Reflex save for damage equal to the persistent bleed amount. `persistentAmountNow(actor, type): number` returns the rolled amount without applying it; the existing basic-save damage path applies it; the bush regains double the damage dealt.
- **Left out (audit entries):** Achaekek's Clutch and Take its Course (spells), Administer First Aid (a PC action), and the recovery-only effects (Dousing Spell, Dig Quickly, Snuff, Come In From the Wilderness), which roll the flat check and deal no damage.
- Wound Thief's temp HP applies only if the harakasura has the `unholy` trait, as the text states.
- `dungeon-combat.mjs` is frozen (#2388): any call from it is one line. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| persistent condition | a `ConditionPF2e` item, `slug: "persistent-damage"`, `system.persistent = { formula, damageType, dc }`; the actor's items are a Collection (`actor.itemTypes.condition`) | pack condition `persistent-damage` | spec; `drain-blood-rider.mjs hasPersistentDamage` |
| the tick | `ConditionPF2e#onEndTurn({ token })` posts a damage message (flavor `[persistent,<type>]`, roll `options.evaluatePersistent`); the roll's total is 0 until evaluated as persistent (#2368) | n/a | `persistent-damage-taken.mjs`, `npc-trigger-abilities.mjs:457` |
| HP before/after | `actor.system.attributes.hp.value` and `.temp` (numbers), read after the tick's message is applied | n/a | live check in Task 1 |
| traits | `system.traits.value` an **Array** (`unholy`) | same | live and compendium agree |

## Review Focus

- One persistent bleed condition ticks once, and the tick is the same roll the system makes (the real end-of-turn tick still happens later).
- A creature with no bleed, or immune to bleed, takes nothing and returns an empty result without throwing.
- Resistance reduces `taken`, and Wound Thief's temp HP equals the damage actually taken, only for an `unholy` harakasura.
- `withRecovery: true` rolls the flat check and `false` does not; the condition remains afterwards.
- Blood Siphon applies the rolled amount as a basic Reflex save (half on success, none on critical success) and the bush heals double the damage dealt.
- A changed pack text disables each row.

## File Structure

- Create `scripts/persistent-now.mjs`, `tests/persistent-now.test.mjs`, `tests/persistent-now-rows.test.mjs`.
- Modify the hosting families' data and executors (Task 3), the Tissue Siphon row (Task 2), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: The read-only live check, then the helper

**Files:** Create `scripts/persistent-now.mjs`, `tests/persistent-now.test.mjs`.

**Interfaces:**
- Produces: `applyPersistentNow(actor, { types, token, withRecovery }): Promise<{ ticks, total }>`; `persistentAmountNow(actor, type): number` (the `persistentDamageTaken`-style rolled dice sum of the condition's `system.persistent.formula`, 0 when there is no such condition).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query, no writes): on a live actor that already carries a persistent bleed condition, read `condition.system.persistent`, `typeof condition.onEndTurn`, and read the pf2e 8.7.2 source of `onEndTurn` and of the damage message's apply path (`~/pf2e-data` or the installed system) to trace how a posted tick becomes HP loss (whether the message applies automatically or needs the click handler). Record the answer as a comment on the ticket; if the tick does not apply HP by itself, `applyPersistentNow` must apply it through `actor.applyDamage` using the posted roll.
- [ ] **Step 2: Write the failing tests** (a live-shaped condition item on an unlinked actor and the system's tick message shape): one persistent bleed ticks once; no bleed or immune returns an empty result; resistance reduces `taken`; the condition remains; `withRecovery` true rolls the flat check, false does not; a thrown `onEndTurn` returns what was taken so far and does not throw.
- [ ] **Step 3: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/persistent-now.test.mjs` Expected: FAIL.
- [ ] **Step 4: Implement** both functions (the signature and the spec determine the body; use `hasPersistentDamage` from `drain-blood-rider.mjs` for the lookup).
- [ ] **Step 5: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "feat(#3600): apply a creature's persistent damage now"`.

### Task 2: Tissue Siphon takes the bleed now

**Files:** Modify the Tissue Siphon row and executor added by #3377; Test extend `tests/persistent-now-rows.test.mjs`.

- [ ] **Step 1: Write the failing tests:** on a failed save Tissue Siphon applies Drained 1 and `applyPersistentNow(target, { types: ["bleed"] })`; the GM note about the bleed is gone; a creature with no bleed still takes Drained 1 and nothing else; a changed pack text disables the row.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/persistent-now-rows.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the call in the executor; remove the GM note and update the `reviewer` text of the row. **If #3377's Tissue Siphon row is not on `origin/main`, skip this task and note it on the ticket.**
- [ ] **Step 4: Run to verify pass:** the file and #3377's Tissue Siphon tests. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3600): Tissue Siphon takes the persistent bleed now"`.

### Task 3: Wound Thief and Blood Siphon, docs and the live check

**Files:** Modify the hosting family data and executor (likely `data/npc-drain-abilities.json` with `npc-drain-variants-apply.mjs`, which already heals "equal to the bleed damage dealt" via `persistentDamageTaken`; read it and the Bloodlash Bush and Harakasura texts first, and if neither text fits a family entry, add the two as rows of the family whose entries already carry a save, a damage roll and a heal of self); Test `tests/persistent-now-rows.test.mjs`; `docs/architecture.md`.

- [ ] **Step 1: Write the failing tests:** Wound Thief on a creature with persistent bleed deals the tick, grants temp HP equal to `total` to an `unholy` harakasura only, and does nothing for a non-unholy one; Blood Siphon rolls a basic Reflex DC 17 for the `persistentAmountNow` amount (full on failure, half on success, none on critical success) and heals the bush double the damage dealt; with no persistent bleed neither offers; a changed text disables each row.
- [ ] **Step 2: Run to verify failure:** the file. Expected: FAIL.
- [ ] **Step 3: Implement** the two rows (hashes computed from the pack text by `npc-prose-table.mjs descriptionHash`, never typed) and their executor calls; add the audit list of the not-covered abilities (spells, the PC action, recovery-only effects) as a `LEFT_OUT` export or a note in the data file.
- [ ] **Step 4: Run to verify pass:** the new files, the drain-family tests (`tests/npc-drain*.test.mjs`), the `persistentBleedFrom`/`persistentDamageTaken` tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `persistent-now.mjs` imported by the executors (and `module.mjs` if exposed); GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch creature with persistent bleed 1d6: Tissue Siphon (if Task 2 shipped) makes it take the bleed now and the condition remains; Wound Thief grants the harakasura temp HP equal to the HP lost; Blood Siphon's basic Reflex save applies the amount.
- [ ] **Step 7: Commit** `git commit -m "feat(#3600): Wound Thief and Blood Siphon, architecture docs"`.

## Gate

- Targeted tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the helper on the system's own `onEndTurn` (Task 1); the live trace first (Task 1 Step 1); recovery default false (constraint, test); the return shape (Task 1); the three rows and Blood Siphon's amount helper (Tasks 1-3); the audit entries (Task 3); the seven spec tests (Tasks 1-3).
- Found beyond the spec: no module code mentions Blood Siphon or Wound Thief (only art data), and Tissue Siphon's row exists only in #3377's unmerged plan, so Task 2 is conditional and Task 3 names a likely host family with a fallback.
- Left to code reads at implementation: the tick-to-HP route (Task 1 Step 1), the host family for the two new rows, and each row's pack text and hash.
- Types: `applyPersistentNow`, `persistentAmountNow`, `{ ticks, total }`, `withRecovery` are named the same in every task.
