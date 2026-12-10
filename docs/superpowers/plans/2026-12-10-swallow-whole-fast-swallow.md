# Swallow Whole and Fast Swallow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI actors can use Swallow Whole (52 variants) with the glossary rules, and Fast Swallow invokes it when its user grabs a creature.

**Architecture:** A new pure module `scripts/npc-swallow.mjs` and a reviewed table `data/npc-swallow-whole.json` (pinned per item by `descriptionHash`, like #1385's carry table) hold the parse, the swallow decision, capacity, Rupture and the exit rules. Swallow Whole is a new self-ability family `swallowWhole` in `scripts/npc-self-parse.mjs` (the `checkHeal` pattern) executed by `applyNpcSwallowWhole` in `scripts/dungeon-combat.mjs`. Swallowed state is its own combat flag (not the grab record, because the jaws are free again). The swallowed token stays in the tracker, snapped into the swallower's space and re-snapped after every swallower move beside the existing `finishCarry` calls. Rupture reuses the #1156 `preUpdateActor`/`updateActor` detector. Fast Swallow is a reviewed override on #1403's `reactorGrabs` trigger running the same executor.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-swallow-whole-fast-swallow-design.md` (#1421; rules text: `PF2E.NPC.Abilities.Glossary.SwallowWhole` in the pf2e `lang/en.json`)

## Global Constraints

- Rules as written (glossary): Athletics check opposed by the grabbed creature's Reflex DC; the target must be at or below the listed size and currently Grabbed or Restrained by this NPC (`currentGrabTarget`); on failure nothing changes; the swallower can't Swallow Whole again if a swallowed creature is of the listed maximum size; otherwise capacity defaults to 1 with an optional per-entry `capacity` override.
- Swallowed creature: native Grabbed and Slowed 1; holds its breath through #987 (`createRemainingAir`); takes the listed damage when swallowed and at the end of each of its own turns; the grab no longer occupies the jaws (the swallower's grab record is released); the swallower can't attack swallowed creatures.
- A swallowed creature attacks the swallower only with unarmed attacks or weapons of light Bulk or less; the swallower is Off-Guard to those attacks.
- Exits: Escape against the original grab's DC puts the creature in an adjacent space and frees any other creature the jaws grabbed; a single piercing or slashing hit (one attack or spell) of at least the Rupture value frees the swallowed creature; either exit ends Grabbed, Slowed 1 and breath-holding, and the creature exits into the swallower's space's neighbour; a dead swallower's victims are freed by a GM token action that spends 3 combined adjacent actions.
- The reviewed table is pinned by `descriptionHash`; a changed text disables only that entry. A new compendium variant fails the audit test until reviewed.
- Out of scope: variant clauses beyond the glossary, swallowed-creature spellcasting limits (both ticketed by the specifier).
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-swallow.mjs`, so the final task runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Dependencies and ordering

- #1385 (carry, merged) supplies `grabRecordOf`/`currentGrabTarget`/`releaseGrab`, `finishCarry` and `carryDestination`.
- Fast Swallow (Task 6) needs #1403's `reactorGrabs` trigger and `registerNpcGrabReactions`. If #1403 is not on `origin/main` when the worker reaches Task 6, do Tasks 1 to 5 and 7, stop, tell the dispatcher, and leave Task 6 for a follow-up PR on the same issue.

## Planner decisions and findings

- **Family, not a prose-table entry.** The compendium item is only "Size, damage, Rupture N" plus a glossary pointer, so `parseSwallowWhole(item)` reads size, the first `@Damage[...]` formula and `Rupture N` from the text; the table adds the reviewed `descriptionHash` and optional `capacity`. Items whose first line differs from that shape (the Pelagiadaemon tentacle variant and similar custom text) get table entries only if their extra prose is reviewed as glossary-equivalent; otherwise they stay unoffered and are listed in the audit.
- **Swallowed store:** combat flag `swallows`: `{ [swallowedCombatantId]: { swallowerId, damage, rupture, size, escapeDc, restoreElevation, effectIds } }`, written with the same read-modify-write style as `GRABS_FLAG`. The swallower's own grab record is released through `releaseGrab` without the move-time side effects.
- **Escape** follows the #1611 pattern (`escapeRuneCandidates` / `executeEscapeRune`): a candidate `escapeSwallow` for an AI swallowed combatant, dispatched where `escapeRune` is (`dungeon-combat.mjs` near line 25880), rolling Athletics or Acrobatics against the stored `escapeDc`. For a player swallowed creature the GM adjudicates through the Swallowed effect's note.
- **Swallowed attacks:** the candidate generator (`buildStrikeCandidates` callers) filters a swallowed AI creature's Strikes to unarmed or light-Bulk-or-less weapons targeting only the swallower; it applies the Off-Guard effect to the swallower for those attacks via an effect with the swallowed creature as origin (cleared on exit). The swallower's own candidates exclude swallowed creatures as targets.
- **Exit space:** the first free adjacent square found by `carryDestination` (`npc-carry.mjs`) from the swallower's footprint; none free means the creature is placed on the nearest free square and the GM is told.
- **Tick:** damage at the end of each of the swallowed creature's turns is applied in the same end-of-turn pass that already runs per-turn effects (the worker finds it beside `proximityEndTurn` resolution near `dungeon-combat.mjs:10610`), through the module's damage funnel so resistances apply.

## Review Focus

- A target one size above the listed size, a target not grabbed by this NPC, and a stale grab record: no swallow, nothing spent beyond the action.
- Capacity: a second Swallow Whole while the first swallowed creature is of the listed maximum size is refused; a smaller first allows another up to `capacity`.
- A failed Athletics check changes nothing and keeps the grab.
- Rupture at exactly the value, one below, a bludgeoning hit of any size, and two small hits summing to the value: only the first frees it.
- The swallower dies or its token is deleted while it holds a swallowed creature: the creature is freed to an adjacent space with conditions and air cleaned up (or the GM is told when the token is gone).
- The swallowed creature is the last party member: combat end rules are unchanged and no orphaned Swallowed state remains.
- Combat ends while swallowed: Slowed, Grabbed, Remaining Air and the swallow record are removed.

---

### Task 1: Pure module, reviewed table and audit

**Files:**
- Create: `scripts/npc-swallow.mjs`, `data/npc-swallow-whole.json`, `data/schema/npc-swallow-whole.schema.json` (follow the carry table's schema file), `tests/fixtures/npc-swallow-whole-slice.json` (the real items), `tests/fixtures/npc-swallow-whole-audit.json`
- Test: `tests/npc-swallow.test.mjs`, `tests/npc-swallow-audit.test.mjs`

**Interfaces:**
- Produces: `parseSwallowWhole(item): { size, damage, rupture } | null`; `validateSwallowTable(raw): { entries, problems }`, `loadSwallowTable()`, `getSwallowTable()`, `setSwallowTable(entries)` (same shape as the carry table's); `swallowEntryFor(actor, table): { entry, item } | null` (hash match); `swallowDecision({ size, targetSize, swallowedSizes, capacity }): { ok, reason? }`; `swallowFull({ swallowedSizes, size, capacity })`; `ruptureFrees({ damageTypes, amount, rupture }): boolean` (piercing or slashing only, single amount); `swallowedAttackLegal(item): boolean` (unarmed, or weapon bulk "L" or 0).
- Table entries: `{ name, descriptionHash, size, damage, rupture, capacity?, heldBy }`.

- [ ] **Step 1: Write failing tests:** parse every item in the slice (size, formula, rupture); an item with changed text hashes differently and is not matched; `swallowDecision` for each size relation and capacity case; `ruptureFrees` boundaries; `swallowedAttackLegal` for fist, dagger (L), longsword (1); the audit test fails when a slice item has no table entry and no recorded exclusion reason.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-swallow.test.mjs tests/npc-swallow-audit.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Build the slice from the pf2e packs (`PF2E_SYSTEM_PACKS_DIR`; 164 items, 52 distinct variants) and generate the table with a one-off script in `tools/` that is not kept.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/npc-swallow.mjs data tests
git commit -m "feat: reviewed Swallow Whole table and rules helpers (Refs #1421)"
```

### Task 2: The Swallow Whole family and executor

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (family `swallowWhole`, recognized by `swallowEntryFor`, cost 1, requirement: a current grab target at or below the size), `scripts/dungeon-combat.mjs` (`applyNpcSwallowWhole` at the family dispatch near line 21959; a `swallows` flag reader/writer; table loading beside `ensureCarryTable`), `scripts/ui/ai-action-detail.mjs` or the descriptor text path (`describeNpcSelfAbility`) for the summary
- Test: `tests/dungeon-combat-swallow-whole.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1; `currentGrabTarget`, `releaseGrab`, `createRemainingAir` (`scripts/save-outcome-effects.mjs`), the Athletics roll helper used by other NPC checks (`rollNpcAbilitySaveDetailed`'s skill-check sibling; the worker names it).
- Produces: `applyNpcSwallowWhole(combat, combatant, item, descriptor, candidate): Promise<{ performed, text, ... }>`; `readSwallows(combat)`, `swallowRecordOf(combat, combatantId)`.

- [ ] **Step 1: Write failing tests:** success path (check beats Reflex DC): the target gets Grabbed and Slowed 1 (native conditions), Remaining Air, the damage once, a record with `swallowerId`, `damage`, `rupture`, `escapeDc`, the original grab is released, the token snaps to the swallower's cell; failure path changes nothing; capacity and size refusals; no current grab means not a candidate; changed item text means not a candidate.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-swallow-whole.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Apply conditions through the native condition API as `beginCarryOrRelease` does for Encumbered, recording what was applied so exit removes only that.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: AI actors use Swallow Whole (Refs #1421)"
```

### Task 3: Following, damage ticks and board upkeep

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`followSwallowed(combat, swallower)` called next to each `finishCarry` call, near lines 15325, 15935 and 16448; the per-turn damage in the end-of-turn pass; combat-end cleanup next to `endProseTogglesAtCombatEnd`; defeat handling of the swallower)
- Test: `tests/dungeon-combat-swallow-upkeep.test.mjs` (new)

