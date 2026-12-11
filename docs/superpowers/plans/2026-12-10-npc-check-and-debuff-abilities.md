# NPC Skill-Check and Debuff Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** NPCs use Call to Halt, Goblin Song, Fiery Rhetoric, Hunted Fear, Pyre's Mercy, Remember, You're Under Oath, Cite Precedent, Fickle Prophecy, Kharnas's Blessing and Hypnotic Stare, plus (late, after #1760) the four check-first marks: Conduct the Experiment, Medical Malpractice, Sage's Analysis and Accelerating Inquest.

**Architecture:** A reviewed table `data/npc-check-abilities.json` (pinned per item by `descriptionHash`) and a new `scripts/npc-check-abilities.mjs` (pure: validation, matching, target-DC comparison, per-degree outcome selection, immunity rules). A new self-ability family `checkVsDc` in `scripts/npc-self-parse.mjs` is executed by `applyNpcCheckVsDc` in `scripts/dungeon-combat.mjs`: the NPC rolls its skill once, compares to each target's DC, and applies the degree's outcomes through `applyOutcomeEffects` (`scripts/save-outcome-effects.mjs:689`, called with the same context `dungeon-combat.mjs` builds near line 25173). Shape B (`check: null`) skips the roll and applies one `onUse` outcome. Demoralize-kind entries reuse the existing Demoralize roll and result.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-check-and-debuff-abilities-design.md` (#1761; the four check-first marks depend on #1760)

## Global Constraints

- Entry shape: `check: { kind: "skill" | "demoralize", skill, dc }` (`dc` a target defence such as Will) or `null` (shape B); `targets`: one foe (the #922 pick), up to two foes, or all foes in an area; `outcomes` per degree in #987's outcome vocabulary (shape B has one `onUse`); `immunity: { trigger: "always" | "critFailure", duration }` through the #1056 `abilityImmunity` window (Call to Halt 10 minutes always, Goblin Song on a critical failure, Remember, You're Under Oath 24 hours always). Targets already immune are skipped.
- Completeness rule: an entry is accepted only when its outcomes plus its own fields cover every benefit in the text; otherwise it is left out and listed in the audit with the missing part. A changed description disables its entry. The audit fixture fails on a new unreviewed variant. Aura-style debuffs are left out and listed for the aura machinery.
- Demoralize-kind entries (Hunted Fear, Pyre's Mercy): the existing Demoralize roll, frightened result and 10-minute immunity run unchanged; the entry adds only the rider as an extra outcome on success and critical success. Plain NPC Demoralize is untouched.
- Check-first marks: four `checkVsDc` entries whose success outcome is a #1760 mark; the mark and its lifecycle belong to #1760's family. A payoff #1760 cannot express leaves the ability out. These four are in the last task; the rest ship first.
- Effects that outlive combat carry their own flag, not `agentSelfEffect` (the #1249 lesson). Remember, You're Under Oath's 10-minute Deception penalty uses the system's own effect (a `ChoiceSet` of -2 or -4 on Lie).
- Not here: Arcane Consumption, Inhale Light, Drain Light (counteracts, #1956).
- Entries name their targets in the vocabulary; rows leave `unmodeledTarget`.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-check-abilities.mjs`, so Task 5 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **One roll, many DCs.** The NPC rolls once (`actor.getStatistic(skill).check.roll({ dc, createMessage: true, skipDialog: true })` inside the existing dialog-suppression wrapper the Demoralize path uses, `dungeon-combat.mjs` near 24801); the roll total is compared per target with the existing `degreeOfSuccess(total, dc, natural)` (imported at `dungeon-combat.mjs:307`), so natural 1/20 steps apply per target. The worker confirms the statistic method against a real NPC skill and records it.
- **Immunity window** reuses the flag written at `dungeon-combat.mjs` near 21065 (`abilityImmunity[slug] = worldTime + seconds`) and `hasAbilityImmunity` (near 8229) but per target: `abilityImmunity` is stored on the target actor, so a target immune to this ability is skipped (the pure module's `skipImmune`). A `critFailure` trigger writes the window onto the caster's own flag against that target id, since the immunity there protects the target from the same user; the worker keeps whichever the #1056 shape supports and notes it.
- **Demoralize kind** calls `runManeuverCheck("demoralize", ...)` and `applyManeuverOutcome("demoralize", ...)` (`dungeon-combat.mjs:21154`) exactly as the warning shot does (near 24801), reads the returned outcome, and then runs the entry's rider outcomes through `applyOutcomeEffects` on success or critical success only. Demoralize's own 10-minute immunity (`setDemoralizeImmunityUntil`, `:7832`) is set by that existing path and is not duplicated.
- **Area targets** ("all foes in an area") use the entry's `radiusFeet` against `pf2eDistanceFeet` from the caster, line of sight required; "up to two foes" are the two best-ranked legal foes (Strike-candidate ordering).
- **Vocabulary:** one entry per legal target set (one foe each for single-target; one entry for area; one entry for the best pair) to avoid combinatorial candidates.

## Review Focus

- A target immune to the ability (window active): skipped; all targets immune: not offered; the check is never rolled for nothing.
- One roll against two targets with different DCs yields two different degrees.
- Goblin Song's immunity is written only on a critical failure; Call to Halt's and Remember, You're Under Oath's always.
- A shape B ability with no legal foe in range or sight: not offered.
- Hunted Fear's rider on a failure: not applied; on a success: applied once.
- A changed description for any of the entries: only that entry is disabled.
- A check-first mark whose #1760 payoff cannot be expressed: left out and listed, not half-applied.
- Plain NPC Demoralize and the player-side checks are unchanged.

---

### Task 1: Table, pure module and audit fixture

**Files:**
- Create: `scripts/npc-check-abilities.mjs`, `data/npc-check-abilities.json`, `data/schema/npc-check-abilities.schema.json`, `tests/fixtures/npc-check-abilities-slice.json` (the real items), `tests/fixtures/npc-check-abilities-audit.json`
- Test: `tests/npc-check-abilities.test.mjs`, `tests/npc-check-abilities-audit.test.mjs`

**Interfaces:**
- Produces: `validateCheckTable(raw): { entries, problems }`, `loadCheckTable()`, `getCheckTable()`, `setCheckTable(entries)`; `checkEntryFor(item, table): entry | null`; `degreesForTargets(total, natural, targets): { targetId, degree }[]`; `outcomesFor(entry, degree)`; `skipImmune(entry, targets, immunityOf): target[]`; `immunityToWrite(entry, degree): { seconds } | null`.

- [x] **Step 1: Write failing tests:** each accepted real item matches and a one-word change does not; `degreesForTargets` over two DCs from one total; `immunityToWrite` for `always` (any degree) and `critFailure` (only degree 0); `skipImmune`; the validator rejects an outcome kind outside #987's vocabulary and a missing `onUse` on shape B; the audit test lists left-out entries (aura-style, uncovered benefit) with the missing part and fails on an unreviewed variant.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-check-abilities.test.mjs tests/npc-check-abilities-audit.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Build the slice and table from the pf2e packs (pinned 8.7.2; see #1909), applying the completeness rule to each text.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-check-abilities.mjs data tests
git commit -m "feat: reviewed NPC check-ability table and rules (Refs #1761)"
```

### Task 2: checkVsDc family, roll and per-target outcomes

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (family `checkVsDc` via `checkEntryFor`; description naming targets), `scripts/dungeon-combat.mjs` (`applyNpcCheckVsDc`, candidate builder branch, family dispatch near 21959, immunity write)
- Test: `tests/dungeon-combat-check-vs-dc.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1. Produces: `applyNpcCheckVsDc(combat, combatant, item, descriptor, candidate)`.

- [ ] **Step 1: Write failing tests:** one roll compared to each target's DC; per-degree outcomes applied through `applyOutcomeEffects` with the standard context; immune targets skipped and nothing rolled when all are immune; Call to Halt and Remember, You're Under Oath write their windows after any result, Goblin Song only after a critical failure; a gate that fails at execution spends nothing; one failing outcome never stops the others.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-check-vs-dc.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: NPCs roll a skill check against foes' DCs (Refs #1761)"
```

### Task 3: Shape B (no roll) and Demoralize-kind entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (the `check: null` path; the Demoralize-kind path with rider outcomes)
- Test: `tests/dungeon-combat-check-shape-b.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** a shape B ability applies `onUse` to every selected target with no roll; Hunted Fear and Pyre's Mercy run the existing Demoralize flow and apply the rider on success and critical success only, with Demoralize's own immunity recorded once; plain Demoralize candidates are unchanged.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-check-shape-b.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify pass:** same command plus Task 2's and the existing Demoralize tests (`tests/dungeon-combat-demoralize*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: no-roll debuffs and Demoralize-kind abilities (Refs #1761)"
```

### Task 4: Check-first marks (needs #1760 merged)

**Files:**
- Modify: `data/npc-check-abilities.json` (the four entries), `scripts/dungeon-combat.mjs` (a `mark` outcome kind in the checkVsDc outcome path that calls #1760's mark application with the chosen foe)
- Test: `tests/dungeon-combat-check-first-marks.test.mjs` (new)

- [ ] **Step 1: If `scripts/npc-marked-target.mjs` is not on `origin/main`, stop and tell the dispatcher; do not rebuild #1760.**
- [ ] **Step 2: Write failing tests:** a success outcome creates the #1760 mark bound to the chosen foe and a failure creates none; the four entries whose payoff #1760 cannot express are left out and listed in the audit.
- [ ] **Step 3: Run to verify failure:** `npx vitest run tests/dungeon-combat-check-first-marks.test.mjs` Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify pass:** same command plus #1760's tests. Expected: PASS. Commit:
```bash
git add scripts data tests
git commit -m "feat: check-first mark abilities (Refs #1761)"
```

### Task 5: Vocabulary, audit, architecture, version, PR

- [ ] **Step 1:** Add `tests/npc-check-abilities-vocabulary.test.mjs` asserting each entry names its targets (single foe, the pair, the area).
- [ ] **Step 2:** Regenerate the self-ability audit fixture rows (`unmodeledTarget` to modeled for accepted entries; left-out entries and the three counteracts keep their class with the recorded reason) and review the diff.
- [ ] **Step 3:** Run `update-architecture-docs` (new `scripts/npc-check-abilities.mjs`, imported by `npc-self-parse.mjs` and `dungeon-combat.mjs`) and commit its output.
- [ ] **Step 4:** `npx vitest run` Expected: PASS.
- [ ] **Step 5:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [ ] **Step 6: PR.** Body says "Refs #1761" (no closing keyword), lists accepted and left-out entries and the skill-roll method. It needs a live check (a Call to Halt on two foes; a Hunted Fear Demoralize), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts data tests module.json
git commit -m "feat: check-ability vocabulary, audit rows, architecture; bump version for #1761"
```
