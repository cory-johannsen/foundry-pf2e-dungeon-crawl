# Guardian Area Effects: The Remaining Paths Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Area effects reach a bonded, hidden guardian on the remaining paths: `foeAreaDamage` and ally-buff areas include it through `withBondedGuardians`; a player-placed MeasuredTemplate whispers the GM once; the trap scans and `eruptionPush` get the missing tests (the push stays host-only).

**Architecture:** Each "include" is a one-line call to the existing `withBondedGuardians(targets, combat, opts)` (`guardian-defenses.mjs:351`) at the function that builds the target set. The template case is a new `onTemplateCreated` in `guardian-defenses.mjs`, registered in `registerGuardianDefenseHooks` next to the `createRegion` hook, with the same 10-second whisper dedupe (`WHISPER_DEDUPE_MS`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-guardian-area-effects-remaining-design.md` (Refs #2857, #2360, #2011).

**Depends on:** nothing unmerged (#2360 is on `main`).

## Global Constraints

- **Rules text (Chakanaj, Bond with Host; Tattoo and Thorn Guardian "ward"):** "Area effects apply to both the chakanaj and the host, as normal for an area of effect." The guardian "occupies the same space as its host and moves with its host".
- **Decision per item (owner approved 2026-12-26):** trap scans (`trap-combat.mjs` `resolveAreaTargets`, areaMove, entanglingRune, solidifyMist): keep, add tests only. `eruptionPush` (Overflowing Tide): keep skipping the push (a forced move moves the host and the guardian travels with it), test it; any non-move part (save, damage) goes through `withBondedGuardians`. `foeAreaDamage` (Manipulate Flames): include; the existing persistent-fire filter judges the guardian like any foe. Ally-buff areas (`allyEffectArea`, hear-command): include on the resolved target set. Placed MeasuredTemplates: one GM whisper.
- **Found in the code:** `fireAreaCandidate` (`combat-leaves-4.mjs:2841`) builds `foes` from `detectableOpponents(combat, combatant)` filtered by range and persistent type (`foesInFireRange`): the guardian must be added BEFORE the `foesInFireRange` filter so its own persistent fire decides, i.e. `foes: withBondedGuardians(detectableOpponents(combat, combatant), combat)`. The `eruptionPush` candidate's `targets` (`combat-leaves-4.mjs` ~2915) is the line to inspect: today it is `detectableOpponents(...)` only; the damage/save part takes the guardian, the push list must not (Task 1 decides how the descriptor splits them; the push applier `applyNpcEruptionPush`, `dungeon-combat.mjs:13103`, receives the same targets, so it must drop guardians from the push step by their bond, never rely on position).
- **Placed template:** `createMeasuredTemplate` hook; the whisper reuses the Region note's gating (active GM client, creator is a non-GM) and `WHISPER_DEDUPE_MS` dedupe; text names the host and the guardian. No guardian: no whisper.
- **Left out:** other forced-movement abilities (same push rule, no change). `dungeon-combat.mjs` gets no new code; if an include falls inside it, only a one-line call (#2388). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| combatant set | an Array of combatants (`detectableOpponents`) | combat-leaves-4.mjs:2902 |
| bonded guardian | actor flag `bond`, `guardiansBondedTo(hostToken)`; the token is hidden | guardian-defenses.mjs:351, bond.mjs |
| template | `MeasuredTemplateDocument` (`x`, `y`, `distance`, `t`, `parent` = scene) created by a user id | Task 1 (read the `createMeasuredTemplate` payload) |

## Review Focus

- A guardian with no persistent fire is NOT a `foeAreaDamage` target; one that has it is not missed.
- A push moves the host only; the guardian's token follows; the save/damage part of the same descriptor still includes the guardian.
- An ally-buff area lands on both host and guardian; a hear-command still applies the existing filters to the guardian.
- A placed template whispers once within 10 seconds; with no bonded guardian nothing changes anywhere.

## File Structure

- Modify `scripts/combat-leaves-4.mjs` (`fireAreaCandidate`, the `eruptionPush` candidate), `scripts/combat-leaves-3.mjs` (the ally-buff and hear-command target builders ~1177-1310), `scripts/guardian-defenses.mjs` (`onTemplateCreated`, hook registration, header comment), `docs/architecture.md` if imports change; tests `tests/guardian-defenses-area.test.mjs`, `tests/guardian-defenses-spell-area.test.mjs`, `tests/guardian-defenses-whisper-burst.test.mjs`, new `tests/guardian-defenses-remaining-areas.test.mjs`.

---

### Task 1: Three reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read the `eruptionPush` descriptor and applier (`readEruption`, `applyNpcEruptionPush`) for any non-move part and say how the push list is separated from the damage list; locate the exact `foeAreaDamage` target builder (`fireAreaCandidate`, the damage applier `dungeon-combat.mjs:8501`) and the `allyEffectArea` / hear-command builders (`resolveAllyBuffTargets`, `combat-leaves-3.mjs:1177`, `1284`; `dungeon-combat.mjs:5469`) and name the one expression where each target set is final; confirm the `createMeasuredTemplate` hook arguments (`(document, options, userId)`) and that `document.parent` is the scene.

### Task 2: The includes and the template whisper

**Files:** Modify the files above; Test the guardian tests above.

**Interfaces:**
- Consumes: `withBondedGuardians(targets, combat, { asEntry })` (`guardian-defenses.mjs:351`).
- Produces: `onTemplateCreated(template, _options, userId, deps?): Promise<void>` exported from `guardian-defenses.mjs`.

- [ ] **Step 1: Write the failing tests** (an unlinked host with a bonded, hidden guardian, live-shaped): the trap scans (`resolveAreaTargets`, areaMove, entanglingRune, solidifyMist) include the guardian with the host (these pass today: they pin it); `eruptionPush` pushes the host only and the save/damage part includes the guardian; `foeAreaDamage` includes the guardian only when it is taking persistent fire; an ally area buff lands on both; a hear-command applies its filters to the guardian; a placed template over the host whispers the GM once within 10 seconds (a second within 10 s does not; a GM-placed one does not); with no bonded guardian none of these change.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/guardian-defenses-remaining-areas.test.mjs tests/guardian-defenses*.test.mjs` Expected: the new include and template cases FAIL; the trap-scan pin cases pass.
- [ ] **Step 3: Implement** the includes (one `withBondedGuardians` call each, at the expressions Task 1 names; the push list unchanged), `onTemplateCreated` (the Region note's gating and dedupe, text through the existing `esc`) and its registration in `registerGuardianDefenseHooks` (already inside `safeRegister` from `module.mjs`; no new top-level hook), and update the header comment to say the remaining paths.
- [ ] **Step 4: Run to verify pass:** the same files plus the tests of the touched leaves (`grep -ln "combat-leaves-3\|combat-leaves-4" tests/*.test.mjs | head`), the source-pin tests that read `dungeon-combat.mjs` if it is touched, `tests/combat-module-cycles.test.mjs`, the module-load test and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` only if imports change (the #2360 paragraph names the new paths); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch host bonded to a scratch guardian: a placed measured template over the host whispers once; a scratch ravener's Manipulate Flames with the guardian on fire includes it; a scratch ally-area buff lands on both.
- [ ] **Step 7: Commit** `git commit -m "fix(#2857): area effects reach the bonded guardian on the remaining paths"`.

## Gate

- Targeted tests, the cycle check, the module-load test and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR if imports change.
- Live check (Step 6); the ticket goes to `verification`. The push decision (a reading of "moves with its host") is flagged for the owner in the PR body.

## Self-review

- Spec coverage: trap-scan tests, `eruptionPush` keep-and-test, `foeAreaDamage`, ally-buff areas, template whisper (Task 2); Task 1's three reads; the six spec tests (Task 2).
- Found beyond the spec: `foeAreaDamage` must add the guardian before the persistent-type filter (otherwise a guardian on fire is missed); the push applier shares the targets list with the damage part, so it must drop guardians from the push step explicitly.
- Left to code reads at implementation: Task 1's builder expressions and hook arguments.
- Types: `withBondedGuardians`, `onTemplateCreated`, `WHISPER_DEDUPE_MS` are named the same in every task.