**Interfaces:**
- Produces: `followSwallowed(combat, swallowerCombatant): Promise<void>` (teleport-placing every swallowed token at the swallower's cell with `{ teleport: true }`), `endSwallow(combat, swallowedId, { reason }): Promise<{ exited }>` (removes only module-applied conditions, Remaining Air, the Off-Guard effect, and the record; places the creature through the exit-space rule).

- [ ] **Step 1: Write failing tests:** after each of the three move kinds the swallowed token sits in the swallower's cell; the listed damage lands at the end of the swallowed creature's turn and not on other turns; combat end removes everything; a swallower that is defeated or whose token vanished frees the creature (with a GM note when no token); a pre-existing Slowed or Grabbed from another source is left alone.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-swallow-upkeep.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus Tasks 1 and 2. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: swallowed creatures follow, take damage and clear at the end (Refs #1421)"
```

### Task 4: Escape, Rupture and corpse cutting

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (candidate `escapeSwallow` and its executor dispatch near line 25880; a Rupture detector `handleSwallowRuptureActorUpdate(actor, changes, options)` on the existing `preUpdateActor`/`updateActor` pair, wired in `scripts/module.mjs` beside `handleCrumbleActorUpdate`; a GM Token HUD action "Cut free" on a dead swallower's token following `handleChariotRebuildHud`), `scripts/ostovite-chariot.mjs` (reuse `messageTargets`; export it if #1402 has not)
- Test: `tests/dungeon-combat-swallow-exit.test.mjs` (new)

**Interfaces:**
- Produces: `swallowEscapeCandidates(combatant, deps)`, `handleSwallowRuptureActorUpdate`, `handleSwallowCorpseHud(app, element)`; each frees through `endSwallow`.

- [ ] **Step 1: Write failing tests:** Escape success frees to an adjacent square and releases any other grab in the jaws, failure keeps it; a single 20-point slashing hit at Rupture 20 frees, 19 does not, bludgeoning does not, two hits of 10 do not; the detector acts once per update and only on the active GM; the HUD action appears only on a dead swallower with a swallowed creature, spends the 3 actions (a confirm dialog naming who cuts), then frees.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-swallow-exit.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.** Damage type and amount come from the HP-before stash and the newest chat message targeting the actor, as the #1156 detector reads them.
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Escape, Rupture and corpse cutting free the swallowed (Refs #1421)"
```

### Task 5: The swallowed creature's attacks

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the Strike candidate collection for a swallowed AI combatant; the swallower's target filtering), `scripts/agent-candidates.mjs` only if the filter belongs there
- Test: `tests/dungeon-combat-swallow-attacks.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** a swallowed AI creature is offered only legal attacks (`swallowedAttackLegal`) and only the swallower as target; the swallower is Off-Guard to them and not afterwards; the swallower is never offered a swallowed creature as a target.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-swallow-attacks.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: swallowed creatures attack only from inside (Refs #1421)"
```

### Task 6: Fast Swallow (needs #1403)

**Files:**
- Modify: `scripts/npc-reaction-overrides.mjs` (a reviewed "fast swallow" entry pinned to its text, trigger `reactorGrabs`, effect shape `useAbility` with `ability: "swallowWhole"`), `scripts/npc-reaction-triggers.mjs` (`EXECUTABLE_SHAPES` gains `useAbility`), `scripts/dungeon-combat.mjs` (dispatch in #1403's grab-reaction collector to `applyNpcSwallowWhole` using the creature just grabbed)
- Test: `tests/dungeon-combat-fast-swallow.test.mjs` (new), the reaction audit fixture

- [ ] **Step 1: Write failing tests:** the ten Fast Swallow rows are offered; a grab by the reactor runs Swallow Whole on the grabbed creature as the reaction (reaction spent, action not); a failed Swallow Whole still spends the reaction; a creature without Swallow Whole is not offered it; changed text disables it.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-fast-swallow.test.mjs tests/npc-reaction-other-coverage.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: Fast Swallow runs Swallow Whole on a grab (Refs #1421)"
```

### Task 7: Architecture docs, full suite, version bump, PR

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new `scripts/npc-swallow.mjs`, imported by `npc-self-parse.mjs` and `dungeon-combat.mjs`) and commit `docs/architecture.md`.
- [ ] **Step 2:** `npx vitest run` Expected: PASS.
- [ ] **Step 3:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 4: PR.** Body says "Refs #1421" (no closing keyword), lists which table items were excluded and why, and whether Task 6 shipped. It needs a live check (a giant with Swallow Whole swallowing a PC, the tick, Escape, a Rupture hit, a corpse cut), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs module.json
git commit -m "chore: architecture docs and version bump for #1421"
```
