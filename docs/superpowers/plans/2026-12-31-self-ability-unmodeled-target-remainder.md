# Unmodeled-target remainder (Bark Orders, Flight Commander of Dis, Witty Repartee, Change Shape) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Offer Chief Sootscale's Bark Orders and the Munagola's Flight Commander of Dis through the ally-area table, offer Kaztili's Witty Repartee through the check-vs-DC table with an ally row and a foe row, and record Sublime Breath's Change Shape as correctly never offered (#4549).

**Architecture:** Data rows plus two small table extensions: a `hasFlySpeed` filter in the ally-area table and a `side` field on one-target check rows (with the pin rule relaxed so one item may carry an ally row and a foe row). No new family. The audit golden, `UNMODELED_TARGET_GROUPS` and the `MIN_OFFERED_COUNT` ratchet follow.

**Tech Stack:** ESM `scripts/*.mjs`, JSON tables under `data/` with schemas under `data/schema/`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-31-self-ability-unmodeled-target-remainder-design.md`

## Global Constraints

- Whole-or-nothing: Change Shape gets a recorded reason, not a model. The module has no model of being observed, of choosing one observer or of appearances.
- Each row is pinned to the real pf2e 8.7.2 text by `descriptionHash`; read the item text from `~/pf2e-data` (tag `pf2e-8.7.2`) and compute the hash with `descriptionHash` of `scripts/npc-prose-table.mjs`; never type a hash. Hold Sergeant's and Laslunn's Bark Orders are different texts and are untouched.
- Effects come from the pack (`bestiary-effects`): Bark Orders `Hv4NO0HADyAAdS4F` (FlatModifier attack +1 status, and saving-throw +1 status predicated `fear`; expiry turn-start, 1 round), Flight Commander of Dis `GEsoUTaZGcM0tCiZ` (fly-speed +20 status, predicate `self:trait:unholy`; 1 round), Witty Repartee `ZPbG3y9LTCI9srmk` (a `ChoiceSet` flag `wittyRepartee` with choices 1 and -1, `removeAfterRoll: if-enabled`).
- Existing rows change in no way: `side` defaults to `foe`; a check row without it behaves as before (a test pins a sample of the 13 existing check rows).
- `scripts/dungeon-combat.mjs` is frozen (#2388): not touched. No `module.mjs` edit.
- Agents never bump `module.json`. Targeted tests plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Fixtures use made-up creature names around the real item text.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| Ally traits | `actor.system.traits.value` Array on the source and `actor.traits` a Set live (`allyMatchesBuffFilter` reads both) | Array | `combat-leaves-2.mjs` ~1166 |
| Fly Speed (new filter) | the creature's movement speeds, read through `moverSpeedsOf(actor).fly` (`combat-leaves-2.mjs` uses it for `.land`): a number, absent without the Speed | `system.attributes.speed.otherSpeeds` Array of `{ type, value }` | read both in the fixtures; confirm with one read-only live query by the ops-verifier if the worker doubts it |
| Conditions | `actor.conditions` (the `notDeafened` filter returns false when it is unreadable) | absent | `allyMatchesBuffFilter` |
| Check target DC | `actor.saves.will.dc.value` | n/a | `checkAbilityCandidates` (`combat-leaves-4.mjs` ~2872) |
| `item.system.frequency` | `{ value, max, per }`, `value` derived live | may lack `value` | `checkAbilityCandidates` |
| Troop segments | separate tokens sharing the base actor id; a `one` row whose effect lands on the target excludes a troop (#3491, `effectOnTarget: true`) | n/a | #3491 |

At least one fixture per ability uses the live shape alongside the compendium shape.

## Review Focus

- A deafened kobold ally is not buffed by Bark Orders (auditory); a non-kobold ally is not; the Sootscale itself is not (`includeSelf: false`) (Task 1).
- Flight Commander: the Munagola itself is always included, even if the filter would fail it; an unholy ally with no fly Speed is excluded; a non-unholy ally with a fly Speed is included in the offer and the effect's own predicate keeps the bonus off it (Task 1).
- Witty Repartee: the ally row never targets the Kaztili itself; the ally row grants +1 and the foe row -1 with no prompt (the choice pre-answered); a failed check does nothing; the once-per-round frequency stays on the item (Task 2).
- Two rows of one item do not collide: the table validates, `checkEntryFor` still returns a row, and the vocabulary offers both an ally and a foe candidate without one hiding the other (Task 2).
- The ratchet: `offeredCount` 241 to 243, Witty Repartee in `handledElsewhere` (not counted), and no other row of the golden changes (Task 3).

## File Structure

- Modify `scripts/npc-ally-area-table.mjs` (`filterProblems`, ~70-118; the error list line ~118): the `hasFlySpeed` filter.
- Modify `scripts/combat-leaves-2.mjs` (`allyMatchesBuffFilter` ~1163): the `hasFlySpeed` branch.
- Modify `data/npc-ally-area-effects.json` and `data/schema/npc-ally-area-effects.schema.json`: two rows and the filter in the schema.
- Modify `scripts/npc-check-abilities.mjs`: `side` validation, the pin rule, `checkEntriesFor`, `legalCheckTargets` unchanged; `data/npc-check-abilities.json` and `data/schema/npc-check-abilities.schema.json`: two rows and `side`.
- Modify `scripts/combat-leaves-4.mjs` (`checkAbilityCandidates` ~2842-2890): iterate every entry of the item; the ally row reads allies.
- Modify `scripts/combat-self-and-casts.mjs` (~1705): the executor finds the live candidate by `entryKey` as well.
- Modify `tools/npc-self-audit.mjs` (groups A, D, L; `SCREEN_ABILITY_TICKETS` ~216), `tests/npc-self-parse-coverage.test.mjs`, `tests/fixtures/npc-self-ability-audit.json` (regenerated).
- Tests: `tests/npc-ally-area-has-fly-speed.test.mjs`, `tests/npc-check-side.test.mjs`, `tests/npc-unmodeled-target-remainder.test.mjs`.

## Task 1: Bark Orders and Flight Commander of Dis (ally-area rows)

**Files:** `scripts/npc-ally-area-table.mjs`, `scripts/combat-leaves-2.mjs`, `data/npc-ally-area-effects.json`, its schema, `tests/npc-ally-area-has-fly-speed.test.mjs`.

**Interfaces:**
- Produces: filter `{ "type": "hasFlySpeed" }` (no other fields) accepted by `validateAllyAreaTable` and the schema; `allyMatchesBuffFilter({ type: "hasFlySpeed" }, allyActor, actor)` is true when `moverSpeedsOf(allyActor).fly > 0`; unreadable speeds are false. The filter applies to allies; with `includeSelf: true` the acting creature is always included.
- Two rows (key, name, `descriptionHash`, cost 1, `reviewer` text, `fixture`): **Bark Orders** (Chief Sootscale): `distanceFeet` 30, `includeSelf` false, filters `ancestryOrTrait` `kobold` and `notDeafened`, `effectUuid` the Bark Orders effect, expiry the next turn start. **Flight Commander of Dis** (Munagola): `distanceFeet` 30, `includeSelf` true, filters `ancestryOrTrait` `unholy`, `notDeafened`, `hasFlySpeed`, its effect.

- [ ] **Step 1: Write the failing tests** (live-shape and compendium-shape actors): the filter validates and its absence of extra fields; `hasFlySpeed` true for a creature with a fly Speed, false without, false when speeds are unreadable; the Bark Orders row offers a kobold ally, declines a deaf kobold, a non-kobold and (by `includeSelf: false`) the Sootscale; the Flight Commander row includes the Munagola itself with no fly-Speed match required, an unholy ally with a fly Speed, and declines an unholy ally with none and a deaf one; a real-text fixture of each item hashes to its row's `descriptionHash` (so a changed text disables it).
- [ ] **Step 2: Run to see them fail**: `npx vitest run tests/npc-ally-area-has-fly-speed.test.mjs`
- [ ] **Step 3: Add the filter** to `filterProblems` (and its error list), `allyMatchesBuffFilter` and the schema; add the two rows with hashes computed from the pack text.
- [ ] **Step 4: Run** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-ally-area-has-fly-speed.test.mjs tests/npc-ally-area-table.test.mjs $(grep -ln "npc-ally-area" tests/*.test.mjs | tr '\n' ' ')` Expected PASS (the existing rows are unchanged).
- [ ] **Step 5: Commit** `feat(#4549): Bark Orders and Flight Commander of Dis as ally-area rows`.

