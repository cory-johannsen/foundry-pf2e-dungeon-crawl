# Basic-Save Bursts with a Rider or an Unparsed Sentence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fourteen basic-save burst texts (Black Water Breath x4, Crystal Burst x3, Steel Lightning Breath x4, Longbow Barrage, Storm of Daggers, Sharpened Advance) run as reviewed `basicBurst` rows with their riders: the recharge, the extinguish GM note, a hidden-from-target precision line, a range bonus when above the target, and a Stride toward the burst centre; Take Root and Acid Rain stay GM cards.

**Architecture:** Extend the #3481 family (`scripts/npc-basic-burst.mjs` validation and pure helpers, `scripts/npc-basic-burst-execute.mjs` offer and execution, `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`) with five optional row fields: `recharge`, `gmNote`, damage lines with `precision`/`when`, `rangeBonus` and `after.move`. The collaborators arrive through `BASIC_BURST_CORE`; no new module is needed, so `dungeon-combat.mjs` gets one edited line.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-basic-burst-riders-design.md` (Refs #3647, #3481, #3649).

**Depends on:** nothing unmerged: #3481's family (PR #3596) and the `abilityRecharge` store, the detection matrix and `strideByPosture` are on `main`.

## Global Constraints

- **Texts (pf2e 8.7.2; read each from the pack, never memory):** recharge "can't use X again for 1d4 rounds" (Black Water Breath, Crystal Burst, Steel Lightning Breath, 11 texts); extinguish "All non-magical fire in the radius is extinguished." (Black Water Breath's 4 texts); "If the scouts are Hidden or undetected, this deals an additional 2d6 precision damage." (Longbow Barrage, Woodland Scouts); "The range increases by 15 feet if the charau-ka are above their targets." (Storm of Daggers, Charau-ka Shrieker Crew); "then the troop either Steps or Strides up to 15 feet toward the area they attacked" (Sharpened Advance, Xulgath Ravening). **Not covered:** Take Root (Lomori Sprout; needs the Immobilized-until-Escape outcome of #3649 and timed difficult terrain) and Acid Rain (Dezullon Thicket; needs an amnesia venom affliction row): both stay "not covered" in the audit with their reason and the table has no row for them.
- **Row fields (all optional, closed set; `noExtra` rejects any other key):**
  - `recharge: { dice: "1d4" }` (one `NdM` term). On use the executor rolls the dice and writes the rounds into the `abilityRecharge` store through `core.setAbilityRecharge(combat, combatantId, slug, formula)` (the `change-characters.mjs` precedent); the offer returns nothing while `core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item))` is false.
  - `gmNote: "extinguishFire"` (a closed list of one). The use posts a GM-only whisper naming the burst's radius and its centre; damage, save and recharge are automated, the GM extinguishes the fire (the module has no magical versus non-magical fire model). Recorded in the row's reviewer note.
  - a damage line `{ formula: "2d6", type?, precision: true, when: "userHiddenFromTarget" }`: allowed only as a non-first line (damage[0] still hits every target), exempt from the `onlyTraits` rule; applied per target when the user's detection state toward that target (`stateFor(combat.getFlag(MODULE_ID, "detection"), targetId?...)`: see Task 1 for the key order) is hidden, undetected or unnoticed. Its type is the attack's (the first damage line's type); it is rolled once for the ability and applied to each qualifying target through the same basic-save scaling (one roll inside the one basic-save outcome).
  - `rangeBonus: { feet: 15, when: "userAbove" }`: the offer's range is `rangeFeet + 15` when the user's token elevation is above the chosen target's, read at offer time and again at execution.
  - `after: { move: { feet: 15, toward: "burstCenter" } }`: after the burst resolves the troop Strides up to 15 ft toward the burst centre through `core.strideByPosture` (`approach`, `suppressReactions: true`), even when the burst hit nothing (a Step is a 5-ft Stride, so "Steps or Strides up to 15 feet" is one Stride of up to 15 ft).
- **No new immunity or frequency fields.** Cost, area-damage option and DC bonus are as #3481 (the item's own, `areaDamageOptionsFor`, `inlineDcBonus`). A changed pack text (its `descriptionHash`) disables the row.
- `dungeon-combat.mjs` is frozen (#2388): the one edit is adding the new collaborators to the `BASIC_BURST_CORE` object literal (line ~14390). Source-pin tests `readFileSync` it: run them after. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| recharge store | combat flag `abilityRecharge` `{ [combatantId]: { [slug]: { availableAtRound } } }`; `isAbilityRecharged` true once `combat.round >= availableAtRound` | n/a | combat-leaves-2.mjs:452 |
| detection | combat flag `detection` matrix `{ [sneakerId]: { [hostileId]: state } }`; `stateFor(matrix, sneakerId, hostileId)` defaults to observed | n/a | stealth-detection.mjs:99 |
| elevation | `token.elevation` a number (feet) on the token document | n/a | flyer-fall.mjs elevationOf |
| troop tokens | `troopTokens(combatant)`, `troopSegments(actor)` | n/a | troop-segments.mjs |
| burst placement | `core.computeAreaPlacements` placements `{ centerType, centerId, affected[], affectedAllies[] }` | n/a | npc-basic-burst-execute.mjs:61 |
| stride | `core.strideByPosture(combat, mover, posture, foe, { mode: "land", maxSquares, suppressReactions })` resolves a status string | n/a | npc-step.mjs:36 |
| row | `{ name, descriptionHash, rangeFeet, burst[], save, damage[] }` plus the five new optional fields | the item description HTML | npc-basic-burst.mjs |

## Review Focus

- After a use the recharging ability is not offered; it returns after the rolled rounds and a re-use before then is impossible.
- The extinguish whisper goes to the GM only, with the radius and centre; no public line claims fire was extinguished.
- The 2d6 precision applies only to targets the scouts are hidden/undetected/unnoticed from, rolled once, scaled by each target's own degree (half on a success, none on a critical success), never to an observed target.
- The range is 45 ft only when the crew's elevation is above the chosen target's; equal or below keeps 30 ft; an unreadable elevation keeps the base range.
- The Stride after the burst moves the troop toward the centre by at most 15 ft, also when the burst hit nothing; a blocked Stride reports and does not fail the burst.
- A changed pack text disables the row; Take Root and Acid Rain stay cards (no row, audit says "not covered" with the reason).
- Every existing row (Sacred Salvo and the rest) behaves exactly as before: the five fields default to absent.

## File Structure

- Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (one line), `data/npc-basic-burst-saves.json`, `data/schema/npc-basic-burst-saves.schema.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`.
- Create `tests/npc-basic-burst-riders.test.mjs`; extend `tests/npc-basic-burst*.test.mjs` and `tests/audit-basic-burst-saves.test.mjs`.

---

### Task 1: Live reads

**Files:** none (read-only; the results are a ticket comment and a PR-body note).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): (a) on a live Woodland Scouts troop, what the `detection` combat flag holds when an NPC is the one hidden from a player character: whether the matrix is keyed by the NPC as sneaker or only by party sneakers, and the argument order `stateFor(matrix, sneakerId, hostileId)` needs for "the scouts hidden from this target"; if the matrix never records an NPC as hidden, record that the precision line then never applies (correct and safe, "never guessed") and keep the field; (b) `token.elevation` on a Shrieker Crew token and on a target token (Number, document or object); (c) that `setAbilityRecharge(combat, id, slug, "1d4")` writes the `availableAtRound` for a troop combatant (one combatant per troop, #2530); (d) that `strideByPosture` can be given a burst centre as its `foe` (a token-shaped `{x, y, width, height}`), else the plan's Task 3 passes the centre creature's combatant (the burst is creature-centred).

### Task 2: The five row fields

**Files:** Modify `scripts/npc-basic-burst.mjs`, `data/schema/npc-basic-burst-saves.schema.json`, `tests/fixtures/npc-basic-burst-slice.json`; Test `tests/npc-basic-burst-riders.test.mjs`.

**Interfaces:**
- Produces: validation for `recharge`, `gmNote`, `rangeBonus`, `after.move` and the `precision`/`when` damage line (all unknown keys rejected); `rechargeFormulaOf(row): string | null`; `rangeFeetFor(row, { userElevation, targetElevation }): number` (base, or base plus the bonus when both are finite and the user's is greater); `damageLinesFor(row, targetActor, { hiddenFromTarget = false })` (a precision line only when `hiddenFromTarget`; existing callers unchanged); `GM_NOTES = ["extinguishFire"]`.

- [ ] **Step 1: Write the failing tests:** `validateBasicBurstTable` accepts a row with each new field and rejects: `recharge.dice` not `NdM`, an unknown `gmNote`, `rangeBonus.when` other than `userAbove`, `after.move.toward` other than `burstCenter`, `after.move.feet` not a multiple of 5, a precision line as `damage[0]`, a precision line without `when`, `when` on a non-precision line, an unknown key; `rangeFeetFor` 30 with equal or lower or unreadable elevations and 45 above; `damageLinesFor` omits the precision line unless `hiddenFromTarget`, includes it with the first line's type when it is; every existing shipped row still validates unchanged (the shipped table's problems list is empty).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-basic-burst-riders.test.mjs tests/npc-basic-burst.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validation and helpers in `npc-basic-burst.mjs` (extend `rowProblems`' `noExtra` allow-lists and the damage-line rules) and the schema file.
- [ ] **Step 4: Run to verify pass:** the same files and `tests/npc-basic-burst-schema.test.mjs` (if present). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3647): basic-burst rows take recharge, gmNote, precision, rangeBonus and after.move"`.

### Task 3: The executor

**Files:** Modify `scripts/npc-basic-burst-execute.mjs`, `scripts/dungeon-combat.mjs` (the `BASIC_BURST_CORE` line only); Test extend `tests/npc-basic-burst-riders.test.mjs`, `tests/npc-basic-burst-execute.test.mjs`.

**Interfaces:**
- Consumes: Task 2's helpers; `core.isAbilityRecharged`, `core.setAbilityRecharge`, `core.whisperGmContent`, `core.detectionStateFor(combat, userCombatant, targetCombatant)` (a small wrapper over `stateFor` using the order Task 1 fixes), `core.strideByPosture`, `core.elevationOf`.
- Produces: the offer gated on recharge and extended by the range bonus; the execution that rolls the recharge, applies the precision line per qualifying target, whispers the GM note, and Strides after.

- [ ] **Step 1: Write the failing tests** (unlinked Sea Dragon (Young), Woodland Scouts troop and Shrieker Crew built from the real pack items; `core` spies; rows from the real descriptions' hashes): a recharge row is not offered after use and is offered again at `combat.round` equal to the stored `availableAtRound`; the recharge formula is rolled and written once per use; the extinguish whisper goes to `core.whisperGmContent` only, with radius and centre; the 2d6 precision rolls once and applies only to a target the scouts are hidden/undetected/unnoticed from (observed gets no precision line; a critical success gets none; a success gets half); the range is 45 only when the crew's elevation is above the chosen target's, tested at the offer and at execution; the Stride runs after the burst, toward the centre, at most 15 ft (3 squares at 5 ft), and also when no creature is damaged; a blocked Stride adds a note and still reports `performed: true`; a changed pack text disables the row; `Take Root` and `Acid Rain` (real items) match no row.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-basic-burst-riders.test.mjs tests/npc-basic-burst-execute.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** in `npc-basic-burst-execute.mjs`: the recharge gate in `basicBurstEntries` (before placements); the range in `placementsFor` via `rangeFeetFor`; in `executeBasicBurst` the precision roll (one `DamageRoll`, keyed in `rolls`, applied only to targets whose detection state qualifies), the GM note after the lines, the recharge write after a performed use, the after-move last; add the five collaborators to `BASIC_BURST_CORE` in `dungeon-combat.mjs:14390` (`isAbilityRecharged`, `setAbilityRecharge`, `whisperGmContent`, `strideByPosture`, and a `detectionStateFor` / `elevationOf` pair already exported elsewhere or defined in a leaf, not in `dungeon-combat.mjs`).
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-basic-burst*.test.mjs`, `tests/change-characters*.test.mjs`, the `dungeon-combat.mjs` source-pin tests (`grep -ln "dungeon-combat.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3647): the basic-burst executor runs its riders"`.

### Task 4: The rows, the audit, docs and the live check

**Files:** Modify `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md`; Test `tests/audit-basic-burst-saves.test.mjs`, extend `tests/npc-basic-burst-riders.test.mjs`.

- [ ] **Step 1: Write the failing tests:** the audit marks the 14 texts covered (and no other text newly covered), Take Root and Acid Rain "not covered" with their reasons ("Immobilized until Escape and a timed difficult-terrain area", "amnesia venom has no affliction row"); every shipped row's `descriptionHash` equals `descriptionHash` of the real pack item of that name (fixture slice); the table validates with no problems and no duplicate `name|descriptionHash`.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/audit-basic-burst-saves.test.mjs tests/npc-basic-burst-riders.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the audit's parsing of the five rider sentences (`recharge`, `extinguish`, `hidden precision`, `range increase when above`, `then Steps or Strides toward`) so those texts classify covered; write the 14 rows with hashes computed from the pack items by a throwaway script using `npc-prose-table.mjs descriptionHash` (never typed), each with a `reviewer` line citing the pack text and this plan; add the real items to the slice fixture.
- [ ] **Step 4: Run to verify pass:** the two files plus `tests/npc-basic-burst*.test.mjs` and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: no new file; extend the #3481 paragraph of `docs/architecture.md` (the executor now imports nothing new; the core carries the new collaborators) and `GROUPS` only if an import changed; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Sea Dragon (Young) uses Black Water Breath: damage and save apply, the ability is not offered next round and returns after the rolled rounds, the GM gets the extinguish whisper; a Woodland Scouts troop hidden from one of two targets deals the 2d6 precision to that target only; a Shrieker Crew above its target is offered Storm of Daggers at 45 ft and not when level; a Xulgath Ravening troop Strides toward the centre after Sharpened Advance.
- [ ] **Step 7: Commit** `git commit -m "feat(#3647): the 14 basic-burst rider rows and their audit"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 4 Step 6); the ticket goes to `verification`. After merge, when the dispatcher says: File requests to the reporter for the timed difficult-terrain area and the amnesia venom affliction row.

## Self-review

- Spec coverage: recharge (11 texts), extinguish (4), hidden precision (1), range bonus (1), move after (1) = 14 texts (Tasks 2-4); Take Root and Acid Rain left as cards with reasons (Task 4); rows hash-pinned and the audit updated (Task 4); the live reads first (Task 1); the six spec tests (Tasks 3-4).
- Found beyond the spec: the detection matrix is keyed by a sneaker (party members) so an NPC troop may never be recorded as hidden; Task 1 reads it and the precision line then simply never applies (never guessed); `BASIC_BURST_CORE` lacks the recharge, whisper, stride and detection collaborators, so the one `dungeon-combat.mjs` line is needed; the spec's "Steps or Strides up to 15 feet" is one Stride (a Step is a 5-ft Stride).
- Left to code reads at implementation: the Task 1 results (key order, elevation shape, centre as `foe`), the 14 rows' exact `rangeFeet`/DC/burst values (read from each pack item), and the audit's sentence matchers.
- Types: `recharge`, `gmNote`, `precision`, `when`, `rangeBonus`, `after.move`, `rangeFeetFor`, `damageLinesFor`, `rechargeFormulaOf`, `GM_NOTES` are named the same in every task.
