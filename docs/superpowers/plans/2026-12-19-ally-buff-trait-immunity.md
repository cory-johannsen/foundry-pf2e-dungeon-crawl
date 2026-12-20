# Ally Buff Trait Immunity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The ally-area and ally-single table buffs that carry the emotion or mental trait skip a creature immune to that trait, at offer and at apply, and name it in the summary.

**Architecture:** Reuse #3122's `immuneToEffectTraits` / `abilityEffectTraits` (`scripts/effect-trait-immunity.mjs`) in the target lists of `scripts/npc-ally-area-table.mjs` and `scripts/npc-ally-single-table.mjs` and the apply step `scripts/npc-ally-area-apply.mjs`. The traits come from the ability item at run time, so no table field is added.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-ally-buff-trait-immunity-design.md (#3130)`

**Depends on:** #3122 implemented (`scripts/effect-trait-immunity.mjs`). Read the merged helper first.

## Global Constraints

- Affected rows (24 across 12 abilities; the real item traits decide, not this list): ally-area: Dire Warning, Battle Cry (four texts, `mental` plus `emotion` on three), Call to Blood, Lantern of Hope (two), Stoke the Fervent (two); ally-single: Word of Heroism (two) and Word of Caution (four) (mental), Words of Encouragement, Bosun's Command, Leader's Command, Plunderer's Command, Captain's Command (emotion, mental), Spotlight (emotion only); Inspiring Display is #3122's. The other 24 table rows carry neither trait and stay untouched.
- Offer: a target list drops an ally immune to a trait the ability carries, including the user when the entry affects itself (`includeSelf`); an ability with no non-immune target is not offered (as with no ally in range today).
- Apply: `applyAllyArea` re-checks each target; an immune ally gets no effect and no immunity window; the summary names them: "<Name> is immune to mental effects and is unaffected."
- Unreadable immunities fail closed (the ally is skipped), as #3122.
- Left out: traits other than emotion/mental (damage-type immunities such as Healing Pulse's electricity; its `ignoreImmunity` is deliberate) and other ability families.
- Runtime change (`scripts/`): world reload. No `module.json` version edits; targeted tests only.

## Live data shape

As #3122 (live `Immunity` objects with `test()`; plain `{ type, exceptions }`); item traits from `item.system.traits.value` (Array). The real items' traits are read in Task 1 from `~/pf2e-data` to confirm the 24 rows.

## Review Focus

- Battle Cry's `mental`-only text still reaches an emotion-immune ally; its `emotion` texts do not. Task 1.
- Spotlight skips an emotion-immune ally only. Task 1.
- An exception covering the trait does not block. Task 1.
- All targets immune: the ability is not offered. Task 1.
- A stale offer is re-checked at apply and the summary names the immune ally. Task 2.
- The 24 untouched rows behave as before. Task 2.

---

### Task 1: Offer

**Files:**
- Modify: `scripts/npc-ally-area-table.mjs` and `scripts/npc-ally-single-table.mjs` (or the target-selection functions they feed; `grep -n "resolveAllyBuffTargets\|allyMatchesBuffFilter" scripts/*.mjs` finds the shared path: prefer one change there, applying `abilityEffectTraits(item)` and `immuneToEffectTraits`)
- Test: `tests/npc-ally-area-table.test.mjs`, `tests/npc-ally-single-table.test.mjs`, `tests/dungeon-combat-ally-area-filters.test.mjs`

- [x] **Step 1:** From `~/pf2e-data/packs/pf2e` read the traits of every table row's item; confirm 24 rows / 12 abilities carry emotion or mental (message the planner if not).
- [x] **Step 2: Write the failing tests** (the cases in Review Focus, live `Immunity` objects and plain rows). **Step 3: Run to verify failure:** `npx vitest run tests/npc-ally-area-table.test.mjs tests/npc-ally-single-table.test.mjs tests/dungeon-combat-ally-area-filters.test.mjs`. **Step 4: Implement. Step 5: Run, PASS. Commit** `feat(#3130): table buffs skip allies immune to their emotion or mental trait`.

### Task 2: Apply and gate

**Files:**
- Modify: `scripts/npc-ally-area-apply.mjs` (re-check at apply; summary line), the single-ally apply path in `scripts/combat-leaves-4.mjs` (the same re-check, one call)
- Test: `tests/npc-ally-area-apply.test.mjs`, `tests/dungeon-combat-ally-single-exec.test.mjs`, `tests/npc-ally-area-vocabulary.test.mjs`

- [x] **Step 1: Write the failing tests:** an ally that turned immune after the offer receives nothing and no immunity window and is named in the summary; the other targets still receive the effect; an unchanged row (Enraging Whistle) behaves as before.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#3130): table buffs re-check immunity at apply`.
- [x] **Step:** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` together with the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs`; green. PR "Refs #3130, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3130 to `in review`, then `verification`. Deployment impact: `scripts/`, a world reload. The ops-verifier checks live in the zz scratch scope: a Dire Warning near a mental-immune ally leaves that ally unbuffed and names it. (Ran: 80 files, 1413 tests, green. skipped: PR left to the dispatcher/worker; live gate left to the ops-verifier; versions are assigned at merge)

## Self-review

Spec design 1 Tasks 1-2 (no table field); 2 Task 1; 3 Task 2; 4 Global Constraints. Testing paragraph: Tasks 1-2. Architecture impact none expected.
