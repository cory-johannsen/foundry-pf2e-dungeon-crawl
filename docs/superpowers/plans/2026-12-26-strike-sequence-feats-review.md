# Strike-Sequence Feats Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model five Magus and Gunslinger Strike-sequence feats (Triggerbrand Salvo, Stab and Blast, Break Them Down, Two-Weapon Fusillade, Finish the Job) through new optional `strike`-step fields, and record the other eight of the 13 `strike-sequence` feats as never offered, each with a reason, in the review fixture.

**Architecture:** `scripts/feat-action-sequences.mjs` (#1118) gains five optional `strike` step fields (`hand`, `onlyIfPreviousHit`, `attackBonus`, `mapDeferred`, `mapFromLast`), validated at load and summarised in the vocabulary text; the runner honours them. Five override rows are added to `FEAT_ACTION_OVERRIDES` (`scripts/feat-action-overrides.mjs:134`). The real strike executor is bound in `dungeon-combat.mjs` (~14536, `strike: async (step, { target, state }) => ...`), which is frozen (#2388): the new field handling goes in a new leaf `scripts/sequence-strike-fields.mjs` and the core gets a one-line call at that executor.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-strike-sequence-feats-review-design.md` (Refs #3163, #3148, #2240, #1118).

**Depends on:** nothing unmerged (#3148's review record has landed).

## Global Constraints

- **The 13 feats** (`tests/fixtures/magus-gunslinger-review.json`, `entries[]` with `slug`, `outcome`, `route`, `shape`, `reason`): Bullet Split, Rebounding Assault, Drifter's Juke, Two-Weapon Fusillade, Finish the Job, Stab and Blast, Triggerbrand Salvo, Triggerbrand Blitz, Break Them Down, Wind Them Up, Touch and Go, Dance of Thunder, Drifter's Wake. Texts are read from pf2e 8.7.2 (feats pack for eight; `actions/class/gunslinger` for Finish the Job, Break Them Down, Wind Them Up, Touch and Go, Drifter's Wake); the implementer re-reads each text, never retypes from this plan.
- **Modelled (5):** Triggerbrand Salvo: melee `strike`, then ranged `strike` with `onlyIfPreviousHit`, `attackBonus: 2` (circumstance), `mapDeferred`. Stab and Blast: the same two steps, weapon requirement widened to a firearm with a bayonet or reinforced stock, a fire lance or a combination weapon. Break Them Down (2 actions): two strikes, `attackBonus: 1` on the second if the first hit, `mapDeferred`, and a both-hit rider (additional 2d6 persistent bleed and Dazzled while it lasts). Two-Weapon Fusillade: `hand: "main"` then `"off"`, normal MAP. Finish the Job: requirement predicate `lastStrikeFailed` (a failed, not critically failed, Strike with a one-handed firearm or crossbow) plus one melee strike with `mapFromLast: true`.
- **New step fields:** `hand` ("main" | "off"), `onlyIfPreviousHit` (boolean), `attackBonus` (positive integer, circumstance), `mapDeferred` (group flag: the runner holds MAP at its starting value until the group ends; the group ends after the last step carrying it), `mapFromLast` (boolean). Each validated at load (an invalid row is rejected and never offered), summarised in `summarizeSequence`, and pinned by `feat-action-sequences` tests. `allowedKeys` at `feat-action-sequences.mjs:171` is the closed set to extend.
- **Loaded firearm:** use `firearmFacts(actor)` and `loadedRounds(weapon)` of `scripts/firearm-state.mjs`; a ranged step with no loaded round aborts the sequence as any aborting step does (`started: false`).
- **Specifier's readings (flagged for the owner in the PR body):** Break Them Down's bleed is 2d6 persistent bleed with Dazzled as long as it lasts; Two-Weapon Fusillade's second Strike takes the normal MAP increase; no Step is modelled.
- **Recorded never offered (8), with reasons:** Bullet Split (no pair-target selection), Rebounding Assault (weapon state not tracked), Drifter's Juke (no Step kind), Triggerbrand Blitz and Drifter's Wake (Strikes interleaved with a Stride), Dance of Thunder (a branching loop), Wind Them Up (Steal at -5 and conditional state), Touch and Go (a reload composition, #3164). The reason text goes in the fixture's `reason`.
- **Never throws; the runner's abort rules are unchanged.** `dungeon-combat.mjs` gets only a one-line call (#2388); the source-pin tests that read it run after any edit. Agents never bump `module.json`. Deployment impact: world reload (module code and data).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| actor traits | `actor.system.traits.value`: Array of slugs | live query by the ops-verifier (Task 1) |
| firearm | a weapon item; `system.ammo`/capacity per `firearm-state.mjs` (`loadedRounds`, `isLoadable`) | firearm-state.mjs:56-70 |
| combination weapon | a weapon item with the `combination` trait and melee and ranged modes | Task 1 read of the pf2e item |
| last action record | `lastAction` (#978) read through `lastActionSatisfies` (`npc-strike-shapes.mjs`) | feat-action-sequences.mjs:373 |
| review fixture | `{ source, entries: [{ slug, name, outcome, route, shape, reason }] }` | magus-gunslinger-review.json |

## Review Focus

- The second Strike is skipped (not an abort of an already-resolved first) when the first misses (Salvo, Stab and Blast); an unloaded firearm aborts.
- The +2 and +1 bonuses apply only to the right roll; MAP holds while the group is open and increases afterwards.
- Finish the Job is offered only after a failed Strike with a firearm; a critical failure and a successful Strike do not satisfy it.
- Every one of the 13 feats has an outcome and a reason in the fixture; the eight never-offered feats are never offered.
- An invalid new field (wrong type, unknown hand) rejects the override row at load.

## File Structure

- Create `scripts/sequence-strike-fields.mjs` (the field semantics the executor applies), `tests/feat-strike-sequence-feats.test.mjs`.
- Modify `scripts/feat-action-sequences.mjs` (validation, summary, runner MAP-group and previous-hit state, the `lastStrikeFailed` predicate), `scripts/feat-action-overrides.mjs` (five rows), `scripts/dungeon-combat.mjs` (one line at the strike executor), `tests/fixtures/magus-gunslinger-review.json` and `tests/magus-gunslinger-review.test.mjs` (outcome and reason per entry), `tests/feat-action-sequences.test.mjs`, `tests/feat-action-overrides.test.mjs`.

---

### Task 1: Read the texts and the executor

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Re-read the five modelled and eight recorded feats' texts in pf2e 8.7.2 and write each entry's `reason` from the text; read `sequenceStrikeDescriptor`, `executeTargetedStrikeFeat` and its `mapExtra` / `extraDice` options (`dungeon-combat.mjs` ~14536 and the function it calls) to decide where each new field attaches (a weapon pick by `hand`; `attackBonus` as a circumstance modifier on that one roll; `mapExtra` for `mapDeferred`/`mapFromLast`); with the ops-verifier (read-only) confirm a live combination weapon exposes melee and ranged strikes and how `hand` maps to the equipped items.

### Task 2: The vocabulary, the runner and the rows

**Files:** Modify and create the files above.

**Interfaces:**
- Produces: strike step fields `hand`, `onlyIfPreviousHit`, `attackBonus`, `mapDeferred`, `mapFromLast`; requirement predicate `{ type: "lastStrikeFailed", weapon: "firearm" }`; `applyStrikeFields(step, ctx): { weaponPick, attackBonus, mapExtra, skip }` in `scripts/sequence-strike-fields.mjs`.

- [ ] **Step 1: Write the failing tests** (a live-shaped actor, a real loaded and an unloaded firearm item, a combination weapon and an off-hand melee weapon, through the real `runSequence`): each modelled feat resolves its steps in order against a target; the second Strike is skipped when the first misses; the +2 and +1 apply only to the second roll; MAP holds while the group is open and increases after; an unloaded firearm aborts; Finish the Job offered only after a failed (not critically failed) firearm Strike; Break Them Down's rider applies only when both hit; the validator rejects bad `hand`, non-integer `attackBonus`, non-boolean flags; `summarizeSequence` mentions the new behaviour; the fixture test: all 13 entries carry an outcome (`modelled` or `not offered`) and a non-empty reason, and the eight never-offered slugs are absent from `FEAT_ACTION_OVERRIDES`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/feat-strike-sequence-feats.test.mjs tests/feat-action-sequences.test.mjs tests/feat-action-overrides.test.mjs tests/magus-gunslinger-review.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validation and summary, the runner's previous-hit and MAP-group state, the predicate in `sequenceRequirementsHold`, the leaf, the five rows (texts read from the pack, the `descriptionHash`-style pins the neighbouring rows use computed by a throwaway script, never typed) and the one-line call at the core's strike executor; update the fixture entries.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/feat-action-sequence-run.test.mjs`, `tests/feat-action-sequence-approximate.test.mjs`, `tests/feat-action-sequences-dc.test.mjs`, the source-pin tests that read `dungeon-combat.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch gunslinger with a loaded combination weapon uses Triggerbrand Salvo on a scratch target: a melee Strike then, on a hit, a ranged Strike at +2 and one MAP increase; an unloaded weapon aborts with a GM note.
- [ ] **Step 6: Commit** `git commit -m "feat(#3163): model five Strike-sequence feats, record eight as not offered"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: new leaf `sequence-strike-fields.mjs` imported by `feat-action-sequences.mjs` or the core: run `update-architecture-docs` if imports change.
- Live check (Step 5); the ticket goes to `verification`.

## Self-review

- Spec coverage: five modelled feats and five new fields (Task 2); validation, summary and tests (Task 2); eight recorded with reasons (Task 2 fixture, Task 1 texts); the three flagged readings (PR body); the review record and its ratchet (Task 2).
- Found beyond the spec: the real Strike executor is bound inside frozen `dungeon-combat.mjs` (~14536), so the field semantics live in a new leaf with a one-line call there; overrides are the JS `FEAT_ACTION_OVERRIDES` Map, not a data file.
- Left to code reads at implementation: Task 1's executor attachment points and live weapon shapes.
- Types: `applyStrikeFields`, the five field names and `lastStrikeFailed` are named the same in every task.
