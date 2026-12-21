# Choice Effect Code Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the code that groups 1 and 2 of the #3147 choice-effect audit need before any allow-list entry can be written: several free ChoiceSets in one effect, a closed resolver table for `config` and `attacks` ChoiceSets, and a `skill:<slug>:rank` numeric predicate atom. No allow-list entry is written here.

**Architecture:** `applyChoice` in `scripts/feat-effect-choices.mjs` accepts an ordered list of picks, one per legal ChoiceSet, with per-set `allowedChoices` keyed by the rule's flag; the single-set form is unchanged. `legalChoices` and `isInterpretableChoiceSet` gain a closed resolver table (`config: "skills" | "ranks" | "energyDamageTypes"`, `attacks: true`). `testPredicate` gains the numeric atom `skill:<slug>:rank` beside `self:size` / `self:level`. Anything outside the tables stays uninterpretable.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-choice-effect-code-groups-design.md` (Refs #3214, stays open as the tracker).

**Depends on:** the stance plan (#3205 to #3209, plan PR #3311) and the action-feat plan (#3210 to #3212, plan PR #3321), which add the numeric comparison branch of `testPredicate` (`self:size`, `self:level`), and the shared record `tests/fixtures/stance-choice-review.json`. Task 3 extends that branch, so it waits for that implementation (the dispatcher holds this ticket `blocked`); re-read the merged `testPredicate` and use its real shape. Tasks 1 and 2 touch other functions and can proceed first. Also re-read `restrictChoices(options, config, ctx)` as merged by the #3146 plan before changing it.

## Global Constraints

- Refs #3214, stays open: no closing keyword anywhere.
- Code only: no per-feat allow-list entry for groups 1 or 2 (they come later with a rules review each, through follow-up tickets), and group 3 (derived values) is not designed here.
- The resolver table is closed: any other `config` value or `choices` shape stays uninterpretable; any other numeric predicate atom still throws.
- The single-ChoiceSet form of `applyChoice` and every existing entry behave exactly as before.
- An entry whose surviving combinations exceed `CHOICE_ENTRIES_PER_FEAT_CAP` (8) stays off with that reason.
- Agents never bump `module.json`. `scripts/dungeon-combat.mjs` is frozen (#2388): it only re-exports these functions today; do not edit it.
- Architecture impact: none (extensions in existing modules; no new imports).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| `actor.skills` | keyed object, each with a numeric `rank` and `mod` | n/a | read-only live query on an NPC |
| Strike items | `actor.system.actions` entries and weapon items; value is an item id (string) | n/a | read-only live query; `legalChoices` already uses `item.id` |
| `config: "ranks"`, `"energyDamageTypes"` | the system's config lists (`CONFIG.PF2E`) | n/a | Task 2 Step 1 live query of the exact config keys |
| Effect with several ChoiceSets | `system.rules` holds N `ChoiceSet` rules, each with its own `flag`; `flags.pf2e.rulesSelections` keyed by flag | same | rows for the five group-1 feats in `tests/fixtures/choice-effects-audit.json` |
| `restrictChoices` config | `allowedChoices` array (single set) or an object keyed by flag (new) | n/a | `feat-effect-choices.mjs` |

Fixtures give a live NPC actor (skills, strikes, weapons) and multi-set effects alongside the pack shape, including a set skipped by its own predicate.

## Review Focus

- A forged or stale pick list (wrong length, a value not legal for its own set, picks in the wrong order) returns null and applies nothing.
- A set skipped by its own predicate takes no pick and does not shift the others.
- `allowedChoices` as an object restricts only the sets it names; an unnamed set stays fully legal, and an array still means the single set.
- A `{config: "skills"}` set on an actor with no readable skills is uninterpretable, never an empty offer.
- `skill:<slug>:rank` for an unknown slug or an unreadable rank throws (the ChoiceSet is dropped), never defaults to untrained.
- Memory of Skill's `{choice|value}` substitution cannot be smuggled a path: only a skill slug from the resolver's own list substitutes.

---

### Task 1: Several free ChoiceSets in one effect (group 1)

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`applyChoice`, `restrictChoices`), `scripts/combat-leaves-2.mjs` (vocabulary builder at ~line 956-958 and the executor at ~line 2868)
- Test: `tests/feat-effect-choices.test.mjs`, `tests/combat-leaves-2*.test.mjs` or the file that covers the choice vocabulary (find it with `grep -ln "CHOICE_ENTRIES_PER_FEAT_CAP" tests`)

**Interfaces:**
- Consumes: `legalChoices(effectSource, actor, localize) -> [{ruleIndex, flag, options}] | null`, `selectChoice(effectSource, ruleIndex, value)`, `restrictChoices`.
- Produces: `applyChoice(effectSource, actor, choice, localize, config)` where `choice` may be `{ruleIndex, value}` (unchanged) or `{ picks: [{ruleIndex, value}, ...] }` ordered by rule index, one pick per legal set; `restrictChoices(options, config, ctx)` honours a per-flag `allowedChoices` object (the `ctx` argument carries the set's flag; re-read the merged signature first); a helper `choiceCombinations(legal, config) -> Array<{picks}>` that the vocabulary builder uses to list surviving combinations (cartesian product of each set's restricted options).

- [ ] **Step 1: Write the failing tests** (live-shaped actor, pack-shaped effect with two or three ChoiceSets, one skipped by its own predicate):
  - `applyChoice` with a full valid `picks` list bakes every selection and mirrors each into `rulesSelections` under its own flag.
  - Wrong length, a value illegal for its set, a duplicate or out-of-order rule index, an extra pick for a skipped set, and a single `{ruleIndex, value}` against a multi-set effect: all return null.
  - The single-set form, and `choice` null with no ChoiceSet, are unchanged (existing tests stay green).
  - `allowedChoices: { flagA: ["x"] }` restricts only set A; an array still applies to a one-set effect.
  - `choiceCombinations` returns the product, and more than 8 combinations marks the entry too wide: the builder returns no entries for it and a debug line naming the cap.
  - The vocabulary builder lists one entry per surviving combination and the executor accepts the combination the vocabulary listed (round trip).
- [ ] **Step 2: Run** `npx vitest run tests/feat-effect-choices.test.mjs <the vocabulary test file>`. Expected: the new cases FAIL.
- [ ] **Step 3: Implement** in `feat-effect-choices.mjs`: the `picks` branch of `applyChoice` (validate against the CURRENT `legalChoices` as the single form does; the number of picks equals the number of legal sets), the per-flag `restrictChoices` object form, and `choiceCombinations`. In `combat-leaves-2.mjs`: the vocabulary builder uses `choiceCombinations` when the effect has more than one legal set (the single-set path stays as it is) and the candidate's `choice` carries `picks`; the encoding of a combination in the vocabulary text and candidate is the builder's choice, with each set's label in order. Executor passes `candidate.choice` through unchanged.
- [ ] **Step 4: Run** the same files plus `tests/choice-effects-audit-ratchet.test.mjs` and `tests/stance-choice-review.test.mjs` (if present). Expected: PASS.
- [ ] **Step 5: Commit** `feat(#3214): applyChoice takes an ordered pick list` (Refs #3214, stays open).

### Task 2: Closed resolver table for `config` and `attacks` ChoiceSets (group 2)

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`isInterpretableChoiceSet`, `legalChoices`; the resolver table lives here unless the file passes ~400 lines, then in a new `scripts/choice-resolvers.mjs`, a pure module that `feat-effect-choices.mjs` imports)
- Test: `tests/feat-effect-choices.test.mjs`, `tests/choice-resolvers.test.mjs` if the new module is created

**Interfaces:**
- Consumes: the actor's `skills`, `system.actions` and items; the system config lists.
- Produces: `resolveChoiceSource(choices, actor) -> Array<{value, label}> | null` (null for any shape outside the table); `isInterpretableChoiceSet(rule)` true for exactly: a static array (as today), `ownedItems` + `types` (as today), `{config: "skills"|"ranks"|"energyDamageTypes"}`, `{attacks: true}`.

- [ ] **Step 1: Confirm the config keys live (read-only, ops-verifier).** Report the exact lists behind `ranks` and `energyDamageTypes` in the pack's ChoiceSets (Inspiring Recitation and Memory of Skill use `config: "skills"`; Energy Ablation's `config` is group 3 and out of scope) and the Strike item shape for `attacks: true` (item id value). Record in the test header.
- [ ] **Step 2: Write the failing tests:** `skills` returns the actor's skill slugs (live keyed object, labels localized); `ranks` and `energyDamageTypes` return the config lists; `attacks: true` returns the actor's weapon and unarmed Strike items with item-id values and no non-Strike items; `{config: "other"}`, `{attacks: false}`, and a mixed shape (`{attacks: true, types: [...]}`) are uninterpretable; an actor with no skills makes a `skills` set uninterpretable; Memory of Skill's per-choice predicate `skill:{choice|value}:rank` is substituted only with a slug from the resolver's own list.
- [ ] **Step 3: Run** the test files. Expected: FAIL.
- [ ] **Step 4: Implement** the table and wire both functions to it; keep `legalChoices`'s existing outputs byte-identical for existing shapes.
- [ ] **Step 5: Run** `tests/feat-effect-choices.test.mjs`, the resolver test, `tests/choice-effects-audit-ratchet.test.mjs`. The audit fixture's classification of the five group-2 rows moves from "needs code" to interpretable: regenerate it with `tools/audit-choice-effects.mjs` (see its header) and include the diff, and note in the PR that no entry was added. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3214): resolver table for config and attacks ChoiceSets` (Refs #3214, stays open).

