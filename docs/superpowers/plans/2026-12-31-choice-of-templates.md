# "Choice of" templates (Zoaem's Behold!) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An ability whose text says "choice of a @Template[A] or a @Template[B]" is offered as two entries, one per shape, so Behold! offers the 5-ft burst within 60 ft as well as the 10-ft emanation (#4521).

**Architecture:** `parseSaveAbility` records the second template as `alternateShape` only for that exact wording. The ready-ability builder, the vocabulary builder and the candidate builder emit a second entry for the same item (distinct slug and id, `shapeKey: "alternate"`). The executor applies the shape the chosen candidate names. The burst entry reuses the #4483 burst-centre placement (`centerId`). Frequency is shared: one item, one `system.frequency.value` decrement.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-choice-of-templates-design.md`

**Depends on:** #4483 (merged, v0.134.815): `withBurstCenter`, `createBurstCenterProvider`, `burstPlacementsFor`.

## Global Constraints

- Only the exact wording "choice of a @Template[X] or a @Template[Y]" opens `alternateShape`; every other ability's offers are byte-identical (a test pins a one-template ability and a two-template ability without "choice of").
- No change to the save, degrees or conditions. No other "choice of" wording (a finding of more is reported to the specifier, not folded in).
- A burst alternate needs a stated range ("within 60 feet", the existing `rangeMatch` rule); without one there is no `alternateShape` (fail closed, as for a one-template burst today).
- Only emanation and burst alternates become entries; a cone alternate is parsed but not offered (it needs a template shape).
- `scripts/dungeon-combat.mjs` is frozen (#2388): not touched. Any new `module.mjs` line obeys the module-load test (no `game` or socket read at load).
- Agents never bump `module.json`. Targeted tests plus the whole-`scripts/` scan guards, through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Fixtures use made-up names for anything but the pack's own text.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Behold! text | `item.system.description.value` HTML with `@Template[emanation|distance:10]` and `@Template[burst|distance:5]`, "within 60 feet" | the same | the `pathfinder-monster-core` Zoaem entry (`~/pf2e-data`, tag `pf2e-8.7.2`): read the real text before writing the fixture |
| `item.system.frequency` | `{ value, max, per: "PT1H" }`, `value` derived live | may lack `value` | `saveRow` frequency reason |
| Candidate | `{ id: "npcAbility:<itemId>", type, itemId, slug, name, targetId: null, affectedIds, centerType, centerId, cost }` | n/a | `buildNpcAbilityCandidates` (`agent-candidates.mjs` ~1952) |
| Troop segments | separate tokens sharing the base actor id | n/a | #4383, #4393 |

## Review Focus

- A foe at 30 ft is reachable only by the burst entry; at 8 ft both entries exist (Task 2).
- An ally within the burst's 5 ft is reported (`alliesCaught`) and that placement is not chosen, as #4483 does (Task 2).
- Using either entry spends the one shared frequency use: after one use, neither entry is offered (Task 2).
- The two entries never collide on slug or id, so a model pick or `runCandidate` names exactly one (Task 2).
- An ability with a single template, or with two templates but no "choice of", is offered exactly as before (Task 1).

## File Structure

- Modify `scripts/npc-ability-parse.mjs` (~970): record `alternateShape`; export `descriptorForShape(descriptor, shapeKey): descriptor`.
- Modify `scripts/combat-leaves-3.mjs` (`computeReadyNpcAbilities` ~223-288): push a second ready entry for `alternateShape`.
- Modify `scripts/combat-leaves-4.mjs` (~2586-2630): the placement loop already branches on `ability.areaType`; the alternate entry flows through it. Extract the burst branch into an exported `npcAbilityBurstPlacements(combat, combatant, ability, ...)` the provider can call.
- Modify `scripts/agent-candidates.mjs` (`buildNpcAbilityVocabulary` ~1909, `buildNpcAbilityCandidates` ~1952): carry `shapeKey`, distinct slug and id.
- Modify `scripts/combat-npc-abilities.mjs` (`executeNpcAbilityCandidate` ~1535): `const descriptor = descriptorForShape(parseSaveAbility(item), candidate.shapeKey)`.
- Modify `scripts/scratch-burst-centers.mjs` and `scripts/module.mjs` (the one place the provider's deps are built): a third dep, `npcBurstPlacements`.
- Tests: `tests/npc-ability-parse-choice-of.test.mjs`, `tests/npc-ability-choice-of-offers.test.mjs`, `tests/scratch-burst-centers.test.mjs` (extended).
- Docs: `docs/architecture.md` only if its prose names the changed signatures (Task 3 checks; expected none).

## Task 1: The parser

**Files:** `scripts/npc-ability-parse.mjs`, `tests/npc-ability-parse-choice-of.test.mjs`.

**Interfaces:**
- Produces: `descriptor.shape` unchanged (the first template) plus `descriptor.alternateShape?: { areaType, distanceFeet, rangeFeet? }`.
- Produces: `descriptorForShape(descriptor, shapeKey?: "alternate"): descriptor`: with `"alternate"` and an `alternateShape`, a copy whose `shape` is the alternate; otherwise the same object.

- [ ] **Step 1: Write the failing tests.** The real Zoaem text (read from the pack) gives `shape` = emanation 10 and `alternateShape` = `{ areaType: "burst", distanceFeet: 5, rangeFeet: 60 }`; the same text with "or" but no "choice of" has no `alternateShape`; a burst alternate with no range has none; a one-template ability is unchanged (deep-equal to its pre-change descriptor); `descriptorForShape(d, "alternate").shape` is the burst and `descriptorForShape(d)` is `d`.
- [ ] **Step 2: Run to see them fail**: `npx vitest run tests/npc-ability-parse-choice-of.test.mjs`
- [ ] **Step 3: Implement** the exact-wording match (`choice of an? @Template[...] or an? @Template[...]`, case-insensitive, the optional `{label}` suffix after a template allowed) next to the existing `templateMatch` (~970); the burst alternate takes `rangeFeet` from the existing `rangeMatch`.
- [ ] **Step 4: Run** the new test plus `tests/npc-ability-parse*.test.mjs`. Expected PASS.
- [ ] **Step 5: Commit** `feat(#4521): parse the alternate template of a "choice of" ability`.

## Task 2: Two entries, one shared use

**Files:** `combat-leaves-3.mjs`, `combat-leaves-4.mjs`, `agent-candidates.mjs`, `combat-npc-abilities.mjs`, `tests/npc-ability-choice-of-offers.test.mjs`.

**Interfaces:**
- Consumes: `descriptor.alternateShape`, `descriptorForShape` (Task 1).
- Produces: a ready entry with `shapeKey: "alternate"`, `slug: "<slug>--alternate"`, `name: "<name> (burst)"` (the shape's own word), `areaType`/`distanceFeet`/`rangeFeet` of the alternate; a candidate with `id: "npcAbility:<itemId>:alternate"` and `shapeKey: "alternate"`; the primary entry is unchanged (no `shapeKey`).

- [ ] **Step 1: Write the failing tests** (live-shape item, derived frequency; Set-valued traits on the foe actors):
  - the emanation entry and the burst entry are both in `npcAbilityVocabulary` for a foe at 8 ft; only the burst entry for a foe at 30 ft; neither at 70 ft;
  - the burst entry's `centerType` is `opponent` and its `affectedIds` hold the foes in 5 ft of the centre; an ally in reach moves it to the next centre, or none (reported, as #4483);
  - the candidate ids are `npcAbility:<itemId>` and `npcAbility:<itemId>:alternate`; a pick by slug finds exactly one;
  - executing the alternate candidate saves only the burst's caught foes, and decrements `frequency.value` once; after it neither entry is offered (value 0);
  - a one-template ability yields one entry, byte-identical to before.
- [ ] **Step 2: Run to see them fail**: `npx vitest run tests/npc-ability-choice-of-offers.test.mjs`
- [ ] **Step 3: Implement** the second ready entry in `computeReadyNpcAbilities` (same `base`, so the same immunity, recharge, frequency and cost gates apply once per item); extract the burst branch of the placement loop as `npcAbilityBurstPlacements`; carry `shapeKey`, the distinct `slug` and the `:alternate` id through `buildNpcAbilityVocabulary` and `buildNpcAbilityCandidates`; in `executeNpcAbilityCandidate` read the descriptor through `descriptorForShape(..., candidate.shapeKey)`. `areaCaughtViews` already reads the descriptor's shape, so the #4190 note and the #4383 segment fan-out follow it.
- [ ] **Step 4: Run** the new test plus `tests/npc-ability-gates.test.mjs` and the vocabulary and candidate tests (`grep -ln "buildNpcAbilityVocabulary\|computeReadyNpcAbilities" tests/*.test.mjs`). Expected PASS.
- [ ] **Step 5: Commit** `feat(#4521): offer both shapes of a "choice of" template ability`.

## Task 3: The burst centre and the gate printout

**Files:** `scripts/scratch-burst-centers.mjs`, `scripts/module.mjs`, `tests/scratch-burst-centers.test.mjs`.

**Interfaces:**
- Consumes: `npcAbilityBurstPlacements(combat, combatant, picked)` (Task 2).
- `createBurstCenterProvider(deps)` gains `deps.npcBurstPlacements`; `burstCenters` handles `picked.type === "npcAbility" && picked.shapeKey === "alternate"` with the same patch shape as the basic burst (`{ targetId, centerType, centerId, affectedIds }`). The primary (emanation) entry returns `null` as an emanation does today.

- [ ] **Step 1: Write the failing tests:** the alternate candidate lists one legal centre per foe in 60 ft, with `alliesCaught`; the emanation candidate returns null; `runCandidate(..., { centerId })` on the alternate applies that centre (the `withBurstCenter` seam is unchanged).
- [ ] **Step 2: Run to see them fail**, then implement the branch and the one `module.mjs` dep line (a lambda, no load-time `game` read).
- [ ] **Step 3: Run** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/scratch-burst-centers.test.mjs tests/scratch-run-candidate.test.mjs tests/module-load.test.mjs $(grep -ln readdirSync tests/*.test.mjs)`. Expected PASS.
- [ ] **Step 4: Architecture check.** No import is added or removed (the provider already takes injected readers), so no `GROUPS` change; if `docs/architecture.md` names `createBurstCenterProvider`'s deps, add `npcBurstPlacements` to that sentence and run the `update-architecture-docs` skill.
- [ ] **Step 5: Commit** `feat(#4521): centre the alternate burst with centerId`.

## Gate

- **Deployment impact:** `scripts/` changes are installed module code; the release job assigns a version. No restart.
- **Architecture impact:** none expected (no import changes); Step 4 of Task 3 confirms and edits the prose only if it names the changed deps.
- **Check (ops-verifier, "zz scratch scope", with `noRewards` and `holdAi`):** a scratch Zoaem and a foe at 30 ft: `runCandidate` lists both Behold! candidates; the burst one with `centerId` runs and makes one save for the foe; `frequency.value` is 0 afterwards and neither entry is offered. This is live-world work for the ops-verifier, not the worker.
- Do not run in parallel with the other `module.mjs`-editing scratch tickets (#4417, #4420, #4424, #4459, #4473, #4483): this plan adds one line there.

## Self-review

- Spec coverage: parser `alternateShape` on the exact wording (Task 1); two entries, shared frequency, executor applies the named shape (Task 2); #4483 centre reuse (Task 3); tests first with live shapes (all); non-goals held (Global Constraints).
- Departures: the second entry gets a distinct `slug` (`<slug>--alternate`) because the pick-matching in `buildNpcAbilityCandidates` is by (slug, targetId) and would otherwise find the first entry for both; the spec says only "one entry per shape". A cone alternate is parsed but not offered.
- Type consistency: `alternateShape`, `descriptorForShape`, `shapeKey`, `npcAbilityBurstPlacements`, `npcBurstPlacements` named identically in every task.
