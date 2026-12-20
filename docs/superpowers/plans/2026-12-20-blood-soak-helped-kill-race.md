# Blood Soak Helped-Kill Race Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The corpse record's `helpedKillBy` includes the attacker whose damage call took the target to 0 HP even when the system's own defeat writes the record inside that call; the corpse-feeding chat line names the ability.

**Architecture:** A new dependency-free module `scripts/pending-damagers.mjs` (in-memory map) written by `beginOwnDamage` and settled by `applyTrackedDamage`/`abortOwnDamage` in `scripts/npc-own-event.mjs`, and read by `writeCorpseRecord` in `scripts/corpses.mjs`. New logic stays out of `scripts/dungeon-combat.mjs` (#2388); there only the chat-line string changes.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-blood-soak-helped-kill-race-design.md` (#2302)

## Global Constraints

- Root cause (spec): `recordDamager` writes the combat `damagers` flag in the `finally` of `applyTrackedDamage` after the damage call; a system defeat inside `applyDamage` makes `autoDefeatZeroHpNpcs` call `writeCorpseRecord` (`dungeon-combat.mjs` ~2417) first, and the record is never overwritten.
- Pending map API (exact): `notePendingDamager(combatId, targetCombatantId, attackerCombatantId, now = Date.now())`, `pendingDamagersFor(combatId, targetCombatantId, now = Date.now()): string[]`, `settlePendingDamager(combatId, targetCombatantId, attackerCombatantId)`. Entries older than 60 000 ms are pruned on every call (that also covers a combat that ends mid-call; no hook needed). The map is plain in-memory, never persisted, no DB writes.
- `beginOwnDamage` notes the pair when `attacker.id`, `target.id` and `attacker.parent?.id ?? target.parent?.id` are all present (the combat id). `applyTrackedDamage`'s `finally`: after measuring `t.damaged`, if `> 0` call `recordDamager` (as today, before the caller's defeat step) then settle; if `0` settle without recording, so a Strike that did nothing never counts. `abortOwnDamage` settles too.
- `writeCorpseRecord` merges `pendingDamagersFor(combatant.parent?.id, combatant.id)` with the flag list, de-duplicated, flag ids first. An unreadable pending map never blocks the corpse (try/catch as the flag read is).
- Chat line (`dungeon-combat.mjs` ~13134): from `<name> devours part of the <corpse> corpse.` to `<name> uses <item.name> on the <corpse> corpse.` (escape `item.name`; `item` is in scope there, as `recordCorpseConsumed(... item.name ...)` shows). `DEVOURS_RE` in `npc-self-parse.mjs` is unchanged. Update any test that asserts the old text.
- Limit that stays: persistent ticks and player-rolled damage are not tracked. Update the corpse table's Blood Soak review note (in `data/`, `grep -rn "system-applied defeat" data scripts`): a system-applied defeat now counts for tracked damage. If the note is hash-pinned, edit only the prose note field, not a `descriptionHash`.
- Deployment impact: `scripts/` change, world reload. No `module.json` edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Plain shape | How checked |
|---|---|---|---|
| combat `damagers` flag | `{ [targetCombatantId]: string[] }` of combatant ids (alphanumeric) | same | `recordDamager` / `writeCorpseRecord` today |
| combatant ids / `combatant.parent` | live `Combatant#id` strings; `parent` is the Combat document | fixtures: plain objects with `parent: { id }` | existing `tests/corpses-helped-kill.test.mjs` |
| system defeat order | the `updateActor` hook (`autoDefeatZeroHpNpcs`) fires inside `applyDamage`, before the caller continues | n/a | spec root cause; Task 2's test simulates it by calling `writeCorpseRecord` inside `applyFn` |

## Review Focus

- A killing blow whose defeat writes the corpse record inside the damage call records the attacker in `helpedKillBy`. Task 2.
- A Strike that deals 0 damage, or an aborted/throwing damage call, does not. Task 2.
- A second attacker's earlier flag entry and the pending one both appear, with no duplicates. Task 1-2.
- The module-driven defeat path (record written after `recordDamager`) is unchanged; first and second run give the same result. Task 2.
- The pending map cannot leak: settle on every path and a 60 s prune. Task 1.
- The chat line names the ability. Task 3.

---

### Task 1: The pending map

**Files:** Create `scripts/pending-damagers.mjs`; Test `tests/pending-damagers.test.mjs`.

- [ ] **Step 1: Write the failing tests:** note then `pendingDamagersFor` returns the attacker; two attackers for one target both return, de-duplicated; another target/combat returns `[]`; settle removes only that pair; an entry older than 60 s is pruned (inject `now`); missing ids are ignored without throwing.
- [ ] **Step 2:** `npx vitest run tests/pending-damagers.test.mjs`, FAIL. **Step 3:** implement. **Step 4:** PASS. **Commit** `feat(#2302): an in-memory record of attackers mid-damage`.

### Task 2: Wire it into damage tracking and the corpse record

**Files:** Modify `scripts/npc-own-event.mjs` (`beginOwnDamage`, `abortOwnDamage`, `applyTrackedDamage`), `scripts/corpses.mjs` (`writeCorpseRecord`). Tests: `tests/corpses-helped-kill.test.mjs`, `tests/dungeon-combat-blood-soak.test.mjs`, the `npc-own-event` tests (`ls tests | grep -i own-event`).

- [ ] **Step 1: Write the failing tests:** (a) `applyTrackedDamage` whose `applyFn` calls `writeCorpseRecord` for the target before returning (the system-defeat order) produces a record with `helpedKillBy` containing the attacker, with the combat's `damagers` flag empty at that moment; (b) `applyFn` that removes no HP leaves `helpedKillBy` empty and the pending map empty after; (c) `applyFn` that throws leaves the pending map empty and rethrows; (d) the module-driven order (flag written, then record) gives the same ids with no duplicates; (e) the Blood Soak path offers the ability on the first run (no prior flag) when the redcap's blow killed the target.
- [ ] **Step 2: Run to verify failure. Step 3: Implement** as in Global Constraints. **Step 4: Run** those files, PASS. **Commit** `fix(#2302): a system-applied defeat still credits the killer in the corpse record`.

### Task 3: The chat line, the table note and the gate

**Files:** Modify `scripts/dungeon-combat.mjs` (the one string at ~13134), the corpse table note (see Global Constraints). Tests: the corpse feeding tests (`grep -ln "devours part" tests/*.mjs`).

- [ ] **Step 1:** Update the test(s) to expect `uses <ability> on the <corpse> corpse`; run to see FAIL; edit the string; PASS.
- [ ] **Step 2:** Run every touched file plus the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs` and `tests/npc-corpse-table.test.mjs` through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green. Run `update-architecture-docs` (a new module imported by `npc-own-event.mjs` and `corpses.mjs`). **Commit** `fix(#2302): the corpse-feeding line names the ability`.
- [ ] **Step 3:** PR "Refs #2302, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #2302 to `in review`, then `verification`. The ops-verifier repeats the first-run-after-reload scenario in the zz scratch scope (`noRewards`, `holdAi` set): a redcap's own killing blow gets Blood Soak offered on the first run. Deployment impact: world reload.

## Self-review

Spec design 1 Tasks 1-2; 2 Task 2 (settle/abort/prune); 3 Task 3; 4 Task 3 note; testing paragraph Tasks 1-3; architecture Task 3 Step 2.