### Task 3: `skill:<slug>:rank` numeric predicate atom

**Files:**
- Modify: `scripts/feat-effect-choices.mjs` (`testPredicate`'s numeric comparison branch)
- Test: `tests/feat-effect-choices.test.mjs`

**Interfaces:**
- Consumes: the numeric comparison branch (`gte`, `gt`, `lte`, `lt` over a table of comparable atoms: `self:size`, `self:level`) from the stance and action-feat plans.
- Produces: the same branch accepting `skill:<slug>:rank` for a slug in the actor's skill list, reading the rank from the roll options.

- [ ] **Step 1: Live check, read-only (ops-verifier).** On an NPC with a Crafting rank of 4 and one with rank 2, report whether `getRollOptions()` exposes `skill:crafting:rank:N`; if only a keyed `actor.skills` read works, say so. The code step follows the answer: read it from the options when exposed, else from the actor passed to `legalChoices` (the predicate evaluator then needs the actor, so pass it through as the existing `rollOptions` Set's sibling argument, not a global). If neither is readable, stop this task, mark Inventive Offensive and Memory of Skill as blocked on it in the PR, and message the planner.
- [ ] **Step 2: Write the failing tests:** `{gte: ["skill:crafting:rank", 4]}` true at rank 4 and false at 3; `{lte: ["skill:acrobatics:rank", 2]}` at the boundary; an unknown slug or an unreadable rank throws; another numeric atom (`self:perception`) still throws; the `self:size` and `self:level` cases still pass.
- [ ] **Step 3: Run** `npx vitest run tests/feat-effect-choices.test.mjs`. Expected: the new cases FAIL.
- [ ] **Step 4: Implement** the atom as one more row of the comparable-atom table, with the rank reader from Step 1.
- [ ] **Step 5: Run** the file, `tests/choice-effects-audit-ratchet.test.mjs` (regenerate if rows moved), then the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3214): skill rank predicate atom` (Refs #3214, stays open).

### Gate

World reload needed. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, only re-checks that an existing allow-listed choice feat (for example Divine Weapon) still gets offered and applied, since no new entry ships; the new code paths are covered by the unit tests until the per-feat entries land. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3214, stays open". After the merge the planner sends the reporter the spec's follow-ups as File requests: one per-feat review ticket for group 1, one for group 2, and one ticket per group-3 source of a derived value (the triggering damage type; the cast spell's rank and damage type; the Religion check result; the actor's cover level).

## Self-review

- Spec coverage: group 1 code (Task 1), group 2 resolvers (Task 2), numeric atom (Task 3), closed tables (Global Constraints and Task 2), cap rule (Task 1), no entries (Global Constraints), follow-ups routed (Gate).
- Dependencies stated up front: only Task 3 needs the other plans' numeric branch.
- Types: `picks` and `choiceCombinations` are defined in Task 1; `resolveChoiceSource` in Task 2; the comparable-atom table in Task 3.
