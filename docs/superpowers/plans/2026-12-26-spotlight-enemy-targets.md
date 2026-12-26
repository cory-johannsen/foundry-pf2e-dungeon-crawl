# Spotlight Can Target Enemies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Theater Phantasm's Spotlight can be placed on any creature except itself within 50 feet, enemies included: a reviewed single-ally entry may carry `audience: "all"` (as area entries already do, #1762), the target pool then adds the standing opponents, and the AI never picks an enemy for a buff.

**Architecture:** `scripts/npc-ally-single-table.mjs` (validator, `noExtra` list) accepts `audience: "all"` on single entries; `resolveAllyBuffTargets` (`combat-leaves-3.mjs` ~1222) adds `combatantOpponents` for a single entry with it; the vocabulary candidate for an opponent target is tagged `hostileTarget: true`; the AI scorer skips a `hostileTarget` buff; the Spotlight row (`data/npc-ally-single-effects.json` `ally-single|spotlight-theater-phantasm`) gains `audience: "all"`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-spotlight-enemy-targets-design.md` (Refs #2726, #2271, #1762, #1759).

**Depends on:** nothing unmerged.

## Global Constraints

- **Rules text (pack, `blood-lords-bestiary`, Theater Phantasm, Spotlight; emotion, light, occult; free action; once per round):** "designates a target other than itself within 50 feet … +2 status bonus to Performance checks and resistance 10 to mental damage for 1 minute. If it uses this ability again on a new target, the former creature loses its spotlight." Any creature except the phantasm is legal, enemies included. (The ticket's "blindheim" is a slip: the blindheim's Spotlight is a different ability.)
- **`audience: "all"` on single entries:** the validator accepts `"all"` only on a single entry whose text allows any creature (`targetFilter: "creature"`); absent means allies only, exactly as today. The pool adds the standing opponents (not unconscious or dying) for such an entry; range (50 ft), line of sight, the emotion/mental immunity check (`immuneTraitsOf`, `buffEffectTraits`) and "already has the effect" apply to them as to allies. The self exclusion stays (no `includeSelf`). `replacesPrevious` works unchanged (an earlier spotlight on an ally or an enemy ends when a new target is chosen).
- **The Spotlight row** gets `audience: "all"`; its `reviewer` note drops the "owner-review point" sentence. The `descriptionHash` is unchanged (the pinned pack text is not edited).
- **The AI (the specifier's call, flagged for the owner in the PR body):** a vocabulary candidate whose target is an opponent carries `hostileTarget: true`; a pure benefit on an enemy can only hurt the AI, so the scorer never picks it. The candidate stays legal and visible (a GM can force it) but is not chosen; a creature with only enemies in range spends no action. **Naming:** `hostileTargetIdsOf` (`antagonize.mjs`) already means "ids a hostile action targets" and a buff is not hostile (`dungeon-combat.mjs:16417` reads it); the new field is a candidate flag only and does not change `hostileTargetIdsOf`. Task 1 reads whether anything besides the AI lists the vocabulary (a GM panel) so enemy targets help a GM-run phantasm.
- **Left out:** AI heuristics that would make buffing an enemy worthwhile; the passive Spotlight of the Clockwork Handler. `dungeon-combat.mjs` is edited only if Task 1 finds the scorer exclusion must live there (then one line; run the source-pin tests). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| single entry | `{ key, name, cost, rangeFeet, targetFilter, effectUuid, oncePerRound, replacesPrevious, ... }` | data/npc-ally-single-effects.json:509 |
| pool | `combatantAllies` / `combatantOpponents(combat, combatant)` combatants | combat-leaves-3.mjs:1219-1223 |
| candidate | the vocabulary entry for the single-ally buff with `targetId` | Task 1 |

## Review Focus

- The vocabulary lists the ally and the enemy within 50 ft, the enemy tagged `hostileTarget`; one out of range or line of sight is not listed; an emotion-immune creature is skipped.
- The AI scorer never picks the enemy; the executor applies the effect to an enemy when forced.
- A second use on a new target removes the old one, whichever side.
- Every existing ally-only single entry behaves exactly as before.

## File Structure

- Modify `scripts/npc-ally-single-table.mjs`, `scripts/combat-leaves-3.mjs`, the vocabulary builder and scorer Task 1 names, `data/npc-ally-single-effects.json`; tests `tests/npc-ally-single-*.test.mjs`, `tests/dungeon-combat-ally-*.test.mjs`, a new `tests/spotlight-enemy-targets.test.mjs`.

---

### Task 1: Find the lists

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Find where the single-ally buff candidate is built (59:  noExtra(e, ["key", "name", "descriptionHash", "cost", "rangeFeet", "targetFilter", "filters", "effectUuid", "choices", "tempHp", "heal", "immunityWindow", "requireme
112:      noExtra(e.tempHp, ["amount"], "tempHp", p);
120:      noExtra(e.heal, ["formula", "includeSelf", "ignoreImmunity"], "heal", p);) and the scorer that ranks it; name the one place to set `hostileTarget` and the one place the scorer skips it. Check whether anything besides the AI lists the same vocabulary (a GM panel, a forced-action menu), so enemy targets appear for a GM-run phantasm and are not mis-tagged there.

### Task 2: The key, the pool and the AI rule

**Files:** Modify the files above; Test the ally-single tests and the new test.

**Interfaces:**
- Produces: entry field `audience: "all"` on a single entry; candidate field `hostileTarget: boolean`.

- [ ] **Step 1: Write the failing tests** (an unlinked Theater Phantasm with its real item, one ally and one enemy within 50 ft, live-shaped): the vocabulary lists both with the enemy tagged `hostileTarget`; the AI scorer does not pick the enemy; the executor applies the effect to an enemy when forced; a second use on a new target removes the old one, whichever side; an enemy out of range or line of sight is not listed; an emotion-immune creature is skipped; the validator accepts `audience: "all"` on a `targetFilter: "creature"` single entry and rejects it elsewhere; the existing ally-only single entries behave exactly as before.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-ally-single-*.test.mjs tests/spotlight-enemy-targets.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator key, the pool line (`!isArea && params.audience === "all"`, mirroring the area line), the `hostileTarget` tag, the scorer skip and the row edit.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/dungeon-combat-ally-area-*.test.mjs`, the source-pin tests if `dungeon-combat.mjs` was touched, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Theater Phantasm forced to use Spotlight on a scratch ally and then on a scratch enemy: the effect lands, the old one goes; the AI-run phantasm never spotlights the enemy.
- [ ] **Step 6: Commit** `git commit -m "feat(#2726): Spotlight can target enemies"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture impact: none (edits to existing files).
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: `audience: "all"` validator and pool (Task 2); self exclusion and `replacesPrevious` unchanged (Task 2 tests); the row edit (Task 2); the AI rule (Task 2); Task 1's vocabulary-list check; the seven spec tests (Task 2).
- Found beyond the spec: `hostileTargetIdsOf` already exists with a different meaning, so the plan names the new field as a candidate flag only and leaves that function alone.
- Left to code reads at implementation: the candidate builder and scorer locations (Task 1).
- Types: `audience`, `hostileTarget` are named the same in every task.
