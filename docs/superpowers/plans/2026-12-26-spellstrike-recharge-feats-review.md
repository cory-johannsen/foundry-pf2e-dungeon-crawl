# Spellstrike-Recharge Feats Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model four of the five Magus Spellstrike-recharge feats (Running Recharge, Recharging Flurry, Spell Crash, Unsheathing the Sword-Light) as new `MAGUS_FEATS` kinds, and record Whirlpool's Pull as never offered with a reason in the review fixture.

**Architecture:** Four new rows in `MAGUS_FEATS` (`scripts/spellstrike.mjs:383`, each `kind`, pinned `verifiedText`, `reviewer`). Following the Meteoric Spellstrike precedent (`scripts/meteoric-spellstrike.mjs`, #2225: the feat-particular logic in a leaf, the combat functions it needs handed in by the caller because the leaf must not import the combat modules), the four executors live in a new leaf `scripts/spellstrike-recharge-feats.mjs`. The core dispatch is the existing Magus feat branch in `dungeon-combat.mjs` (~15084-15090, where `rapidRecharge` is handled through `findMagusFeat(item)?.kind` and `recordSpellstrikeCharge(combat, combatant.id, true)`): one dispatch line per kind. The candidate builder (`combat-leaves-4.mjs`) gains the four kinds.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-spellstrike-recharge-feats-review-design.md` (Refs #3165, #3148, #2240, #1389).

**Depends on:** nothing unmerged. Shares `tests/fixtures/magus-gunslinger-review.json` and `tests/magus-gunslinger-review.test.mjs` with #3163 and #3164 (both planned): rebase after whichever merges first.

## Global Constraints

- **The five feats:** Recharging Flurry, Spell Crash, Unsheathing the Sword-Light, Running Recharge, Whirlpool's Pull. Texts are read from pf2e 8.7.2; the implementer copies each `verifiedText` from the pack, never retypes from this plan.
- **Modelled (4), new kinds:** `runningRecharge` (1 action: recharge Spellstrike through `recordSpellstrikeCharge(combat, id, true)` plus the existing stride executor capped at half Speed; offered only when the Stride is possible; the Step option is skipped); `rechargingFlurry` (2 actions, wielding two melee weapons in different hands: one Strike with each through the existing Strike executor, main hand then off hand, MAP increasing after each as normal, then recharge whether or not they hit; both at the same target); `spellCrash` (2 actions, requires a charged Spellstrike and a prepared spell slot: expend a prepared spell through the module's existing Spellstrike slot spend, including Double Spellstrike's shared pool; 20-foot emanation, 30-foot cone or 60-foot line through the area builders; each creature 1d10 force per spell rank, basic Reflex against the spell DC; a weapon with the shove trait pushes a failure 10 feet through `pushTokenAway` (SQUARES: 2); a weapon with the trip trait knocks a failure prone through the condition path; Spellstrike is no longer charged via `recordSpellstrikeCharge(..., false)`; damage type: the spell's first damage type unless the existing Spellstrike damage-type choice picks another); `swordLight` (2 actions, requires a charged Spellstrike and a one-handed sword-group weapon: a melee Spellstrike through the existing path with a spell that is not a cantrip or focus spell, then every creature in a 10-foot emanation of the target, excluding the caster and the target, takes damage equal to double the spell's rank, of the Strike's damage type, cold iron and silver, no save).
- **Requirements re-read at execution:** each executor re-reads the feat's requirements (charged Spellstrike, slot, weapons) and returns `performed: false` spending nothing when one fails.
- **Specifier's readings (flagged for the owner in the PR body):** Running Recharge strides only; Recharging Flurry aims both Strikes at one target and does not model the different-target MAP benefit (never worse than RAW); Spell Crash's damage type and slot as above.
- **Recorded never offered (1):** Whirlpool's Pull (needs an unattended improvised-weapon object within 15 feet; no loose-object model).
- **Area support:** if Task 1 finds the area builders do not support the 60-foot line, Spell Crash models the emanation and cone only and the fixture says so.
- `dungeon-combat.mjs` gets only one dispatch line per kind and the injected-core object (#2388); the source-pin tests that read it run after any edit. Agents never bump `module.json`. Deployment impact: world reload (module code and data).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| weapon traits | `item.system.traits.value`: Array of slugs (`shove`, `trip`) | live query by the ops-verifier (Task 1) |
| Spellstrike charge | the combat-flag record read by `isSpellstrikeCharged(combat, combatantId)` | agent-feature-state.mjs:208 |
| prepared slot | the spellcasting entry's slot state read by the module's Spellstrike slot logic | Task 1 |
| Strike | an element of `actor.system.actions` (`type: "strike"`, `.item`) | meteoric-spellstrike.mjs header |
| review fixture | `{ source, entries: [{ slug, name, outcome, route, shape, reason }] }` | magus-gunslinger-review.json |

## Review Focus

- Each modelled feat is refused without its requirements and spends nothing (uncharged, no slot, one weapon for Flurry, non-sword for Sword-Light).
- Running Recharge strides at most half Speed; Recharging Flurry recharges even when both Strikes miss.
- Spell Crash: 1d10 per rank by basic Reflex, push 2 squares only with shove, prone only with trip, the slot is spent and Spellstrike uncharged.
- Sword-Light excludes caster and target from the emanation and doubles the rank; a cantrip or focus spell is not used.
- All five entries carry an outcome and a reason; each modelled entry names its kind; Whirlpool's Pull is never offered.

## File Structure

- Create `scripts/spellstrike-recharge-feats.mjs`, `tests/spellstrike-recharge-feats.test.mjs`.
- Modify `scripts/spellstrike.mjs` (four rows), `scripts/combat-leaves-4.mjs` (candidate branches), `scripts/dungeon-combat.mjs` (injected core and dispatch lines), `tests/fixtures/magus-gunslinger-review.json`, `tests/magus-gunslinger-review.test.mjs`, `tests/magus-feats-exec.test.mjs`, `docs/architecture.md` / `GROUPS` if imports change.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Re-read the five texts in pf2e 8.7.2 and write each fixture `reason`; read the Magus feat dispatch (`dungeon-combat.mjs` ~14850-15100) and `executeSpellstrike`, the Spellstrike slot spend and damage-type choice (`spellstrike.mjs`, Arcane Cascade record), and the stride executor's half-Speed option; confirm the area builders support a 60-foot line and an emanation centred on the actor (else the emanation-and-cone fallback above); with the ops-verifier (read-only) confirm the `shove` and `trip` traits are readable in `system.traits.value` of a live weapon.

### Task 2: The four kinds

**Files:** Create and modify the files above.

**Interfaces:**
- Produces: kinds `runningRecharge`, `rechargingFlurry`, `spellCrash`, `swordLight`; `executeSpellstrikeRechargeFeat(combat, combatant, candidate, core): Promise<result>` in `scripts/spellstrike-recharge-feats.mjs`.

- [ ] **Step 1: Write the failing tests** (a live Magus actor with a charged and an uncharged Spellstrike, a prepared slot, a real one-handed sword and a shove-trait weapon, through the real Magus feat executor): each modelled feat refused without its requirements, spending nothing; Running Recharge recharges and strides at most half Speed; Recharging Flurry strikes with each weapon then recharges when both miss; Spell Crash deals 1d10 per rank by basic Reflex, pushes with a shove weapon, knocks prone with a trip weapon, spends the slot and uncharges; Sword-Light excludes caster and target and doubles the rank; the fixture test: five entries each with an outcome and a reason, four modelled name a kind in `MAGUS_FEATS`, Whirlpool's Pull absent from it.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spellstrike-recharge-feats.test.mjs tests/magus-feats-exec.test.mjs tests/magus-gunslinger-review.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the four rows (pinned text copied from the pack), the leaf (imports no combat core, #2388), the candidate branches, the injected core and dispatch lines, and the fixture entries.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/magus-analysis-exec.test.mjs`, the Spellstrike tests (`ls tests | grep -i spellstrike`), the source-pin tests that read `dungeon-combat.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf and imports, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Magus with a charged Spellstrike, a prepared slot and a shove weapon uses Spell Crash on adjacent scratch creatures: damage by rank, a failure pushed 10 feet, slot spent, Spellstrike uncharged; Running Recharge recharges and strides.
- [ ] **Step 7: Commit** `git commit -m "feat(#3165): model four Spellstrike-recharge feats, record one as not offered"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: four kinds with requirement re-reads (Task 2); Whirlpool's Pull recorded (fixture, Task 1 reason); the four flagged readings (PR body); the area-support check and fallback (Task 1); the review record and ratchet (Task 2).
- Found beyond the spec: the Magus feat dispatch and executors are in frozen `dungeon-combat.mjs` (the `rapidRecharge` branch ~15084); the Meteoric Spellstrike leaf is the precedent, with the combat functions injected by the caller; Spell Crash's 10-foot push is 2 squares for `pushTokenAway`.
- Left to code reads at implementation: Task 1's dispatch, slot and area-builder answers.
- Types: `executeSpellstrikeRechargeFeat` and the four kind names are the same in every task.
