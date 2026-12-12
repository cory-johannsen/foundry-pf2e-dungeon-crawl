# Death Gasp Suspend and Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Using Death Gasp takes the creature's existing bleed, death, disease, Paralyzed, poison and sleep effects out of play and gives them back, with their remaining durations paused, when the breath ends.

**Architecture:** A new pure module `scripts/npc-suspended-effects.mjs` (classification, snapshot, paused-duration restore source). The Death Gasp entries in `data/npc-timed-self-states.json` gain a `suspends` category list. `applyNpcTimedSelfState` snapshots and removes matching items after the Death Gasp effect exists; `settleTimedSelfState` (the single end point for expiry, defeat, combat end and deletion) restores them, or drops them on defeat; a load-time sweep covers a crash.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-death-gasp-suspend-and-restore-design.md` (#1932; split from #1743)

## Global Constraints

- Real texts (8.7.2, nine rows: Angheuvore Flesh-Gnawer, Gurgist Mauler, Etioling Blightmage, Lifeleecher Brawler, Gray Gardener Enforcer, Jitterbone Contortionist, Shadern Immolator, Relictner Eroder, Iloise (5-6 and 7-8)): each becomes immune to "bleed, death effects, disease, Paralyzed, poison, and sleep" (Iloise's text lists no sleep) and says such effects "are suspended, but take effect again once they take a breath" (Iloise: "are suspended" only). The system's `Effect: Death Gasp` and `Effect: Death Gasp (Etioling)` grant `Immunity` to bleed, death-effects, disease, paralyzed, poison and sleep for every variant, Iloise included; that stays as #1743 built it.
- Categories per entry, new optional table field `suspends`: a non-empty subset of `["bleed","death","disease","paralyzed","poison","sleep"]`; every Death Gasp entry lists all six except `death-gasp-iloise`, which omits `sleep`. The nine table keys and their hashes are unchanged (the text is not changed).
- Matching, in this order, for each item on the actor except the Death Gasp effect itself: a condition `paralyzed` (category `paralyzed`); a `persistent-damage` condition whose `system.persistent.damageType` is `bleed` or `poison` (categories `bleed`, `poison`); an item of type `affliction` or `effect` or `condition` whose `system.traits.value` contains `death`, `disease`, `poison` or `sleep` (that category); a condition whose `system.references.parent.id` is a matched item travels with its parent. A bare `unconscious` condition with no matched parent and no traits is unclassifiable: it stays and the GM is told (the only unclassifiable kind named).
- Snapshot: each matched item's full `toObject()` data plus `remainingSeconds` (`item.remainingDuration.remaining` for an effect or affliction, `null` when unlimited or unreadable), stored on an actor flag `flags.pf2e-dungeon-crawl.suspendedEffects = { "<Death Gasp effect id>": { entryKey, items: [{ source, remainingSeconds }], unclassified: [name] } }`. The flag is written BEFORE any item is removed (a crash leaves a restorable record).
- Restore: after the Death Gasp effect is gone, recreate every snapshotted item with `createEmbeddedDocuments("Item", sources, { keepId: true })` (so parent and child references stay valid), parents first; durations are paused: for a source with a finite duration and a known `remainingSeconds`, `system.start.value` is set so that the remaining time is exactly what was left (`now - (totalSeconds - remainingSeconds)`; rounds are 6 s, minutes 60, hours 3600, days 86400); an unlimited or unreadable duration is recreated as snapshotted. Restored items are created directly, never applied through a save or the immunity check; creating them only after the Death Gasp effect is deleted keeps its Immunity from refusing them (a test pins this order).
- Death in the form: on reason `defeated` (dropped or reduced to 0) the snapshot is dropped, never restored; every other reason (`expired`, `swept`, `earlyEnd`, `combatEnd`, an effect deleted by hand) restores. Iloise restores too (the spec's reading, flagged for the owner), and so does the "durations paused" reading (RAW is silent): both go in the PR for owner review.
- Foundry 14 only. Deployment impact: `scripts/` and `data/`: world reload on the GM client after the update, no restart. Architecture impact: one new `scripts/npc-suspended-effects.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL).

## Review Focus

- A creature with persistent bleed, Paralyzed, a poison affliction with a child condition, and a sleep effect: all four groups leave on entry and come back on exit with the same values and the same remaining time (Task 2 test with an injected clock).
- Restore after the Death Gasp effect is deleted: nothing is refused by the immunity (Task 3 test: an immunity-checking fake refuses while the effect exists and accepts after).
- A stale snapshot at world load (the world closed mid-breath, or the effect deleted while no GM was online): the sweep restores it, or drops it for a dead actor (Task 3).
- A condition that cannot be classified stays on the creature and the GM is told once, not silently dropped (Task 2).
- Two uses back to back (the second after the first ended): the first snapshot is gone, the second starts clean; and a creature with nothing to suspend writes no flag (Task 3).

