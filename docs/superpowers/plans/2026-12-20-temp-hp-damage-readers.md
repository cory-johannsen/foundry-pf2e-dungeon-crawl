# Temp-HP Damage Readers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Damage absorbed entirely by temp HP counts as damage for the five readers that today gate on `hp.value` (Sleep, Swallow Whole's Rupture, the Crumble fallback, reactor-damaged reactions, the Fated Duel guard).

**Architecture:** One pure helper `scripts/damage-delta.mjs` (no imports from `dungeon-combat.mjs`, #2388); each reader replaces its early-return gate and its ad-hoc `hpBefore` arithmetic with the helper. The four copies of "if no baseline, hpBefore = hpAfter + options.damageTaken" collapse into it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-temp-hp-damage-readers-design.md` (#2020)

## Global Constraints

- Signal: pf2e 8.7.2 `applyDamage` writes the update with `options.damageTaken = totalApplied`, positive for damage to HP and/or temp HP (a hit fully absorbed by temp HP: positive, `hp.value` unchanged, the diff holds only `system.attributes.hp.temp`); negative for healing/undo (`scripts/damage-taken-record.mjs`, #2833). A direct sheet edit carries no `damageTaken` and stays "not damage" (the #2833 named limit); say so in the helper's header.
- Helper (exact): `hasDamageSignal(changes, options): boolean` is true when `changes.system.attributes.hp.value` is a number OR `options.damageTaken` is a finite number > 0. `damageTakenIn({ changes, options, before, after }): number`: a positive finite `options.damageTaken` first; else `before - after` when both finite and positive (`before`/`after` are the HP baseline and current HP the caller already holds); else 0. A heal (negative `damageTaken`) or a raise of temp HP returns 0.
- The ten other readers stay untouched (Ostovite chariot handlers and the preUpdate stash, system-defeat death reaction, hazard hit reaction, HP-tier effects, troop segments, PC revival, `endsOnHealing`/`until-healed`, Share Life, #2833 record).
- Required order inside each reader: after the signal passes, existing rules run unchanged (active-GM check, combatant lookup, "still standing" for reactor-damaged, once-per-message for Rupture).
- Deployment impact: `scripts/` change, world reload. Update `docs/architecture.md` (new module imported by five modules) via the `update-architecture-docs` skill in the same PR. No `module.json` edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Plain shape | How checked |
|---|---|---|---|
| update diff | a temp-only hit: `changes.system.attributes.hp.temp` number, no `hp.value` key | an HP hit: `hp.value` number | pf2e 8.7.2 `applyDamage` source; the ops-verifier's 0.131.211 observation in the spec |
| `options.damageTaken` | signed number (see above) | absent on a direct edit | `scripts/damage-taken-record.mjs` |
| actor HP | `actor.system.attributes.hp.{value,temp}` numbers | same | existing fixtures |

Each reader's test uses both shapes: the temp-only diff with `damageTaken` beside the HP-value diff.

## Review Focus

- A temp-only hit with `damageTaken > 0` is handled as damage by all five. Tasks 1-3.
- An HP hit behaves exactly as before. Tasks 2-3.
- Temp HP gained (a diff of only `hp.temp`, no `damageTaken`) and healing (`damageTaken < 0`) are not damage. Task 1.
- A direct temp edit with no `damageTaken` is ignored. Task 1.
- A Fated Duel revert restores temp HP as well as HP. Task 3.

---

### Task 1: The helper

**Files:** Create `scripts/damage-delta.mjs`; Test `tests/damage-delta.test.mjs`.

**Interfaces:** Produces `hasDamageSignal(changes, options)`, `damageTakenIn({ changes, options, before, after })` as specified in Global Constraints.

- [ ] **Step 1: Write the failing tests:** temp-only diff + `damageTaken: 4` → signal true, amount 4; HP-value diff, no `damageTaken`, before 10 after 6 → signal true, amount 4; `damageTaken: 4` beats a differing before/after; `damageTaken: -5` → amount 0; temp-only diff with no `damageTaken` → signal false; non-finite or missing inputs → false/0 (no throw).
- [ ] **Step 2:** `npx vitest run tests/damage-delta.test.mjs`, FAIL. **Step 3:** implement. **Step 4:** PASS. **Commit** `feat(#2020): a damage-taken helper that counts temp HP`.

### Task 2: Sleep, Swallow Rupture, Crumble fallback, reactor-damaged

**Files:** Modify `scripts/npc-spell-outcome.mjs` (`rememberHpBeforeSleepUpdate` keeps its HP-value gate: its baseline is only needed for an HP hit; `handleSleepActorUpdate` uses `hasDamageSignal` and `damageTakenIn`), `scripts/combat-leaves-4.mjs` (`handleSwallowRuptureActorUpdate` ~3112), `scripts/dungeon-combat.mjs` (`handleCrumbleActorUpdate` ~2873 and `handleReactorDamagedActorUpdate` ~2901: replace the gate line and the damageTaken baseline lines only; no new logic in this file, #2388). Tests: `tests/npc-spell-outcome-sleep.test.mjs` (real name via `grep -l handleSleepActorUpdate tests/*`), the existing Swallow Rupture, Crumble and reactor-damaged test files (`grep -l` the handler names).

**Interfaces:** Consumes the Task 1 helper. The Crumble and reactor paths hand `emitDamagedAtopTerrain`/`damagedAlreadyEmitted` an `hpBefore`/`hpAfter`: for a temp-only hit pass `hpBefore = hpAfter + amount` so those existing comparisons (`hpAfter < hpBefore`) read it as damage. Rupture's "amount" for matching the message still comes from the damage chat message, not the helper.

- [ ] **Step 1: Write the failing tests** per reader: a temp-only diff with `damageTaken: 6` wakes the sleeper / frees a swallowed creature whose Rupture the message's piercing damage meets / emits the Crumble check / emits the reactor reaction (and a reactor whose HP is 0 still returns `not-standing`); the HP-value shape still behaves as before; `damageTaken: -3` and a temp-only diff with no `damageTaken` do nothing.
- [ ] **Step 2: Run to verify failure. Step 3: Implement** by swapping each gate and baseline for the helper. **Step 4: Run** those files, PASS. **Commit** `fix(#2020): temp-HP-absorbed damage wakes Sleep, ruptures, crumbles and triggers reactions`.

### Task 3: Fated Duel guard

**Files:** Modify `scripts/fated-duel-guards.mjs` (`stashDuelHp`, `handleDuelHpChange`); Test `tests/fated-duel-guards.test.mjs` (real name via `ls tests | grep -i fated`).

- [ ] **Step 1 (intent check first):** re-read the Fated Duel spec (`docs/superpowers/specs/2026-12-13-fated-duel-design.md`, mutual immunity: "can't be harmed by any creature other than each other"). Damage absorbed by temp HP is harm, so the guard should count it; the current doc comment "Only the HP value is restored" was a limit of the first version, not a decision. If the spec's text says otherwise, stop and message the planner. Record the check in the PR body.
- [ ] **Step 2: Write the failing tests:** an illegal temp-only hit (`damageTaken: 5`, diff holds only `hp.temp`, source attributed to a non-duelist) is reverted: the update restores `system.attributes.hp.temp` to its stashed value (and HP unchanged) with `DUEL_REVERT`, and the note names the damage; an illegal HP hit restores HP and, if the same update also lowered temp, temp too; a legal source (the other duelist) is untouched; no attributable source is never blocked; no duels active → nothing.
- [ ] **Step 3: Run to verify failure. Step 4: Implement:** `stashDuelHp` also stashes temp HP (a second option key `DUEL_TEMP_BEFORE`) for any update with a damage signal; `handleDuelHpChange` uses `hasDamageSignal`, gets the amount from the helper (`before` is the stashed HP + temp total, `after` the current total), and the revert writes both `hp.value` and `hp.temp`. Update the file's header comment. **Step 5: Run, PASS. Commit** `fix(#2020): the Fated Duel guard counts and reverts temp-HP-absorbed damage`.

### Task 4: Docs and gate

- [ ] **Step 1:** run `update-architecture-docs`. **Step 2:** run all new/touched test files plus the ~31 whole-`scripts/` scan guards, `tests/damage-taken-direct-writes.test.mjs`, `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs` through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green.
- [ ] **Step 3:** PR "Refs #2020, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #2020 to `in review` then `verification`. The ops-verifier checks live in the zz scratch scope (`noRewards`, `holdAi` set; no worker writes to the world): a Sleep target with temp HP hit for less than its temp HP wakes; a Swallow Whole rupture with a temp-absorbed hit frees the creature; a damage-triggered reaction fires. Deployment impact: world reload.

## Self-review

Spec design 1 Task 1; 2 Tasks 2-3; audit list (5 affected) Tasks 2-3; Fated Duel intent check Task 3 Step 1; testing paragraph Tasks 1-3; architecture Task 4.

## Review notes

- Rupture's `ruptureMessagesUsed` once-per-message rule still applies to a temp-only hit; a hit absorbed by temp HP consumes its message.
- Fated Duel's counting of temp-absorbed hits is the spec's recommended yes.
