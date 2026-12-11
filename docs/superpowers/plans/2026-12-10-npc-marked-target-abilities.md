# NPC Abilities That Mark a Foe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** NPCs use the twelve abilities whose linked effect carries a `TokenMark`: Hunt Prey (54 rows), Hunt Will, Lawbringer, Challenge Foe, Engaging Duel, Sight Prey, Hunter's Onslaught, Denounce, Guiding Words, Davai!, Magnificent...! and Pinpoint Weakness.

**Architecture:** A reviewed table `data/npc-marked-target-abilities.json` (pinned per item by `descriptionHash`) and a new `scripts/npc-marked-target.mjs` (pure: validation, matching, legal-foe filtering from injected facts, ally-audience selection, completeness check). A new self-ability family `markedTargetEffect` in `scripts/npc-self-parse.mjs` yields one vocabulary entry per legal foe; `applyNpcMarkedTarget` in `scripts/dungeon-combat.mjs` binds the effect's `TokenMark` with the existing `bindTokenMarkEffect` (`scripts/targeted-feat-actions.mjs:198`), deletes a prior mark from the same ability, and for the five ally-sharing abilities applies the ally effect to each ally who can hear or see the caster.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-npc-marked-target-abilities-design.md` (#1760; depends on #1758, builds on #922, #946, #1102)

## Global Constraints

