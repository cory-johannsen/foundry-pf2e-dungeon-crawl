# Troop Check-Kind Filter and Remaining Effect Creators Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI no longer offers single-creature check abilities whose effect lands on a troop (#3491), and the persistent effect creators that still make one-actor effects give a troop's every segment its copy (#3489).

**Architecture:** #3491 adds one reviewed field `effectOnTarget` to each row of `data/npc-check-abilities.json`, copies it (with `checkKind` and the target mode) onto the candidate in `checkAbilityEntry`, and adds one `checkVsDc` line to `singleCreatureNonDamaging`. #3489 confirms each persistent creator family by reading its code and wires the confirmed ones to `createOnEachSegment` / `createCopiesOnEachSegment` (`troop-segments.mjs`, #3047/#3272).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM, vitest, JSON schema.

**Spec:** `docs/superpowers/specs/2026-12-21-troop-check-filter-and-effect-creators-design.md` (Refs #3489, #3491, #3488, #3479, #3445, #3480, #3266, #3268, #3272)

**Depends on:** #3495's token-less combatant (PR #3511, open when written) only for the live shape of a troop combatant in tests; #3480 (conditions read over every segment) is separate and out of scope (the `increaseCondition` calls in `applyBaseManeuverOutcome` stay as they are).

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): any edit there is a one-line call-site swap, never new logic. Source-pin tests `readFileSync` it: after any edit run `grep -l "dungeon-combat.mjs" tests/*.test.mjs` and run those.
- Reviewed table rule: a row field is hash-pinned by the row's existing `descriptionHash`; the worker reads each row's pack text (`~/pf2e-data/packs/pf2e/...`) before setting `effectOnTarget`. A row WITHOUT the field is offered (today's behaviour); the completeness test fails on a missing field.
- RAW (NPC Core pg 231, Troop Defenses): troops are typically immune to non-damaging effects that target a single creature. An area effect is not "a single creature": the existing rule treats an ability reaching `SEGMENT_TARGET_COUNT` or more creatures as an area.
- A Recall Knowledge based mark is not an effect on the creature and stays legal against a troop (spec decision).
- Left out as in #3487: Don Mask's boon, Fresh Produce, PC-feat user effects.
- Agents never bump `module.json`. Local tests are targeted: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` plus the whole-`scripts/` scan guards (`grep -l readdirSync tests/*.test.mjs`, about 31 files).
- Live checks belong to the ops-verifier in the zz scratch scope (`noRewards`, `holdAi`).

## Live data shape

| Field | Live shape | Compendium / on-disk | How checked |
|---|---|---|---|
| row `check.kind` | string: `skill`, `demoralize`, `recallKnowledge`, or `null` (Fiery Rhetoric has `check: null`, `onUse`) | same (the table is on-disk JSON) | `data/npc-check-abilities.json` read in planning |
| row `targets.mode` | `"one"`, `"area"`, `"self"` | same | same |
| row outcome kinds | `condition`, `grantEffect`, `mark`, `step`, `demoralize` entries under `outcomes.<degree>` | same | same |
| candidate (from `checkAbilityEntry`) | `{ family: "checkVsDc", targetId, affectedIds: Array<combatantId> }`, today with NO `checkKind` | n/a | `combat-leaves-2.mjs:2026` |
| a troop target's actor | an unlinked token's synthetic NPC actor, `system.traits.value` an Array containing `troop` | pack NPC | `isTroop` (`troop-segments.mjs`) |
| troop token / combatant flag | token `flags.pf2e.troop` an object `{ id, linked? }`; combatant `flags.pf2e.troop` the id string (token-less, #3511) | absent | `troop-combatants.mjs` |
| `combat.combatants` | Foundry Collection (`Array.from`) | n/a | `dropTroopImmune` already does |

Fixtures use the live shapes (object flag on the token, string on the combatant, Array-valued traits, Collection-like combatants) beside the compendium shape.

## Review Focus

- Call to Halt aimed at a troop with only two creatures in reach: it is an AREA row, and a candidate reaching fewer than `SEGMENT_TARGET_COUNT` creatures must NOT be dropped against a troop (the count test alone would drop it).
- A row whose `effectOnTarget` is missing: offered, and the completeness test names it.
- A stance (`targets.mode: "self"`) aimed at nobody: never filtered.
- A `grantEffect` row whose effect goes on the CASTER (Fiery Rhetoric) versus the target: set per the row's text, not by outcome kind.
- A troop whose actor is hit on a non-first segment: the wired persistent effect is on that segment's actor too.
- An immune segment actor (pf2e drops the effect): the funnel's `created: false` result must not abort the other segments.

---

### Task 1: `effectOnTarget` on the check rows and the `checkVsDc` troop filter (#3491)

**Files:**
- Modify: `data/npc-check-abilities.json` (all 12 entries), `data/schema/npc-check-abilities.schema.json`, `scripts/npc-check-abilities.mjs` (`validateCheckTable`, ~line 186), `scripts/combat-leaves-2.mjs` (`checkAbilityEntry`, ~2026), `scripts/troop-segments.mjs` (`singleCreatureNonDamaging`, ~610)
- Test: `tests/npc-check-abilities-audit.test.mjs` (extend, completeness), `tests/troop-check-filter.test.mjs` (new)

**Interfaces:**
- Produces: row field `effectOnTarget: boolean` (schema: optional boolean; validator accepts boolean only); candidate fields `checkKind: string | null`, `targetMode: "one" | "area" | "self"`, `effectOnTarget: boolean | undefined` copied from the row by `checkAbilityEntry`.
- Consumes: the row's `check.kind`, `targets.mode`; `SEGMENT_TARGET_COUNT`, `TROOP_IMMUNE_NPC_FAMILIES` (`troop-segments.mjs`).

- [ ] **Step 1: Write the failing tests.** `tests/troop-check-filter.test.mjs`, with troop targets in the live shape: (a) Pyre's Mercy (`demoralize`) candidate against a troop is dropped by `troopImmune`; (b) Unbelievable Connection (`effectOnTarget: true`, `targetMode: "one"`, one target) dropped; (c) Sage's Analysis and Accelerating Inquest (`effectOnTarget: false`) offered; (d) Call to Halt (`targetMode: "area"`, `effectOnTarget: true`) offered against a troop even with `affectedIds.length === 2`; (e) a candidate with `effectOnTarget` undefined offered; (f) the same candidate against a non-troop target offered; (g) `checkAbilityEntry(item, { entry: row, targets })` copies `checkKind`, `targetMode` and `effectOnTarget` for a row with the field and leaves `effectOnTarget` undefined for one without. In `tests/npc-check-abilities-audit.test.mjs` add: every entry has a boolean `effectOnTarget`; `demoralize` rows are true; rows whose outcomes hold a `condition` are true; rows whose outcomes hold only `mark`, `step` or the `recallKnowledge` check kind are false.
- [ ] **Step 2: Run** `npx vitest run tests/troop-check-filter.test.mjs tests/npc-check-abilities-audit.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Set the field on all 12 rows.** From the spec and the rows read in planning: Pyre's Mercy `true`; Call to Halt `true` (condition outcomes; area); Unbelievable Connection `true`; Sage's Analysis, Accelerating Inquest, Conduct the Experiment, Medical Malpractice `false`; Devrin's Cunning Stance and Strategist Stance `false` (`targets.mode: "self"`, the effect is on the user). Goblin Song, Remember, You're Under Oath and Fiery Rhetoric are reviewed by reading each pack text: set `true` when the granted effect lands on the foe, `false` when on the user or an ally; record each reading as a one-line comment in the PR description. Add the property to the schema and validator.
- [ ] **Step 4: Implement** the copy in `checkAbilityEntry` (`checkKind: entry.check?.kind ?? null`, `targetMode: entry.targets?.mode`, `effectOnTarget: entry.effectOnTarget`) and the `singleCreatureNonDamaging` line: `if (c.family === "checkVsDc") return c.effectOnTarget === true && c.targetMode !== "area" && reach < SEGMENT_TARGET_COUNT;` placed after the `npcSelf` reach calculation (compute `reach` before the family branch so both use it).
- [ ] **Step 5: Run** both files, `tests/dungeon-combat-check-vs-dc.test.mjs`, `tests/dungeon-combat-check-first-marks.test.mjs`, `tests/dungeon-combat-check-shape-b.test.mjs`, `tests/npc-check-recall.test.mjs`, `tests/npc-step.test.mjs`, `tests/troop-*.test.mjs` and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3491): a troop is not offered single-creature check abilities`.

### Task 2: Per-family verdicts and wiring of the persistent effect creators (#3489)

**Files:**
- Modify: the creators the verdicts below say to wire (one-line swaps; the frozen file only at call sites)
- Test: `tests/troop-effect-creators-verdicts.test.mjs`, `tests/troop-effect-creators-wiring.test.mjs`

**Interfaces:**
- Consumes: `createOnEachSegment(combatant, makeSource, { refresh })` and `createCopiesOnEachSegment(combatant, source, { skipPresent })` from `troop-segments.mjs`; both resolve `{ ok, created }` (the detailed form) or a boolean.
- Produces: `TROOP_EFFECT_VERDICTS`, an exported frozen array in a new `scripts/troop-effect-verdicts.mjs` (Foundry-free, imports nothing): `{ family, file, verdict: "wire" | "oneActor", reason }[]`, one per family below, so a later change cannot drop one silently.

**Decision rule.** A create is WIRED when the effect persists and a later read can come from whichever segment is attacked, asked or rolled (AC, saves, roll options, duration markers). It stays one-actor when the effect is created, one roll runs and it is deleted in one scope (`withCoverBonus` in `dungeon-combat.mjs:6870` and `withSwallowOffGuard` in `combat-leaves-3.mjs:2222`: confirmed correct as one-actor, the roll reads the attacked segment's own actor).

**Provisional verdicts (from the creating line read in planning; the worker re-reads each and records the final verdict and the line):**

| Family | Creating line | Provisional verdict |
|---|---|---|
| `castBuffSpellAndApply` | `dungeon-combat.mjs:11454` `target.actor.createEmbeddedDocuments("Item", [effectDoc.toObject()])` | wire (one-line swap to `createCopiesOnEachSegment(target, effectDoc.toObject())`) |
| `applyBaseManeuverOutcome` | `dungeon-combat.mjs:12083` pack effect on the target | wire the Item create only; its `increaseCondition` calls are #3480, untouched |
| `applyNpcCheckHeal` | `dungeon-combat.mjs:12450` | wire |
| `executeGunslingerFeat` | no direct Item create in its body (`dungeon-combat.mjs:15095`) | trace to the creator it calls; wire that creator or record oneActor |
| `applyRevealingLight` | `combat-leaves.mjs:1303` on `attacker.actor` | wire |
| `applyIronCommandExtraDamage` | `combat-leaves.mjs:1370` on `reactor.actor` | wire if the reactor can be a troop, else oneActor with the reason |
| `afflictions.mjs` `createMarker` | `afflictions.mjs:198` marker on `target.actor` | wire |
| #1210 immunity mirror | `immunity-effect.mjs:113` `targetActor.createEmbeddedDocuments` | wire |
| `until-healed` record | `until-healed.mjs:97` | wire |
| `npc-ended-by`, `sound-mimicry`, `false-foe` | no `createEmbeddedDocuments("Item")` in their own files | trace each to the creator it calls and record wire or oneActor |
| `withCoverBonus`, `withSwallowOffGuard` | transient wrappers | oneActor (spec) |

- [ ] **Step 1: Write the failing verdict test** (`tests/troop-effect-creators-verdicts.test.mjs`): `TROOP_EFFECT_VERDICTS` has an entry for every family in the table (by name), every entry has a non-empty `reason`, and the two transient wrappers are `oneActor`. Write the failing wiring test (`tests/troop-effect-creators-wiring.test.mjs`): for each family whose final verdict is `wire`, a 3-segment troop (unlinked synthetic actors, `otherSegments` Array, token-less combatant) receives the effect on all three actors; a non-troop receives it once; an actor that drops the effect (`[]`) does not stop the other segments; the transient wrappers still create their effect exactly once (a count assertion).
- [ ] **Step 2: Run** both files. Expected: FAIL.
- [ ] **Step 3: Read each family's code** (the table's lines) and set the final verdict in `scripts/troop-effect-verdicts.mjs`; put the verdict table in the PR description with each line number.
- [ ] **Step 4: Wire the `wire` families**: each a one-line swap to `createCopiesOnEachSegment` (a ready-made source) or `createOnEachSegment` (a builder). Pass `skipPresent: true` where two combatants of one old-shaped troop could both create it (#3479). In `dungeon-combat.mjs` only the call line changes; run the source-pin tests it names.
- [ ] **Step 5: Run** both files, the existing tests of every touched creator (`grep -l <function name> tests/*.test.mjs`), `tests/troop-*.test.mjs`, every source-pin test of `dungeon-combat.mjs`, and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#3489): persistent troop effects reach every segment`.

## Gate

- Tests: the four new test files, the extended audit test, `tests/troop-*.test.mjs`, every `dungeon-combat.mjs` source-pin test and every whole-`scripts/` scan guard pass locally; CI `test` is green.
- Architecture: none (the one new file, `troop-effect-verdicts.mjs`, imports nothing and is imported only by its test; confirm the architecture-doc test still passes, and if it lists leaf files add one line).
- Deployment impact: world reload.
- Live check (ops-verifier, zz scratch scope, `noRewards` + `holdAi`): an AI turn against the Oprak Firestorm Battalion is not offered Pyre's Mercy or Unbelievable Connection but is offered Sage's Analysis; a persistent effect from a wired creator is present on every segment actor.

## Self-review

- Spec coverage: field on every row and the completeness test, copy in `checkAbilityEntry`, the filter line (Task 1); verdict per family before wiring, wiring, transient wrappers unchanged, the out-of-scope list (Task 2).
- Deviation from the spec, stated: the spec's filter line tests reach only; this plan adds `targetMode !== "area"` so an area row such as Call to Halt is never dropped when few creatures happen to be in reach.
- Types: `effectOnTarget`, `checkKind`, `targetMode`, `TROOP_EFFECT_VERDICTS`, `createCopiesOnEachSegment`, `createOnEachSegment` are named the same in every task.