## Task 2: Witty Repartee (check-vs-DC rows with a side)

**Files:** `scripts/npc-check-abilities.mjs`, `scripts/combat-leaves-4.mjs`, `scripts/combat-self-and-casts.mjs`, `data/npc-check-abilities.json`, its schema, `tests/npc-check-side.test.mjs`.

**Interfaces:**
- Produces: an optional entry field `side: "foe" | "ally"` (default `foe`) valid only on `targets.mode` `one` or `two`; `validateCheckTable` accepts two entries with the same `name` and `descriptionHash` when their `side` differs (the pin key becomes `name|hash|side`; `key` stays unique); `checkEntriesFor(item, table): entry[]` (every row matching name and hash, ally rows first); `checkEntryFor` is unchanged (the first match), so the audit and gate printouts that only test presence keep working.
- Produces: `checkAbilityCandidates` loops over `checkEntriesFor`; a row with `side: "ally"` draws its targets from the caster's allies (`combatantAllies`, never the caster), reading the same line of sight, hearing, range and DC facts as a foe; each candidate carries its entry (`found.entry.key` is its `entryKey` on the vocabulary entry) and the executor (`combat-self-and-casts.mjs` ~1705) picks the live candidate whose `entry.key` equals `candidate.entryKey` when one is given.
- Two rows: `check-vs-dc|witty-repartee-ally` and `check-vs-dc|witty-repartee-foe`: cost 1, `check` `{ kind: "skill", skill: "performance", dc: "will" }`, `targets` `{ mode: "one", rangeFeet: 30, hear: true }`, `effectOnTarget: true`, `extraTraits` `["auditory", "emotion", "mental"]`, outcomes `criticalSuccess` and `success` each a `grantEffect` of the Witty Repartee effect with `preset: { flag: "wittyRepartee", value: 1 }` (ally) or `-1` (foe); failure and critical failure do nothing. No `immunity` block (the once-per-round frequency stays on the item; the text names no immunity window).

