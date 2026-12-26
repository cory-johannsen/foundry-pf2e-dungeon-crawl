# Per-Use "Weaker of Resistance or Immunity" Damage Override Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A basic-burst row can say "each creature uses the weaker of its resistance or immunity to piercing or bludgeoning damage" (Pistol Salvo, Black Powder Crew and the glossary Naval Crew): for that burst's damage a creature with both a resistance and an immunity to the type loses the immunity, so the resistance applies.

**Architecture:** A new adjustment kind `weakerOf` in `scripts/iwr-adjustments.mjs` handled by `applyViewAdjustments`; the row carries `iwr: { weakerOf: ["piercing","bludgeoning"] }`; the basic-burst executor sends it through the existing one-shot `pf2edcIwr` key (`IWR_ARGS_KEY`, `reaction-intercept.mjs`) on the burst's base damage call by the `iwrBypass` option `applyBasicSaveDamage` already has (#3329); a missing wrapper falls back to a GM whisper.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-weaker-of-resistance-immunity-design.md` (Refs #3726, #3649, #3653, #3329, #1052, #979, #3481).

**Depends on:** the basic-burst family on `main` (#3647 to #3653 merged; confirm with `git log origin/main -- scripts/npc-basic-burst.mjs`). The extra 10 piercing on a critical failure is #3649's rider and the `PT10M` frequency is #3653's; the 5-ft shrink at 2 or fewer segments is the alternative-areas work (#3650): this plan wires none of them beyond what the Pistol Salvo row already carries or needs from them.

## Global Constraints

- **Kind:** `{ source, kind: "weakerOf", types: ["piercing","bludgeoning"], appliesTo: "both" }`; added to `IWR_KINDS` so `hasIwrRelevantAdjustments` counts it. `applyViewAdjustments` handles it per listed type: a creature with BOTH a resistance AND an immunity to the type has that immunity removed from `attrs.immunities` for the call (restored by `restore()` with the other arrays, idempotent); a creature with only one of the two, or neither, is unchanged; weaknesses and resistance values are untouched. A change record `{ kind: "weakerOf", type, from: null, to: null }` is pushed per removed immunity.
- **"Has a resistance to the type"** uses the same match pf2e's `applyIWR` uses (Task 1 reads it): a `physical` resistance counts against piercing and bludgeoning; an immunity to `physical` counts too; the test honours `exceptions`.
- **Per use, not persistent:** the row field `iwr: { weakerOf: ["piercing","bludgeoning"] }` (types a non-empty subset of the physical types) is validated in `npc-basic-burst.mjs`; the executor passes `{ iwrBypass: [<weakerOf adjustment>] }` to `core.applyBasicSaveDamage` for the burst's BASE damage lines only; riders (the extra 10 piercing) follow their own rules and never receive it.
- **Missing wrapper:** if `isDamageWrapperInstalled()` (`damage-wrapper-state.mjs`) is false the executor applies NO damage that ignores the text: it whispers the GM ("apply the weaker of the resistance or immunity by hand") and skips that creature's base damage; the wrapper's `iwrKeysSeen` counter is the proof the key arrived, as in Propel Sphere (`pleroma-spheres.mjs` ~505).
- **Report:** one line per changed creature through `describeChanges`: "Pistol Salvo used the Goblin's resistance 5, not its immunity" (a `weakerOf` branch added to `describeChanges`, and its `sourceOf`).
- **Pistol Salvo row:** from the pack text, hash-pinned (`descriptionHash`, computed by a throwaway script, never typed): 7d4 piercing, 10-ft burst within 40 ft, Reflex DC 23 basic, `iwr`; the `PT10M` frequency, the critical-failure extra 10 piercing and the 5-ft shrink join as the #3649/#3653/#3650 shapes allow, and a row that cannot yet carry one stays a GM card with a `gmNote`. Black Powder Crew and the glossary Naval Crew are the two sources; changed text disables the row.
- **Left out:** a persistent weaker-of effect; any change to weaknesses.
- `dungeon-combat.mjs` gets no logic (`applyBasicSaveDamage` already forwards `iwrBypass`). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| IWR arrays | `actor.attributes.resistances/immunities/weaknesses` plain arrays of class instances (`type`, `exceptions`, `value`) | `system.attributes.resistances` plain objects | iwr-adjustments.mjs:195-215 |
| the key | `pf2edcIwr` on the `applyDamage` args, consumed and stripped by the wrapper | n/a | reaction-intercept.mjs:831 |
| the option | `applyBasicSaveDamage(roll, outcome, target, attacker, { iwrBypass })` | n/a | dungeon-combat.mjs:10823 |
| wrapper state | `isDamageWrapperInstalled()`, `iwrKeysSeen()` | n/a | damage-wrapper-state.mjs |
| resistance match | pf2e `applyIWR` `test(optionSet)` on `damage:type:<t>`/`damage:category:physical` | n/a | Task 1 |

## Review Focus

- Both a piercing resistance and a piercing immunity: damage minus the resistance; a bludgeoning-only case works the same way.
- Only an immunity: still immune. Only a resistance: unchanged. Neither: unchanged. A `physical` resistance plus a piercing immunity counts.
- The arrays are restored after the call (even when pf2e throws), and a weakness is never touched.
- A missing wrapper gives the whisper and no damage; changed Pistol Salvo text keeps the row disabled.
- The riders never receive the override; a plain `immunityIgnore` (Propel Sphere) still behaves as before.

## File Structure

- Modify `scripts/iwr-adjustments.mjs`, `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.
- Tests: extend the `iwr-adjustments` tests and the `npc-basic-burst*` tests; add `tests/iwr-weaker-of.test.mjs`.

---

### Task 1: Read pf2e's physical-resistance match

**Files:** none (read-only; the finding goes in the PR body and the table above).

- [ ] **Step 1: Read** pf2e 8.7.2's `applyIWR` and the IWR classes (`~/pf2e-data` has packs only: read the installed system's `pf2e.mjs`, or the repository at tag `pf2e-8.7.2`): record how a `physical` resistance or immunity matches piercing and bludgeoning damage (`test(optionSet)` option names), how `exceptions` apply, and what a creature with a `physical` immunity plus a piercing resistance does today; this becomes the helper's one match function.
- [ ] **Step 2: Live read (ops-verifier, read-only):** the prepared arrays of a Goblin-like actor with `piercing` and `physical` entries (class names, `type`, `exceptions`).

### Task 2: The `weakerOf` kind

**Files:** Modify `scripts/iwr-adjustments.mjs`; Test `tests/iwr-weaker-of.test.mjs`.

**Interfaces:**
- Produces: kind `weakerOf`; `hasIwrRelevantAdjustments` true for it; a `weakerOf` change record; `describeChanges` text.

- [ ] **Step 1: Write the failing tests** (real-shaped actors with class-instance arrays): resistance + immunity to piercing gives only the resistance; bludgeoning-only the same; immunity alone stays; resistance alone stays; neither unchanged; `physical` resistance with a piercing immunity counts; `exceptions` honoured; arrays restored after the call and after a throw; weaknesses untouched; the `describeChanges` line reads "Pistol Salvo used the Goblin's resistance 5, not its immunity"; `immunityIgnore` and `resistanceReduction` tests unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/iwr-weaker-of.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the kind in `applyViewAdjustments`, the `IWR_KINDS` entry and the `describeChanges` branch.
- [ ] **Step 4: Run to verify pass:** the same file and the existing `iwr-adjustments` tests. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3726): the weaker-of IWR adjustment kind"`.

### Task 3: The row field, the executor and the Pistol Salvo row

**Files:** Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`; Test the `npc-basic-burst*` tests and `tests/iwr-weaker-of.test.mjs`.

**Interfaces:**
- Consumes: Task 2's kind; `core.applyBasicSaveDamage(..., { iwrBypass })`; `core.wrapperInstalled?()` (default `isDamageWrapperInstalled`).

- [ ] **Step 1: Write the failing tests** (the real Black Powder Crew and glossary Naval Crew on unlinked actors): the validator accepts `iwr.weakerOf` and rejects unknown keys or non-physical types; a burst passes `iwrBypass` with the `weakerOf` adjustment to the base damage call and not to a rider; a missing wrapper whispers and applies no damage; the change report is posted; changed Pistol Salvo text keeps the row disabled; the row's hash matches both real items; the audit tool counts it covered.
- [ ] **Step 2: Run to verify failure:** the same files. Expected: FAIL.
- [ ] **Step 3: Implement** the validator field, the executor pass-through and the missing-wrapper whisper, and the Pistol Salvo row.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/combat-module-cycles.test.mjs`, `tests/npc-basic-burst*.test.mjs`, the `pleroma-spheres` tests, the source-pin tests that `readFileSync` `dungeon-combat.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `iwr-adjustments.mjs` (the new kind) and the basic-burst paragraph; the executor's import of `damage-wrapper-state.mjs` and `GROUPS` if changed; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Black Powder Crew uses Pistol Salvo on a scratch creature with piercing resistance 5 and piercing immunity: it takes the damage minus 5 and the GM sees the report line; on a creature with only the immunity it takes none; the creature's IWR is unchanged afterwards.
- [ ] **Step 7: Commit** `git commit -m "feat(#3726): basic-burst weaker-of override and Pistol Salvo"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the `weakerOf` kind and its three cases (Task 2); the match checked against pf2e first (Task 1); per-use key on the base damage only (Task 3); missing wrapper whisper (Task 3); the change report (Task 2); the five spec tests (Tasks 2-3); the rider, frequency and shrink left to their own specs.
- Found beyond the spec: `applyBasicSaveDamage` already forwards `iwrBypass` (#3329), so `dungeon-combat.mjs` needs no edit; the `weakerOf` kind must be in `IWR_KINDS` or `withIwrAdjustments` bypasses it; the executor currently passes only `rollOptions` to the damage call.
- Left to code reads at implementation: Task 1's match, the row's rider/frequency fields as they exist on `main`, and the exact executor line.
- Types: `weakerOf`, `iwr`, `iwrBypass`, `IWR_KINDS`, `describeChanges` are named the same in every task.
