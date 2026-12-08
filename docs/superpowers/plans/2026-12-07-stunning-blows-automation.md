# Stunning Blows Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a Monk's Flurry of Blows (#1718) whose Strikes dealt damage to the one targeted creature, and when the Monk has Stunning Blows with its toggle on (always on for an AI Monk), roll the target's Fortitude save against the Monk's class DC with the incapacitation trait and apply Stunned 1 (failure) or Stunned 3 (critical failure), once per Flurry, with one chat line.

**Architecture:** New `scripts/stunning-blows.mjs`: pure helpers (feat/toggle gating, "dealt damage", degree to condition, class DC) plus one orchestrator `resolveStunningBlows(deps)` that uses `rollSaveWithReactions` and `applyConditionWithReactions` from `scripts/dungeon-combat.mjs`. Called from `onFlurryCard` in `scripts/flurry-of-blows.mjs` after `postDamage`, and from `executeTwoUnarmedStrikes` in `scripts/dungeon-combat.mjs` after the combined damage is applied.

**Tech Stack:** Foundry v14 / pf2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-stunning-blows-automation-design.md`

## Global Constraints

- #1718's Flurry code must be on `origin/main` (`scripts/flurry-of-blows.mjs`, `executeTwoUnarmedStrikes`); it is.
- Gate: the actor has the Stunning Blows feat (slug `stunning-blows`; builder confirms the slug in the pf2e pack) AND its toggle is on (player: the feat's own roll option `stunning-blows`, domain `damage`, read via `actor.rollOptions` or the feat's rule-option state as the builder verifies in pf2e 8.7.2; AI Monk, i.e. an `agentControlled` combatant: treated as on). Toggle off or no feat: nothing changes and no save is rolled.
- Fires only when both of Flurry's Strikes targeted the same creature (always true today; do not fire for any future split-target Flurry), at most once per Flurry, after the combined damage has landed.
- "Dealt damage": at least one Strike hit AND the damage actually applied to the target after resistances/immunities was greater than 0 (compare the target's HP before and after the combined damage, including temp HP; a fully resisted or absorbed hit does not count). The builder chooses how to obtain the applied amount; document it in a comment.
- Save: target's Fortitude vs the Monk's class DC (highest class DC: reuse or export `classDcOf` from `scripts/feat-action-sequences.mjs`; do not duplicate it), through `rollSaveWithReactions(combat, monk, target, "fortitude", dc, { traits: ["incapacitation"] })` (use whichever option key that function reads for traits). The builder verifies in a live world or the pf2e source how 8.7.2 applies the incapacitation level comparison (target higher level/rank improves its save by one degree) and records it in a comment; if the trait on the roll options is not enough, apply the degree shift in `degreeToStunned` and test it.
- Result: critical success / success: unaffected; failure: Stunned 1; critical failure: Stunned 3, applied through `applyConditionWithReactions(combat, target, { slug: "stunned", value }, { source: monk })` so immunities and reactions apply. A target gone or defeated after damage skips the save.
- Report: one chat line (`PF2EDC.Dungeon.Combat.StunningBlows.*`) with the save result, the DC and the outcome; the player path whispers/posts as Flurry's own messages do, the AI path adds it to the Flurry result text.
- No step throws into the Flurry flow: a failure logs once with the `pf2e-dungeon-crawl | #1751:` prefix and the Flurry still resolves.
- Out of scope: Triangle Shot (#1754, blocked on this), Stunning Finisher, other stun feats, two-target Flurry (#1720), any new toggle UI or per-Flurry prompt.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: new `scripts/stunning-blows.mjs` imported by `flurry-of-blows.mjs` (and `dungeon-combat.mjs` if it imports it directly; check for an import cycle, since `stunning-blows.mjs` imports `dungeon-combat.mjs`; if a cycle forms, pass the two functions in as injected deps from the callers); Task 2 runs `update-architecture-docs` and refreshes `docs/architecture.md`. Deployment impact: none (nothing under `tools/agent-service/`).
- A live check applies: after merge the worker moves #1751 to `verification` (remove `in progress`/`claimed`, keep open, merge with explicit `--subject/--body` and only "Refs #1751"), asking the owner to confirm: a Monk with the toggle on stuns an ogre on a failed save; toggle off does nothing; a higher-level or incapacitation-immune target behaves per the rule.

## Review Focus

- A Flurry where one hit is fully resisted (applied damage 0) and the other misses rolls no save (Task 1 test).
- Toggle off, or no feat, rolls no save (Task 1 test).
- A critical failure gives Stunned 3 and a failure Stunned 1, never both, and only once per Flurry (Task 1/2 tests).
- The target defeated by the Flurry skips the save (Task 2 test).
- A thrown save or condition error is logged once and does not break Flurry (Task 2 test).
- An incapacitation save against a higher-level target shifts one degree (Task 1 test of the degree helper, or the builder-verified system behavior).

---

### Task 1: Pure logic and orchestrator

**Files:**
- Create: `scripts/stunning-blows.mjs`, `tests/stunning-blows.test.mjs`

**Interfaces:**
- Produces: `STUNNING_BLOWS_SLUG = "stunning-blows"`; `stunningBlowsActive(actor, { agentControlled }): boolean`; `dealtDamage({ outcomes, appliedDamage }): boolean` (some outcome is a hit and `appliedDamage > 0`); `degreeToStunned(outcome): number` (0 for success/critical success, 1 failure, 3 critical failure); `resolveStunningBlows({ combat, monk, target, outcomes, appliedDamage, deps }): Promise<{ fired: boolean, outcome?: string, stunned?: number, dc?: number, text?: string }>` where `deps = { rollSave, applyCondition, classDc, notify, log }` (defaults bound to the real functions by a `defaultStunningDeps()`).

- [ ] **Step 1: Write failing tests** per the Review Focus with injected deps: gating (toggle on/off, no feat, AI always on), `dealtDamage` cases, `degreeToStunned` for all four degrees, the orchestrator not calling `rollSave` when gated or damage 0 or target defeated, calling it once with `dc` from `classDc` and the incapacitation trait, applying the right condition value, returning the report text, and swallowing/logging a throwing dep.
- [ ] **Step 2: Run** `npx vitest run tests/stunning-blows.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the exports in `scripts/stunning-blows.mjs`; export `classDcOf` from `feat-action-sequences.mjs` if it is not already exported.
- [ ] **Step 4: Run** `npx vitest run tests/stunning-blows.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts tests && git commit -m "#1751: Stunning Blows logic"`

### Task 2: Wire into player and AI Flurry, lang, docs

**Files:**
- Modify: `scripts/flurry-of-blows.mjs` (`onFlurryCard`: after `postDamage`), `scripts/dungeon-combat.mjs` (`executeTwoUnarmedStrikes`: after the combined damage and defeat check), `lang/en.json` (`PF2EDC.Dungeon.Combat.StunningBlows.*`), `docs/architecture.md` (via `update-architecture-docs`), `module.json`, `tests/flurry-of-blows.test.mjs`, `tests/dungeon-combat-targeted-feat-execution.test.mjs` (or the file that already covers `executeTwoUnarmedStrikes`)

**Interfaces:** Consumes Task 1's `resolveStunningBlows`, `stunningBlowsActive`. Needs the applied damage from the combined roll (`appliedDamage`) as in Global Constraints.

- [ ] **Step 1: Write failing tests**: player Flurry with the toggle on, one hit that deals damage: the save is rolled once and Stunned applied on a failure; both Strikes miss: no save; one hit resisted to 0: no save; toggle off: no save; AI Flurry for a Monk with the feat: save rolled; the Flurry's own existing assertions still pass; a throwing `resolveStunningBlows` does not break the Flurry result.
- [ ] **Step 2: Run** `npx vitest run tests/flurry-of-blows.test.mjs tests/dungeon-combat-targeted-feat-execution.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the two call sites and strings, each call wrapped so nothing throws into Flurry.
- [ ] **Step 4: Run** `npx vitest run` — Expected: PASS (full suite).
- [ ] **Step 5: Run the `update-architecture-docs` skill**, bump `module.json` (patch) after re-reading `origin/main`'s, then commit `git add -A scripts tests lang docs module.json && git commit -m "#1751: Stunning Blows after Flurry"`

### Planner decisions (spec was silent)

- The orchestrator takes its collaborators as injected deps (defaults bound to the real functions) to avoid an import cycle with `dungeon-combat.mjs` and to keep it testable.
- Applied damage is measured as HP-plus-temp-HP before versus after the combined damage lands, not read from the roll, because resistances are applied inside the apply path.
- Incapacitation: pass the trait to the save first; add an explicit one-degree shift only if the builder's verification shows pf2e 8.7.2 does not apply it for module-made rolls.