- [ ] **Step 1: Write the failing tests:** `side` validation (bad value, `self` mode, area mode); the two-row table validates and a third same-pin same-side row is a duplicate; `checkEntriesFor` returns both rows and `checkEntryFor` the first; the existing 13 rows load and offer exactly as before (a sample pinned); with an ally 20 ft away and a foe 20 ft away both candidates are offered; the ally row never offers the Kaztili itself; a foe at 40 ft, a deafened ally, a creature out of line of sight are declined; a successful check grants the effect with the preset (`rulesSelections.wittyRepartee` is 1 on the ally, -1 on the foe) and opens no prompt; a failed check grants nothing; a troop segment is not a legal target (`effectOnTarget`).
- [ ] **Step 2: Run to see them fail**: `npx vitest run tests/npc-check-side.test.mjs`
- [ ] **Step 3: Implement** `side`, the relaxed pin rule, `checkEntriesFor`, the candidate loop with the ally branch, the `entryKey` carry and the executor match; add the two rows (hash from the pack text) and the schema fields.
- [ ] **Step 4: Run** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-check-side.test.mjs $(grep -ln "npc-check-abilities\|checkAbilityCandidates" tests/*.test.mjs | tr '\n' ' ')` Expected PASS.
- [ ] **Step 5: Commit** `feat(#4549): Witty Repartee as an ally row and a foe row`.

## Task 3: Change Shape, the audit and the ratchet

**Files:** `tools/npc-self-audit.mjs`, `tests/npc-self-parse-coverage.test.mjs`, `tests/fixtures/npc-self-ability-audit.json`, `tests/npc-unmodeled-target-remainder.test.mjs`.

- [ ] **Step 1: Record Change Shape.** In `SCREEN_ABILITY_TICKETS` (`tools/npc-self-audit.mjs` ~216) replace `"Change Shape": 1743` with `{ neverOffered: <reason> }`: the Sublime Breath's text is an appearance change plus a benefit to a single observer chosen when it is first observed; the module has no model of being observed, of choosing a single observer or of appearances, and offering the change alone breaks whole-or-nothing. Remove group `L`.
- [ ] **Step 2: Update the groups.** Groups `A` (Bark Orders, Flight Commander of Dis) and `D` (Witty Repartee) leave `UNMODELED_TARGET_GROUPS` (their abilities are now offered or handled elsewhere), so the object is empty; the comments name #4549.
- [ ] **Step 3: Write the failing test** (`tests/npc-unmodeled-target-remainder.test.mjs`): in the golden, Chief Sootscale's Bark Orders and the Munagola's Flight Commander of Dis rows have `family: "allyEffectArea"`; the Kaztili's Witty Repartee row is `handledElsewhere` with handler `checkVsDc`; Sublime Breath's Change Shape row stays `unmodeledTarget` and `abilityTickets["Change Shape"].neverOffered` is a string naming "observer"; Hold Sergeant's Bark Orders row is unchanged.
- [ ] **Step 4: Regenerate and confirm the count.** Run `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs` and read the new golden's `offeredCount`. Expected: 243 (+2: the two ally-area rows; Witty Repartee has no `family`, so it does not count, as Sanguine Rain did in #1965), `familyCounts.allyEffectArea` 30 (from 28), and `shapeCounts.unmodeledTarget` three fewer than before (Bark Orders, Flight Commander, Witty Repartee). If the count differs, stop and report the actual rows that moved; do not force 243. Review the golden diff row by row: only these four rows and the counts change.
- [ ] **Step 5: Update the ratchet and the coverage test.** `MIN_OFFERED_COUNT` 241 to 243 with a "#4549: +2 (Bark Orders, Flight Commander of Dis; ally-area rows)" note. Update the assertions that named the old groups: the unmodeledTarget ability count (~267), `all` length and the group sizes (~289-292, now 0 and `[]`), the "new in 8.7.2" owner map (~359: Flight Commander, Witty Repartee and Change Shape), and the "offered Bark Orders" test (~384: Sootscale's row is now offered too).
- [ ] **Step 6: Run** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-unmodeled-target-remainder.test.mjs tests/npc-self-audit.test.mjs tests/npc-never-offered-requirements.test.mjs tests/npc-never-offered-3042.test.mjs tests/npc-own-offer-families-scan.test.mjs $(grep -ln readdirSync tests/*.test.mjs)` Expected PASS.
- [ ] **Step 7: Commit** `test(#4549): record Change Shape and ratchet the offered count to 243`.

## Gate

- **Deployment impact:** `data/` and `scripts/` are installed module code: the release job assigns a version. No restart.
- **Architecture impact:** none expected (no import added or removed: a filter branch, a table field, a loop). Confirm after Task 2 with `update-architecture-docs`; edit `docs/architecture.md` only if its prose names the changed table fields.
- **Live check (ops-verifier, "zz scratch scope", with `noRewards` and `holdAi`):** a scratch Sootscale with a kobold ally and a non-kobold: `explainNpcAbilityGates` and `runCandidate` offer Bark Orders and only the kobold gains the effect; a scratch Kaztili with an ally and a foe at 20 ft: both Witty Repartee candidates are listed (`runCandidate` lists them) and each grants its effect with no prompt. Live-world work, not the worker's.

## Self-review

- Spec coverage: Bark Orders row and Flight Commander row with `hasFlySpeed` (Task 1); Witty Repartee as two check rows with `side` and pre-answered choices (Task 2); Change Shape recorded (Task 3 Step 1); counts, groups and golden (Task 3); tests first with live shapes (all tasks); the "confirm +2 by running the audit" request is Task 3 Step 4, with a stop rule.
- Departures: (1) the check table's uniqueness rule is relaxed (same name and hash allowed when `side` differs) and `checkEntriesFor` is added, because the spec's two rows for one item would otherwise be rejected as duplicates; (2) the pre-answered choice uses the table's existing `preset { flag, value }` outcome field (as Remember, You're Under Oath does), not a new route; (3) a candidate carries `entryKey` so the executor can tell the two rows apart.
- The golden today (read before writing): one `unmodeledTarget` row each for Bark Orders (Chief Sootscale), Flight Commander of Dis (Munagola) and Witty Repartee (Kaztili); Change Shape has a Greater Barghest row (`handledElsewhere`, prose) and the Sublime Breath row; `offeredCount` is 241 and equals `MIN_OFFERED_COUNT`, so +2 is the expected arithmetic; the audit run in Task 3 is the proof.
- Type consistency: `hasFlySpeed`, `side`, `checkEntriesFor`, `entryKey` are named identically across tasks.
