# Defend Our Union Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Beast Lord with Defend Our Union reacts when a foe successfully Strikes its united companion within 15 feet: it Strides toward the foe, Strikes it, and a successful Strike reduces the companion's damage by the lord's level (twice on a critical success).

**Architecture:** A new leaf `scripts/defend-our-union.mjs` (pinned feat check, the reaction policy, the Stride-then-Strike execution, the reduction). `collectDefensiveReactionOptions` (`scripts/combat-leaves-4.mjs:521`) only gathers reactions for `reactor = target`, so the `damageIncoming` trigger gets a partner pass: one call at the end of that function (one condition in that file) asks the leaf for the united partner's option. The Stride and Strike reuse the pattern of `scripts/ally-reaction-grants.mjs` (#1949: `strideByPosture`, a variant-0 Strike through injected core functions); the executor dispatch joins `executeShieldBlock`'s kind dispatch (`combat-leaves-2.mjs:833-839`, as Energy Ward's `resistTriggeringType` does, `reaction-intercept-core.mjs:55`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-defend-our-union-design.md` (Refs #4089, #4015, #3985, #4077).

**Depends on:** #4113's code (the token-based reaction seam: `moduleCombatFor` finds the lord's combat through a united minion's token, plan `2026-12-27-united-companion-token-seams.md`; without it a GM or player hit on a minion companion never reaches `collectDefensiveReactionOptions`). #4015's code is now on `main` (`unitedCompanionOf` in `united-companions.mjs:194`, the `unitedCompanionWithin` predicate, `unified-stance.mjs`), as are #3985 and #4077's fix (42bd11ade). The ticket therefore carries `blocked` until #4113's code merges.

## Global Constraints

- **Text (pf2e 8.7.2):** Defend Our Union (Beast Lord, level 16, reaction, trait `mythic`, prerequisite Beast Lord Dedication, no frequency, no Mythic Point cost): "Trigger: You and your companion are within 15 feet of each other, and a foe successfully Strikes your united companion. You can protect your companion from danger with a well-timed attack. You can immediately Stride toward the triggering enemy and can make a Strike against them if they would be in the first range increment of your ranged weapon or within your melee reach. If this Strike is successful, reduce the damage to your companion by your level, or twice your level if the Strike was a critical success."
- **Pin:** the feat by name and `descriptionHash` (a throwaway script from the pack text, never typed; a drifted text is ignored): `hasDefendOurUnion(actor): boolean`.
- **Trigger collection:** for a hit on a creature with a united partner, the partner pass asks whether the partner holds the pinned feat, has its reaction, is AI-controlled and standing, and the pair is within 15 feet (`unitedCompanionWithin`, #4015). Resolve the companion through its token (`unitedCompanionOf`) so it works with a minion that has no combatant (#4077).
- **Policy (the specifier's call, flagged for the owner):** taken when a Strike is possible after the Stride (the foe within melee reach, or in the first range increment of a ready ranged weapon) and the hit has damage above 0; no smarter threshold. The lord Strides its full Speed toward the attacker with reactions suppressed, then Strikes at variant 0.
- **Reduction:** success reduces the pending damage by the lord's level, a critical success by twice the level, never below 0; a miss reduces nothing; the reaction is spent either way (`markReactionUsed`). Reduction happens before damage is applied (the Shield Block ordering; `shieldBlockRequest`-style single `applyDamage`).
- **Left out:** a hit by a spell or other non-Strike (the text says "Strikes"); a player lord (a note card says the reaction is available, as `ally-reaction-grants` does); fixing the minion Combatant gap (#4077's own work).
- Tests and fixtures use made-up names. `dungeon-combat.mjs` frozen (#2388): not touched; `combat-leaves-4.mjs`/`combat-leaves-2.mjs` edits are one-liners. New `module.mjs` lines (none expected) obey the module-load test. Agents never bump `module.json`.
- Architecture impact: a new leaf imported by `combat-leaves-4.mjs` and `combat-leaves-2.mjs`; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| `damageIncoming` ctx | the trigger's `ctxBase` (`damageTypes`, `incomingDamage`, `isStrike`, `isMelee`) | Task 1 |
| pending damage | how `applyDamage` takes a reduction (`shieldBlockRequest` precedent) | Task 1 |
| companion token | a minion companion token with no combatant (#4077); `unitedCompanionOf` result | Task 1 |
| Stride then Strike | `strideByPosture`, the variant-0 Strike in `ally-reaction-grants.mjs` | Task 1 |

## Review Focus

- A hit on the companion within 15 feet triggers the lord's Stride and Strike; success reduces by the level, critical success by twice the level, a miss reduces nothing but spends the reaction.
- A companion 20 feet away, a spent reaction, no Strike possible after the Stride, or damage 0 offers nothing; a player lord gets a note and no action; a drifted feat text is ignored.
- A united minion companion with no combatant still triggers; a non-united hit is unchanged; Shield Block and Energy Ward behave as before.
- The reduction never drops the damage below 0.

## File Structure

- Create `scripts/defend-our-union.mjs`, `tools/gen-defend-our-union-pin.mjs`, `data/defend-our-union-pin.json`, `tests/defend-our-union.test.mjs`.
- Modify `scripts/combat-leaves-4.mjs` (the partner pass), `scripts/combat-leaves-2.mjs` (the executor dispatch), `scripts/reaction-intercept-core.mjs` only if Task 1 shows the reduction is applied there, `docs/architecture.md`.

---

### Task 1: Live reads (read-only; the live part by the ops-verifier in the zz scratch scope)

**Files:** none; findings go in the PR body.

- [ ] **Step 1:** Read where `damageIncoming` hands the reaction the roll and how a pending damage amount is reduced (`grep -n "damageIncoming\|shieldBlockRequest" scripts/*.mjs`); read the live Stride-then-Strike primitives in `ally-reaction-grants.mjs` and whether a foe's attack can target a companion token with no combatant; confirm `unitedCompanionOf`'s merged shape from #4015.

### Task 2: The leaf, the partner pass and the reduction

**Files:** the Create and Modify lists above.

**Interfaces:**
- Produces: `hasDefendOurUnion(actor): boolean`; `defendOurUnionOptions(combat, target, attacker, ctx): Option[]` (the partner pass; `{ reactor, def, ctx }` as the collector returns); `DEFEND_OUR_UNION_KIND = "defendUnion"`; `executeDefendOurUnion(combat, chosen, attacker, decision, core): Promise<{ reduction: number, performed: boolean }>`; `unionReduction(level, outcome): number`.
- Consumes: `unitedCompanionOf`, `strideByPosture`, `markReactionUsed`.

- [ ] **Step 1: Write the failing tests** (live-shaped lord, companion combatant and a token-only minion, a live foe hit, real damage rolls): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/defend-our-union.test.mjs tests/ally-reaction-grants.test.mjs tests/united-companions.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above; the pin generator and file; the partner pass call in `collectDefensiveReactionOptions` and the dispatch in `executeShieldBlock`'s kind switch.
- [ ] **Step 4: Run to verify pass:** the same files plus `grep -ln "collectDefensiveReactionOptions\|executeShieldBlock\|reaction-intercept" tests/*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and importers, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch AI lord with the feat and a paired companion: a scratch foe hits the companion, the lord Strides and Strikes and the damage is reduced.
- [ ] **Step 7: Commit** `git commit -m "feat(#4089): Defend Our Union"`.

## Gate

- Targeted tests, module-load and cycle tests, and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`. A worker starts only after #4015's code merges.

## Self-review

- Spec coverage: the pin; the partner pass; policy; reduction and spend; player note; minion companion via token; tests (Review Focus); Task 1's reads.
- Found beyond the spec: #4015's code is unmerged, so `blocked`; #4077's fix is already merged (the ticket itself is at `verification`), so the minion case is testable now; the reduction needs a place where the pending damage can be lowered, a Task 1 read.
- Left to the live read: the reduction hook and the Stride-then-Strike primitives' live shapes.
- Types: `hasDefendOurUnion`, `defendOurUnionOptions`, `executeDefendOurUnion`, `unionReduction`, `defendUnion` named the same in every task.