## Planner findings

- **There is no #1077 form record for Death Gasp.** The spec says "the form record" and "#1556's stale-record sweep", but #1743 built Death Gasp as a `timedSelfState` effect (marker flag `timedSelfState` on the effect, `settleTimedSelfState` at `dungeon-combat.mjs:23678`), not an `assumeForm`. The plan therefore keeps the snapshot on an actor flag keyed by the effect id (it survives the effect's deletion) and adds its own small load-time sweep beside #1556's (`module.mjs:738`), reusing the same pattern: restore anything whose Death Gasp effect no longer exists.
- **One end point.** Every end path (natural expiry through `handleTimedSelfStateEffectDeleted`, defeat through `endTimedSelfStatesOnDefeat`, combat end through `endTimedSelfStatesAtCombatEnd`, the turn-change sweep, a deletion by hand) ends in `settleTimedSelfState(effect, { reason })`, so the restore belongs there, after the existing `effect.delete()` and before the recharge handling. `reason === "defeated"` drops.
- **#1743's Death Gasp entries are already on `origin/main`** (`data/npc-timed-self-states.json`, nine keys; `tests/dungeon-combat-timed-self-state.test.mjs` covers them), so the spec's "depends on #1743's Death Gasp entries landing first" is satisfied; #1743 itself stays open for other groups. The worker re-checks `git log -- data/npc-timed-self-states.json` before starting.
- **Combat end settles Death Gasp too** (`endTimedSelfStatesAtCombatEnd` settles round-counted states), so suspended effects return at combat end, as the spec lists.
- **Audit.** `tools/npc-self-audit.mjs:248` maps Death Gasp to #1743; its rows are already modeled, so the audit row only gains the "suspends restored (#1932)" note if the audit has a notes column; otherwise no fixture change.

---

### Task 1: Pure classification, snapshot and paused-duration source

**Files:**
- Create: `scripts/npc-suspended-effects.mjs`
- Test: `tests/npc-suspended-effects.test.mjs`

**Interfaces:**
- Produces:
  - `SUSPEND_CATEGORIES = ["bleed","death","disease","paralyzed","poison","sleep"]`.
  - `classifyItem(item, categories): { category: string } | { unclassified: true } | null` — reads type, slug, `system.persistent.damageType`, `system.traits.value` as listed in Global Constraints; `null` when the item is not in the allowed categories.
  - `planSuspension(items, categories): { matched: item[], unclassified: string[] }` — matched items plus their condition children (via `system.references.parent.id`, transitively), parents ordered before children; the Death Gasp effect itself is excluded by the caller.
  - `snapshotItem(item): { source, remainingSeconds }` — `item.toObject()` and the remaining seconds (`item.remainingDuration?.remaining`, `null` when not finite).
  - `pausedSource(snapshot, now): object` — the recreate source with `system.start.value` adjusted as in Global Constraints; unlimited or unreadable durations unchanged; never mutates the snapshot.

- [ ] **Step 1: Write failing tests:** a `paralyzed` condition matches `paralyzed`; persistent bleed and persistent poison match `bleed` and `poison`, persistent fire does not; an affliction with the `poison` trait, an effect with `disease`, `death` and `sleep` traits match their categories; a category not in the entry's list (Iloise without `sleep`) is not matched; a child condition of a matched item travels with it, parents first; a bare `unconscious` condition lands in `unclassified`; an item with no relevant data is `null`; `pausedSource` for a 10-round effect with 4 rounds (24 s) left at now=1000 gives `start.value = 1000 - (60 - 24)`; for a minute-unit effect and a day-unit effect; unlimited and `null` remaining unchanged; the snapshot input is not mutated.
- [ ] **Step 2: Run** `npx vitest run tests/npc-suspended-effects.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the exports (pure; no Foundry globals).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1932: pure suspend/restore helpers`.

### Task 2: Table field and entry-time suspension

