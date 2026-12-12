# Pistol Twirl Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Gunslinger with Pistol Twirl, a wielded loaded one-handed ranged weapon and trained Deception can Feint an opponent within the weapon's first range increment, with the ranged-and-melee Off-Guard the feat gives.

**Architecture:** Three changes in order. (1) The Feint Off-Guard effect (`scripts/feint-off-guard-effect.mjs`, #1860) learns an opt-in `attacks: "any"` variant (melee and ranged attacks), with the ordinary Feint untouched. (2) The sequence `skillCheck` step may Feint at a range instead of melee reach when the step carries its own `rangeFeet`. (3) A reviewed `GUNSLINGER_FEATS` entry, its vocabulary candidates and its executor use both.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-pistol-twirl-design.md`

## Global Constraints

- The text (pf2e 8.7.2 `feats/class/gunslinger/level-2/pistol-twirl.json`): level 2, 1 action, trait `gunslinger`, prerequisite "trained in Deception", Requirements "You're wielding a loaded one-handed ranged weapon." Pins for `verifiedText`: "You Feint against an opponent within the required weapon's first range increment, rather than an opponent within melee reach.", "If you succeed, the foe is Off-Guard against your melee and ranged attacks, rather than only your melee attacks.", "On a critical failure, you're off-guard against the target's melee and ranged attacks, rather than only its melee attacks." (matched after `renderPlain` and the table's `normalize`).
- Outcomes are #1860's: critical success: Off-Guard against the Gunslinger's attacks until the end of its next turn; success: until its next attack or the end of the current turn; critical failure: the Gunslinger is Off-Guard against the target's attacks until the end of the Gunslinger's next turn. Pistol Twirl widens only which attacks count (melee or ranged instead of melee).
- A Feint is not an attack: no ammunition is spent, `attacks: 0`, no multiple attack penalty change.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- Left out, with owners: #2276 Paired Shots, #2277 Ostentatious Reload. "Refs #1877, stays open"; no closing keyword even negated.

## Review Focus

- The ordinary Feint, Scout's Charge, Twin Feint and Distracting Spellstrike keep their melee-only Off-Guard exactly as today (Task 1).
- A ranged attack against a target Off-Guard from a Pistol Twirl success gets the -2 circumstance AC penalty; a ranged attack against a target Off-Guard from an ordinary Feint does not (Task 1).
- Off-guard from a Pistol Twirl critical failure applies to the target's ranged attacks against the Gunslinger too (Task 1).
- Not offered: with an empty weapon, a two-handed weapon, a melee weapon, no wielded weapon, no trained Deception, a target beyond the first range increment or out of line of sight (Task 3).
- The Feint at range is refused from the ordinary Feint step: a normal Feint 10 ft away still fails "not within melee reach" (Task 2).
- A changed text disables the entry (Task 3).

## Planner findings

- **Today's Off-Guard predicate is melee-only by construction** (`feint-off-guard-effect.mjs`): the effect is a `FlatModifier` -2 circumstance on `ac`, predicated `["origin:signature:{item|origin.signature}", "item:melee"]`; `item:melee` is the roll option a melee weapon or NPC melee attack carries. Widening needs the matching ranged option. Task 1 opens with a gate that reads the pf2e 8.7.2 weapon roll options (`WeaponPF2e#getRollOptions` in `gh api repos/foundryvtt/pf2e/contents/src/module/item/weapon/document.ts`, read-only) and confirms `item:ranged` is emitted for a ranged weapon Strike; the widened predicate is `["origin:signature:{item|origin.signature}", { "or": ["item:melee", "item:ranged"] }]`. If the option does not exist, the entry stays off (the spec's owner-review point) and Task 1 records why.
- **The widening is a spec field, not a second effect.** `offGuardAgainst.<outcome>` gains an optional `attacks: "melee" | "any"` (default `"melee"`) and the success `until` gains `"nextAttackOrTurnEnd"` (the `nextMeleeOrTurnEnd` analogue; both give the effect `duration.value` 0). `buildFeintOffGuardEffect` picks the predicate and description from `attacks`; the effect's flags record `attacks`. `endFeintOffGuard` ends both success `until` values after the Strike that uses it. `checkOffGuardAgainst` in `scripts/feat-action-sequences.mjs:119` validates the two additions. Existing sequences do not name `attacks`, so they are unchanged byte for byte (a test pins that).
- **Where the next attack ends the success effect today.** `endFeintOffGuard` is called after the sequence `strike` step (`dungeon-combat.mjs:27835`) and after a Spellstrike Strike (`:28480`); an ordinary Strike made as a separate action later in the turn does not end it, so a success effect there lasts to the end of the turn (the success effect has `duration.value: 0`, expiry `turn-end`). That is #1860's accepted behaviour for melee and Pistol Twirl inherits it for ranged; the plan does not add a call to the general Strike executor (owner-review point 3).
- **The Feint step already has a range knob.** The sequence `skillCheck` step refuses a Feint beyond melee reach before it reads `step.rangeFeet` (`dungeon-combat.mjs:27787`). Task 2 skips that melee-reach test when the step carries `rangeFeet`, so a step with `rangeFeet` is the only way to Feint at range and every existing Feint step (none sets `rangeFeet`) keeps its refusal. The executor passes the step `{ ...PISTOL_TWIRL_STEP, rangeFeet: <first range increment> }`, with `PISTOL_TWIRL_STEP` the Scout's Charge Feint step minus `alternateSkill` (Deception only; the Stealth swap is Scout's Charge's own), exactly as `spellstrikeFeint` (`:28414`) builds its step.
- **Candidates follow Warning Shot.** The vocabulary branch for `warningShot` (`dungeon-combat.mjs:10878`) already enumerates `wieldedWeapons(actor)` x foes within a range with `ammoLoaded`, `maxRangeFeet` and `REACH_EPSILON`; Pistol Twirl uses `rangeIncrementFeet(weapon)` (first increment) and one hand (`handsOf(weapon) === 1`) instead, requires a ranged weapon (`rangeIncrementFeet` not null) and `ammoLoaded(weapon)`, and does not need a firearm group (the text says "ranged weapon"). Deception training is read from `actor.skills.deception.rank >= 1` (the feat's prerequisite and Feint's own).
- **Audit.** `tests/fixtures/magus-gunslinger-feat-audit.json` lists Pistol Twirl as `partial` ("requirement outside the closed set"); after this plan the generated report shows it modelled. The Gunslinger table's golden rows (`gunslingerAuditRows`) gain `pistol-twirl`. Paired Shots (#2276) and Ostentatious Reload (#2277) stay not offered with their reasons recorded in the audit report's annotation for those two slugs.

---

### Task 1: The widened Off-Guard effect

**Files:**
- Modify: `scripts/feint-off-guard-effect.mjs`, `scripts/feat-action-sequences.mjs` (`checkOffGuardAgainst` ~119)
- Test: `tests/feint-off-guard-effect.test.mjs`, the existing sequence-validator test (`grep -ln "offGuardAgainst" tests/`)

**Interfaces:**
- Produces: `FEINT_OFF_GUARD_ANY_PREDICATE = Object.freeze(["origin:signature:{item|origin.signature}", { or: ["item:melee", "item:ranged"] }])` exported next to `FEINT_OFF_GUARD_PREDICATE`; `offGuardAgainst.<outcome>` accepts `attacks: "melee" | "any"` and `until: "nextAttackOrTurnEnd"` (for `on: "target"` only); `buildFeintOffGuardEffect` uses the predicate and wording for `attacks`, with `duration.value` 0 for `nextMeleeOrTurnEnd` and `nextAttackOrTurnEnd`; `endFeintOffGuard(bearer, originActor)` removes effects whose `until` is either success value; the flag `attacks` on the effect.

- [ ] **Step 1 (gate): `item:ranged` exists.** Read `WeaponPF2e#getRollOptions` and `MeleePF2e#getRollOptions` in the pf2e source (read-only `gh api`) and the `or` predicate form in the pack effects (for example `effect-air-of-authority` or any rule with `{"or": [...]}`), and record the exact option string for a ranged weapon Strike in the test file's header comment as #1860's gate did for `item:melee`. If it is not emitted, stop: record on the ticket that Pistol Twirl stays off and why, and skip Tasks 2 and 3.
- [ ] **Step 2: Write the failing tests.** `buildFeintOffGuardEffect` with `attacks: "any"` gives the widened predicate, wording "melee and ranged attacks" and the flag; without `attacks` the output is deep-equal to today's (a golden of the current output). `until: "nextAttackOrTurnEnd"` gives `duration.value` 0, `criticalSuccess`/`criticalFailure` keep value 1. `endFeintOffGuard` removes a `nextAttackOrTurnEnd` effect of that origin and leaves another origin's and a `actorNextTurnEnd` effect. The sequence validator accepts the two new values and rejects `attacks: "ranged"`, `attacks` on a non-feint step, and `nextAttackOrTurnEnd` with `on: "actor"`.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/feint-off-guard-effect.test.mjs` plus the validator test FAIL.
- [ ] **Step 4: Implement** the constant, the field handling, the wording and the validator.
- [ ] **Step 5: Run to verify they pass, then the neighbours.** The same files plus `tests/scouts-charge-feint-text.test.mjs`, `tests/dungeon-combat-feat-twin-feint-execution.test.mjs` PASS (the ordinary Feint is unchanged).
- [ ] **Step 6: Commit** `feat(#1877): Feint Off-Guard against melee and ranged attacks, opt-in`.

---

### Task 2: A Feint at range

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`sequenceStepExecutors` `skillCheck` ~27784-27790)
- Test: `tests/dungeon-combat-feat-twin-feint-execution.test.mjs` (the existing harness that drives a Feint step) and the sequence executor test file (`grep -ln "sequenceStepExecutors" tests/`)

**Interfaces:**
- Consumes: Task 1's widened spec.
- Produces: in the `skillCheck` executor, `if (step.action === "feint" && step.rangeFeet === undefined && chebyshevSquares(...) > MELEE_REACH_SQUARES)` refuses; with `rangeFeet` the existing range test (`:27790`) is the only distance rule.

- [ ] **Step 1: Write the failing tests.** An ordinary Feint step against a target 10 ft away still returns `started: false` with "not within melee reach to Feint"; the same step with `rangeFeet: 30` against a target 10 ft away runs the check; against one 40 ft away returns "out of range"; with `offGuardAgainst` widened the success creates the effect with the widened predicate on the target.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run` those files FAIL.
- [ ] **Step 3: Implement** the one-condition change.
- [ ] **Step 4: Run to verify they pass.** PASS, with the Twin Feint, Scout's Charge and Distracting Spellstrike tests unchanged.
- [ ] **Step 5: Commit** `feat(#1877): a Feint step with its own range`.

---

### Task 3: The Pistol Twirl entry, candidates and executor; audit; version bump

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS`), `scripts/feat-action-overrides.mjs` (export `PISTOL_TWIRL_STEP`), `scripts/dungeon-combat.mjs` (`computeGunslingerVocabularyEntries` ~10800, `executeGunslingerFeat` ~28701), `tests/fixtures/gunslinger-firearm-slice.json` (the slice already holds `pistol-twirl` at :1027), the generated feat audit fixtures (`tests/fixtures/magus-gunslinger-feat-audit.json` and the Gunslinger golden), `module.json` (`version`, `download`)
- Test: `tests/gunslinger-feats.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`, `tests/feat-audit-report.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `GUNSLINGER_FEATS.get("pistol-twirl") = { kind: "pistolTwirl", verifiedText: [<the three pins>], reviewer: "#1877 planner, read against pf2e 8.7.2 pistol-twirl" }`; `PISTOL_TWIRL_STEP = { kind: "skillCheck", action: "feint", skill: "deception", against: "perceptionDC", offGuardAgainst: { criticalSuccess: { on: "target", until: "actorNextTurnEnd", attacks: "any" }, success: { on: "target", until: "nextAttackOrTurnEnd", attacks: "any" }, criticalFailure: { on: "actor", until: "actorNextTurnEnd", attacks: "any" } } }`; vocabulary entries `make("pistolTwirl", slug, weapon, null, o, "<feat name> (1 action): Feint <foe> from range with your <weapon> ...")`, one per (wielded loaded one-handed ranged weapon, foe within `rangeIncrementFeet(weapon)` with line of sight), only when Deception is trained; the executor `kind === "pistolTwirl"` re-checks the weapon (still wielded, loaded, one hand), the range and the line of sight, then runs `sequenceStepExecutors(combat, combatant, now.item, {}).skillCheck({ ...PISTOL_TWIRL_STEP, rangeFeet: increment }, { target })` and returns `{ performed: true, attacks: 0, results: [], text, tone }` (`performed: false` and nothing spent when any re-check fails).

- [ ] **Step 1: Write the failing tests.** `gunslinger-feats.test.mjs`: the entry exists and the pins match the real item text; a drifted text disables it (`findGunslingerFeat` null). Vocabulary: offered for a loaded one-handed pistol and a foe inside the first increment; not for an empty or two-handed weapon, a melee weapon, no wielded weapon, Deception untrained, a foe beyond the increment, a foe without line of sight; one candidate per foe, capped by `GUNSLINGER_VOCABULARY_CAP`. Execution: success makes the foe Off-Guard against melee and ranged (the effect's predicate is the widened one); a critical failure puts the effect on the Gunslinger with the target as origin; a critical success lasts to the end of the Gunslinger's next turn; no ammunition is spent; `attacks` is 0; re-check failures return `performed: false`; Reloading Strike, Running Reload, Phalanx Breaker and Warning Shot tests are unchanged.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs` FAIL.
- [ ] **Step 3: Implement** the table entry, `PISTOL_TWIRL_STEP`, the vocabulary branch and the executor branch.
- [ ] **Step 4: Run to verify they pass.** The same files PASS.
- [ ] **Step 5: Regenerate the audit fixtures.** Use the regeneration command named in the header of `tests/feat-audit-report.test.mjs` (and the Gunslinger golden's own, if separate); confirm the diff moves Pistol Twirl to modelled and touches no other row, and that Paired Shots and Ostentatious Reload remain not offered with #2276 and #2277 named in their annotations.
- [ ] **Step 6: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 7: Run the neighbours.** `npx vitest run tests/gunslinger-feats.test.mjs tests/gunslinger-feats-exec.test.mjs tests/feint-off-guard-effect.test.mjs tests/scouts-charge-feint-text.test.mjs tests/feat-audit-report.test.mjs tests/feat-population-audit.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 8: Commit** `feat(#1877): Pistol Twirl (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1877, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none (edits to existing files; `firearm-state.mjs` and `feat-action-overrides.mjs` gain no new import).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI gunslinger with a loaded pistol uses Pistol Twirl on a foe at range, the foe gets Off-Guard (-2 AC) against its next shot, and the following ranged Strike lands against the lowered AC.
- **Owner review points:** (1) Pistol Twirl stays off if `item:ranged` is not a roll option in 8.7.2 (Task 1, Step 1); (2) the success effect lasts to the end of the turn unless a sequence or Spellstrike Strike consumes it, the same as #1860's melee Feint; (3) the ordinary Strike executor is not changed to consume it; (4) a non-firearm one-handed ranged weapon (a crossbow or bow) counts, as the text says "ranged weapon", but a thrown weapon reads as unloaded and is not offered.