- **Depends on #1758 being merged** (its `hears` filter in `allyMatchesBuffFilter` and its shared ally-effect application). If `origin/main` lacks the `hears` filter type, stop and tell the dispatcher.
- Table entries (pinned by `descriptionHash`; a changed description disables the entry) carry: the target constraint (range, can see, can see and hear, or Hunt Will's "living creature with the highest Will modifier"), the caster effect, an optional ally effect with audience (those who hear or see), riders and the lifecycle.
- One vocabulary entry per legal foe, ranked like Strike candidates; the `TokenMark` rule's `uuid` is pre-filled with the chosen foe's token (never an unbound mark, which prompts on the unattended client); a prior mark from the same ability is deleted first.
- Ally marks (Denounce, Guiding Words, Pinpoint Weakness, Davai!, Magnificent...!): the caster's effect is created first; the ally effect is then applied to each ally who can hear or see the caster (#1758's `hears` filter plus a sight check), with the same foe bound.
- Lifecycle (#946): the mark is removed when the foe is defeated or leaves, when the caster re-designates, and at combat end; allied marks go with the caster's. Challenge Foe's "until it's defeated, it flees, or the encounter ends" uses the same handling.
- Completeness rule: an entry is accepted only when its effects plus its own fields cover every benefit in the text. Challenge Foe's Demoralize attempt and Sight Prey's per-hit rider are carried as entry fields only if the existing machinery can run them. Hunter's Onslaught (aura, granted item, temp HP), Hunt Prey rows with no linked effect and Evoke Fault (no `TokenMark`; a next-Strike bonus, then Clumsy) go through the same rule; anything not covered is left out and listed in the audit with the missing part.
- Requirements use the closed predicate set as in #946; an unreadable requirement means the ability is not offered.
- Not here: Conduct the Experiment, Medical Malpractice, Sage's Analysis, Accelerating Inquest (skill check first, #1761).
- Each entry names its foe and any allies receiving the bonus; rows leave `unmodeledTarget`; the audit fixture fails on a new unreviewed variant.
- Foundry 14 only. Deployment impact: none. Architecture impact: new `scripts/npc-marked-target.mjs`, so Task 4 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Planner decisions and findings

- **Reuse the feat-side machinery, do not copy it.** `bindTokenMarkEffect(effectSource, markSlug, targetTokenUuid)` (`targeted-feat-actions.mjs:198`), the opponents shape built for `computeTargetedSelfEffectVocabularyEntries` (`dungeon-combat.mjs` near 14190: `{ id, name, hasLineOfSight, distanceFeet, tokenUuid, token, actor }`), `resolveOpponentForTurn`, `hasLineOfSight`, `pf2eDistanceFeet`, and the mark flag `markTargetTokenUuid` that the combat-end sweep and #946's lifecycle already read (`dungeon-combat.mjs:10468`, `:18302`) are used as they are. That feat path is character-only; the NPC path is the new family, not an edit to it.
- **Mark slug** is read per entry from the linked effect's own `TokenMark` rule (`effect.system.rules`), recorded in the table by the worker; a missing or multiple slug rejects the entry (completeness rule).
- **Prior mark removal** uses the existing helper that finds an actor's effects bound to a token (`targeted-feat-actions.mjs:227` collects `TokenMark` uuids by slug); delete only effects whose `flags.pf2e-dungeon-crawl.markedBy` equals this ability's slug (the family sets that flag on the effects it creates).
- **Effect tagging:** effects keep `agentSelfEffect` for the combat-end sweep (as the feat path and #981 do), so combat-end cleanup removes them; no dedicated flag is needed (unlike #1743/#1744, these end with the encounter).
- **Hunt Will's target** ("living creature with the highest Will modifier") is computed in the pure module from injected `{ id, willMod, living }` facts; ties by id.
- **Ranking** reuses the Strike-candidate ordering the worker finds in the vocabulary builder (nearest, then lowest HP fraction); the cap is the existing vocabulary cap for one-entry-per-target abilities (#922).
- **Hunt Prey rows:** 54 creature rows share one ability; the table is keyed by ability name and hash, with `rowsLeftOut` listing creatures whose item text differs (hash mismatch) in the audit.

## Review Focus

- A foe out of range, not seen, or not heard when the entry requires it: not offered; refused at execution if it changed.
- Re-using the ability on a second foe: the first mark is gone, only one remains.
- The marked foe is defeated or leaves: its mark (and allied marks) are removed; combat end removes the rest.
- An ally who is deaf, out of line of sight or unconscious gets no ally mark; an ally already marked with the same foe is not duplicated.
- No token on the viewed canvas for the caster: nothing offered (the system ignores a `TokenMark` there).
- Hunt Will with no living creature, and with a Will-modifier tie.
- A changed description for any of the twelve: only that entry is disabled; Evoke Fault with an uncovered rider is left out and listed.
- The feat-side Hunt Prey for characters is unchanged.

---

### Task 1: Table, pure module and audit fixture

**Files:**
- Create: `scripts/npc-marked-target.mjs`, `data/npc-marked-target-abilities.json`, `data/schema/npc-marked-target-abilities.schema.json`, `tests/fixtures/npc-marked-target-slice.json` (the real items), `tests/fixtures/npc-marked-target-audit.json`
- Test: `tests/npc-marked-target.test.mjs`, `tests/npc-marked-target-audit.test.mjs`

**Interfaces:**
- Produces: `validateMarkedTable(raw): { entries, problems }`, `loadMarkedTable()`, `getMarkedTable()`, `setMarkedTable(entries)`; `markedEntryFor(item, table): entry | null`; `legalFoes(entry, foes, facts): foe[]` with foe `{ id, hasLineOfSight, canHear, distanceFeet, willMod, living }`; `allyAudience(entry, allies): ally[]`; `markEffectsToRemove(effects, abilitySlug): effect[]`. Entry: `{ key, name, descriptionHash, markSlug, target: { rangeFeet?, requires: "see" | "seeAndHear" | "any", pick?: "highestWill" }, casterEffectUuid, allyEffect?: { uuid, audience: "hear" | "see" | "hearOrSee" }, riders?, requirements?, heldBy: [] }`.

- [x] **Step 1: Write failing tests:** each accepted real item matches and a one-word change does not; `legalFoes` per constraint including Hunt Will's pick and tie; `allyAudience` excludes deaf, unseen and unconscious allies; `markEffectsToRemove` returns only this ability's marks; the validator rejects an entry whose effect has no or several `TokenMark` rules; the audit test lists the left-out entries with the missing part and fails on an unreviewed variant.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/npc-marked-target.test.mjs tests/npc-marked-target-audit.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.** Build the slice and table from the pf2e packs (pinned 8.7.2; see #1909), applying the completeness rule to each linked effect's rules.
- [x] **Step 4: Run to verify pass:** same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-marked-target.mjs data tests
git commit -m "feat: reviewed NPC marked-target table and rules (Refs #1760)"
```

### Task 2: Family, candidates (one per legal foe) and execution

**Files:**
- Modify: `scripts/npc-self-parse.mjs` (family `markedTargetEffect` via `markedEntryFor`; description naming the foe and allies), `scripts/dungeon-combat.mjs` (candidate builder branch near the `ALLY_BUFF_FAMILIES` branch at 9047; `applyNpcMarkedTarget`; family dispatch near 21959)
- Test: `tests/dungeon-combat-marked-target.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1. Produces: `applyNpcMarkedTarget(combat, combatant, item, descriptor, candidate)`.

- [x] **Step 1: Write failing tests:** one entry per legal foe with labels naming the foe; execution creates the caster effect with the `TokenMark` `uuid` set to the foe's token (assert the created source) and `agentSelfEffect`, deletes the ability's prior mark first, re-checks range and sight at execution and spends nothing when they fail; a caster with no active token gets nothing offered and `performed: false`; an unreadable requirement is not offered.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-marked-target.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus the feat-side tests (`tests/targeted-feat-actions*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: NPCs mark a chosen foe (Refs #1760)"
```

### Task 3: Ally marks and lifecycle

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (ally half of `applyNpcMarkedTarget` through #1758's shared ally-effect application and `hears` filter plus a sight check; removal of caster and allied marks on foe defeat or leaving, re-designation and combat end, in the existing #946 lifecycle seams that read `markTargetTokenUuid`)
- Test: `tests/dungeon-combat-marked-target-allies.test.mjs` (new)

- [x] **Step 1: Write failing tests:** the five ally-sharing abilities apply the ally effect (bound to the same foe) to each ally who hears or sees and skip a deaf, unseen or unconscious one and one that already has it; one failed creation never stops the rest and adds a GM note; the foe's defeat, the foe leaving, re-designation and combat end remove the caster's and allied marks; a Challenge Foe-style "flees" ends it.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-marked-target-allies.test.mjs` Expected: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify pass:** same command plus Task 2's and the #946 lifecycle tests (`tests/dungeon-combat-marked*.test.mjs`). Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "feat: allied marks and mark lifecycle for NPC abilities (Refs #1760)"
```

### Task 4: Vocabulary, audit, architecture, version, PR

- [x] **Step 1:** Add `tests/npc-marked-target-vocabulary.test.mjs` asserting each entry names its foe and any allies receiving the bonus.
- [x] **Step 2:** Regenerate the self-ability audit fixture rows (`unmodeledTarget` to modeled for accepted entries; the left-out ones, and the four #1761 abilities, keep their class with the recorded reason) and review the diff.
- [x] **Step 3:** Run `update-architecture-docs` (new `scripts/npc-marked-target.mjs`, imported by `npc-self-parse.mjs` and `dungeon-combat.mjs`) and commit its output.
- [x] **Step 4:** `npx vitest run` Expected: PASS.
- [x] **Step 5:** Bump `module.json` (`git fetch origin`, read `origin/main`'s version, add one patch, never reuse).
- [x] **Step 6: PR.** Body says "Refs #1760" (no closing keyword), lists accepted and left-out entries. It needs a live check (a Hunt Prey wolf; a Denounce with a deaf ally), so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, keeps the issue open.
```bash
git add docs scripts data tests module.json
git commit -m "feat: marked-target vocabulary, audit rows, architecture; bump version for #1760"
```