**Files:**
- Modify: `scripts/npc-timed-self-state.mjs` (`entryProblems`: optional `suspends`, only with a non-teleport `effect`), `data/npc-timed-self-states.json` (nine Death Gasp entries gain `suspends`; Iloise without `sleep`), `data/schema/` timed schema if one exists (the validator test shows), `scripts/dungeon-combat.mjs` (`applyNpcTimedSelfState`: after the effect is created, snapshot then remove)
- Test: `tests/npc-timed-self-state.test.mjs` (extend), `tests/dungeon-combat-death-gasp-suspend.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `suspendMatchingEffects(actor, effect, entry, deps?): Promise<{ suspended: string[], unclassified: string[] }>` in `scripts/npc-suspended-effects.mjs` (Foundry-touching half: reads `actor.items`, writes the actor flag first, then `actor.deleteEmbeddedDocuments`); the apply path adds a GM note for unclassified items (`gmNote`), and a failed removal restores what was already removed and notes it (nothing is left half suspended).

- [ ] **Step 1: Write failing tests:** the validator accepts `suspends` with the allowed categories and rejects an unknown category or an empty list; every Death Gasp entry carries it and only Iloise lacks `sleep`; with a fake actor holding persistent bleed, `paralyzed`, a poison affliction (and its child condition) and a sleep effect, using Death Gasp removes all four groups, writes the flag keyed by the new effect id before the first deletion (assert the call order), and reports nothing for a creature with nothing to suspend (no flag written); Iloise keeps a sleep effect; an `unconscious` condition with no origin stays and appears in the GM note; a deletion failure puts back what was removed.
- [ ] **Step 2: Run** `npx vitest run tests/npc-timed-self-state.test.mjs tests/dungeon-combat-death-gasp-suspend.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the validator field, the data edit, `suspendMatchingEffects` and the apply-path call (only when `entry.suspends` is present).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-timed-self-state.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1932: Death Gasp suspends existing effects`.

### Task 3: Restore on settle, drop on defeat, and the load-time sweep

**Files:**
- Modify: `scripts/npc-suspended-effects.mjs` (`restoreSuspended(actor, effectId, { drop = false, now }): Promise<{ restored: number, dropped: boolean }>`, `sweepStaleSuspended(actors, { now }): Promise<number>`), `scripts/dungeon-combat.mjs` (`settleTimedSelfState`: call restore after the effect is deleted, `drop` when `reason === "defeated"`), `scripts/module.mjs` (the `ready` sweep beside `restoreStaleSuspensions`, `:738`)
- Test: `tests/npc-suspended-effects-restore.test.mjs` (new), `tests/dungeon-combat-death-gasp-suspend.test.mjs` (extend)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: restore recreates items parents first with `{ keepId: true }` and the paused sources, clears the flag entry last; the sweep restores any flag entry whose Death Gasp effect id is no longer on the actor (dropped instead for an actor at 0 HP or with a `dead`/`dying`... condition), active GM only.

- [ ] **Step 1: Write failing tests:** each end reason (`expired`, `swept`, `earlyEnd`, `combatEnd`) restores all items with the same values and the remaining time paused at the snapshot (injected clock advanced by an hour while suspended; remaining unchanged); `defeated` drops the snapshot and restores nothing; a restore refused while the effect exists and accepted after it is gone (immunity-fake order test); restoring twice is a no-op (flag cleared); a deleted-by-hand effect restores through `handleTimedSelfStateEffectDeleted`; the sweep restores a stale entry, drops one for a defeated actor, ignores an entry whose effect is still present, and returns the count; a creation failure keeps the flag entry for the next sweep and logs; no flag writes for an actor with none.
- [ ] **Step 2: Run** `npx vitest run tests/npc-suspended-effects-restore.test.mjs tests/dungeon-combat-death-gasp-suspend.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both helpers and the two call sites.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-timed-self-state.test.mjs tests/form-state.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1932: restore suspended effects when Death Gasp ends`.

### Task 4: Architecture, full run, release

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`), `module.json`

- [ ] **Step 1:** Run `npx vitest run`. Expected: PASS (a coverage count ratchet touched by the new file gets a `// #1932` comment).
- [ ] **Step 2:** Run `update-architecture-docs` (new `npc-suspended-effects.mjs`).
- [ ] **Step 3:** Fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1932: Death Gasp suspends and restores effects (vX.Y.Z)`; merge with `Refs #1932` and `Refs #1743`, no closing keyword; list the two owner-review readings (durations paused; Iloise restores) in the PR body and on #1932.

### Gate

- `npx vitest run` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: give a Gray Gardener Enforcer persistent bleed, Paralyzed and a poison affliction; it uses Death Gasp and all three disappear, a new poison cannot land; when the breath ends they come back with the time they had left; if it is dropped to 0 while holding its breath they do not come back.
