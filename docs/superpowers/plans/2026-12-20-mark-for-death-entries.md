# Mark for Death Entries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add four hash-pinned entries to the marked-target family for the pf2e 8.7.2 "Mark for Death" texts (Paskis Nine-Knives; Gray Gardener Assassin and Zintaya Calbieste; Siora Fallowglade), and record the Hryngar Skull Collector and Executioner text in `LEFT_OUT` with its reason.

**Architecture:** Table rows in `data/npc-marked-target-abilities.json` validated by the existing `validateMarkedTable` (`scripts/npc-marked-target.mjs`), plus one `LEFT_OUT` row. No code path changes. Each entry is whole-or-nothing: admitted only because the item's own rules carry every benefit in its text.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON table, vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-mark-for-death-entries-design.md` (Refs #3233, stays open as the tracker).

## Global Constraints

- Refs #3233, stays open: no closing keyword anywhere.
- Entries share the linked `Effect: Mark for Death` (`bestiary-effects`): one `TokenMark` rule, slug `mark-for-death`, unlimited duration. `markSlug` is `mark-for-death` and `casterEffectUuid` is that effect's item-id uuid (find it in `~/pf2e-data`, tag `pf2e-8.7.2`; `EFFECT_UUID_RE` requires the 16-character id form).
- `target.requires`: Paskis `see` (the pack does not define "observe"; the stricter reading offers less, flagged for owner review in the entry's `reviewer` text), Gray Gardener Assassin and Zintaya `seeAndHear`, Siora `see`. No `riders`, no `allyEffect`.
- Gray Gardener Assassin and Zintaya Calbieste share one entry (identical text and hash, `heldBy` both names). Costs: Paskis 3, Gray Gardener and Zintaya 3, Siora 2.
- Hryngar Skull Collector and Executioner (1 action, identical text) go to `LEFT_OUT`: the extra 1d12 precision damage applies "the first time each round" through a toggleable `first-attack` roll option that nothing in the module flips (the same reason Hunt Will is left out).
- No code is changed in `scripts/` other than the `LEFT_OUT` row. `scripts/dungeon-combat.mjs` is not touched. Agents never bump `module.json`.
- Architecture impact: none (table rows and a `LEFT_OUT` entry; no imports change).
- Deployment impact: world reload; no containers or hosts.
- Local tests are targeted: the files named below plus the ~31 whole-`scripts/` scan guards, via `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| NPC strikes | `melee` items on a live NPC (the hand crossbow included) | `melee` items in the compiled pack | `itemType: melee` on the entry's own deadly rule |
| Item `slug` | derived from the name on a live item | `null` in compiled pack data | Siora's `shadow-hand` strike slug |
| Linked effect rules | one `TokenMark` | same | `options.effectRules(uuid)` in `validateMarkedTable` |
| Re-use | a second use replaces the first mark (the family's #946 lifecycle) | n/a | existing lifecycle tests |

Fixtures give a live NPC actor holding each text with its real effect uuid, a mark replaced by a second use, and a derived slug, alongside the pack shape.

## Review Focus

- Each admitted text's own rules carry every benefit its text names (Paskis: Seek +2, Feint +2, +2 precision damage on an off-guard mark; Gray Gardener and Zintaya: Seek +2, Feint +2, deadly d8 on `itemType: melee`; Siora: Seek +2 and deadly d8 on `shadow-hand`); a text whose rules miss one stays out.
- A changed description (hash drift) disables the entry rather than applying a stale one.
- A second use replaces the first mark; a mark on a dead creature stays harmless (the plan notes whether the family removes it on death).
- Hryngar rows are never offered and the `LEFT_OUT` completeness rule still passes.
- Paskis with no line of sight to the creature is not offered (the `see` constraint).

---

### Task 1: The four entries and the LEFT_OUT row

**Files:**
- Modify: `data/npc-marked-target-abilities.json` (four entries; also update its `note` list of reviewed texts if it names them), `scripts/npc-marked-target.mjs` (the `LEFT_OUT` row for Mark for Death's Hryngar text, with `texts` and `rows` counts from the slice), `tests/fixtures/npc-marked-target-slice.json` (add the Mark for Death rows if the slice does not already carry them)
- Test: `tests/npc-marked-target-table.test.mjs`, `tests/npc-marked-target.test.mjs`, `tests/marked-target-audit.test.mjs`, `tests/dungeon-combat-marked-target.test.mjs` (extend as each file's own pattern needs)

**Interfaces:**
- Consumes: `validateMarkedTable(raw, { effectRules })`, `descriptionHash` (`npc-prose-table.mjs`), the existing entry fields (`key`, `name`, `abilitySlug`, `descriptionHash`, `cost`, `markSlug`, `target`, `casterEffectUuid`, `heldBy`, `reviewer`, `fixture`).
- Produces: entries with keys `marked-target|mark-for-death-paskis`, `marked-target|mark-for-death-gray-gardener`, `marked-target|mark-for-death-siora` (the key suffixes are the builder's; keys must be unique and match `marked-target|<slug>`), all with `abilitySlug: "mark-for-death"`.

- [x] **Step 1: Read the texts and rules (read-only).** From the pf2e 8.7.2 packs in `~/pf2e-data`, read each Mark for Death item (Paskis Nine-Knives, Gray Gardener Assassin, Zintaya Calbieste, Siora Fallowglade, Hryngar Skull Collector, Hryngar Executioner): description, cost, the item's own rules, and the linked effect. Compute each `descriptionHash` with the helper the other entries use; confirm the Gray Gardener Assassin and Zintaya hashes are equal and the Hryngar two are equal. For each admitted text, tick every benefit in the prose against the item's own rules (Review Focus); if any is not carried, stop for that text, leave it in `LEFT_OUT` with that reason, and message the planner. Also check whether the family removes a mark when its target dies and note the answer in the PR.
- [x] **Step 2: Write the failing tests.**
  - `validateMarkedTable` with the real `effectRules` accepts the new entries (one `TokenMark`, slug `mark-for-death`).
  - Matching: each actor's item (live-shaped NPC actor, derived slug for Siora) matches its own entry by name and hash; an altered description does not; Gray Gardener Assassin and Zintaya both match the shared entry via `heldBy`.
  - Offer: Paskis and Siora are offered only with line of sight to the target (`see`), Gray Gardener and Zintaya need sight and hearing; a second use replaces the first mark (reuse the lifecycle fixture).
  - The `LEFT_OUT` completeness rule: every Mark for Death text in the slice is either an entry or the Hryngar `LEFT_OUT` row, with the counts equal to the slice's.
  - `marked-target-audit.test.mjs` keeps passing (its population file is the 8.5.0 snapshot; extend it only if its own rules require the new rows).
- [x] **Step 3: Run** `npx vitest run tests/npc-marked-target-table.test.mjs tests/npc-marked-target.test.mjs tests/marked-target-audit.test.mjs`. Expected: the new cases FAIL.
- [x] **Step 4: Implement** the three entry rows and the `LEFT_OUT` row. Each entry's `reviewer` text states the pf2e 8.7.2 text read, the rules checked against it, the `requires` choice (Paskis: flagged for owner review) and that the item's own rules carry the bonuses. The `LEFT_OUT` reason: "the extra 1d12 precision damage applies the first time each round the creature Strikes the mark, behind a toggleable first-attack roll option nothing in the module flips; a first-hit driver is its own ticket".
- [x] **Step 5: Run** the four files above, `tests/dungeon-combat-marked-target-allies.test.mjs`, `tests/dungeon-combat-marked-target-lifecycle.test.mjs`, `tests/marked-target-requirements.test.mjs`, `tests/npc-marked-target-apply.test.mjs`, then the whole-`scripts/` scan guards through the flock. Expected: PASS.
- [x] **Step 6: Commit** `feat(#3233): Mark for Death marked-target entries` (Refs #3233, stays open).

### Gate

World reload needed. After merge the ops-verifier, in the zz scratch scope with `noRewards` and `holdAi` set, gives an AI Paskis Nine-Knives and an AI Gray Gardener Assassin the action against a zz creature and confirms the mark appears with the effect, that Paskis is not offered without sight, and that a second use moves the mark; Hryngar's action is not offered. The worker makes no live writes. The code PR merges with `gh pr merge --auto --squash`, an explicit subject and body, and "Refs #3233, stays open". After the merge the planner sends the reporter one File request for the first-hit-each-round roll-option driver (sized on Hryngar Skull Collector, Executioner, Hunt Prey's rows and Hunt Will).

## Self-review

- Spec coverage: four admitted texts as three entries (Task 1), `LEFT_OUT` for Hryngar, the correction to the ticket's loose summary (entries carry the Feint and damage riders), follow-up routed.
- No code beyond one `LEFT_OUT` row, so no type or interface drift.
- Whole-or-nothing safeguard: Step 1 stops an entry whose rules do not carry its text.
