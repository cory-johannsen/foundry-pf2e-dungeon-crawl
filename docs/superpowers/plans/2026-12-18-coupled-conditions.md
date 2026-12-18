# Coupled and Trait-Conditional Conditions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seven abilities (17 exact texts) whose conditions last "as long as" another condition, start "once another condition ends", or apply only to creatures with a trait are offered to the AI and resolved as the text says.

**Architecture:** Reuse, do not rebuild. #915's engine (`applyNpcAbilityDegree`, `dungeon-combat.mjs` ~15374) already reads `durationSeconds: "while:<condition>"` and records a #933 `whileCondition` expiry (`whileConditionEnded`, `combat-primitives.mjs` ~2890; the parser already emits that string, `npc-ability-parse.mjs` ~272). What is missing is only the reviewed table's vocabulary for it. This plan adds a new reviewed table (`data/npc-coupled-conditions.json`) with the same degree shape as the #1613 save overrides plus three optional fields on a condition: `while` (the governing condition slug), `requiresTrait` / `excludesTrait` (a target trait test) and, on a degree, `after` (a delayed rider that fires when a named tracked condition ends). A pure module (`scripts/npc-coupled-conditions.mjs`) validates and matches it and turns an entry into the descriptor the parser path already consumes; Frighten's visibility toggle is a small separate module (`scripts/poltergeist-visibility.mjs`) that follows the go-dark precedent (`go-dark-reveal.mjs`). `dungeon-combat.mjs` gets only call-through lines (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-coupled-conditions-design.md`. Refs #2390, #1613.

## Global Constraints

- **Entries (17 texts; hashes computed from the real pf2e 8.7.2 items with `descriptionHash`; one per distinct text):**

| Ability | Carried by | Hash | DC | Notes |
|---|---|---|---|---|
| Piercing Shriek | Bruorsivi Mandragora | `004649907bd38d` | Will 23 | |
| Piercing Shriek | Wraithvine Offshoot | `043fa381fd9c45` | Will 25 | extra (not in the spec) |
| Piercing Shriek | Mandragora Swarm | `0558e5e84998b4` | Will 40 | |
| Piercing Shriek | Lesser Bruorsivi Mandragora | `13413991591252` | Will 20 | |
| Piercing Shriek | Germinated Mandragora | `17c3da4f372356` | Will 23 | |
| Piercing Shriek | Mandragora | `1ee9b2cb1ab990` | Will 23 | |
| Regal Shriek | Griffon, Mythic Griffon | `14d55575bfbccf` | Will 20 | |
| Regal Shriek | Alce | `1cdfbc8e79be67` | Will 20 | |
| Sickening Display | Vlorian Cythnigot | `0cc0be59c89ebc` | Will 20 | |
| Sickening Display | Cythnigot | `18b58a5c744147` | Will 17 | |
| Trumpet Blast | Trumpet Archon | `191901136349ca` | Fortitude 34 | the Oppali's Trumpet Blast (`145016bf1b411e`, area damage) is out |
| Frighten | Pathfinder Sentinel, Erissa, Poltergeist | `00beca5b0e1072` | Will 21 | |
| Frighten | Poltergeist (Holy Hand) | `04ef373f2f8b4e` | Will 21 | |
| Frighten | Watchtower Poltergeist | `10390c5045d674` | Will 33 | |
| Frighten | Saggorak Poltergeist | `17afd51d7381ae` | Will 33 | |
| Fascinating Display | Shoggti | `104026f53b4df9` | Will 25 | |
| Radiant Wings | Quetz Coatl | `0c516c149df1d3` | Will 29 | |

  Two Piercing Shriek rows (Wraithvine Offshoot, and the Bruorsivi at DC 23 beside the Lesser Bruorsivi at DC 20) are extra against the spec's four; that is 17 rows against the spec's 15. A changed description drops only its row.
- **Outcomes, quoted from the pack text:**
  - *Piercing Shriek* (once per day, each non-mandragora creature within 30 feet): critical success unaffected; success Sickened 1; failure Sickened 2; critical failure Sickened 2 and Slowed 1 (`while: sickened`). "As long as the creature remains sickened, this slowed condition value can't be reduced below 1": the floor is a **GM note**.
  - *Regal Shriek* (60-foot emanation, every creature): regardless of result, immune to all griffons' Regal Shrieks for 10 minutes; critical success unaffected; success Frightened 1; failure Frightened 2 and **animals** Slowed 1 while Frightened; critical failure Frightened 3 and animals Paralyzed while Frightened.
  - *Sickening Display* (10-foot emanation): once a creature attempts the save it is immune to further Sickening Displays for 1 minute; critical success unaffected; success Off-Guard until its next turn; failure Sickened 1 and Off-Guard while Sickened; critical failure Sickened 2 and Off-Guard while Sickened.
  - *Trumpet Blast* (Trumpet Archon, 100-foot emanation, non-archons): immune for 10 minutes; critical success unaffected; success Off-Guard; failure Stunned 1 and Off-Guard while Stunned; critical failure Paralyzed for 1 round.
  - *Frighten* (requires the poltergeist is Invisible; each creature within 30 feet): failure Frightened 2; critical failure Frightened 2 and Fleeing for as long as it is Frightened; success: immune for 1 minute; the poltergeist becomes visible for the use and invisible again at the start of its next turn.
  - *Fascinating Display* (Shoggti, 30-foot emanation): immune to further Fascinating Displays for 1 minute after the save; critical success unaffected; success Sickened 1; failure Fascinated for 1 minute and Sickened 1 once the fascination ends; critical failure Fascinated for 1 minute, cannot use reactions while Fascinated, and Sickened 2 once the fascination ends.
  - *Radiant Wings* (each enemy in a 30-foot emanation): critical success unaffected and immune for 24 hours; success Dazzled for 1 round; failure Dazzled for 1 minute; critical failure as failure and, if the creature is **unholy**, also Stunned 3.
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). "Refs #2390, stays open"; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item description HTML | hash per row; `system.actions.value`, `system.frequency` `{ max, per, value }`, `system.traits.value` Array, read in Task 1 Step 1 for all 17 |
| target traits | n/a | `actor.traits` is a **Set** on the prepared actor (`itemHasTrait` helper reads Set or Array, `combat-primitives.mjs` ~2924); `system.traits.value` is the Array on source data. Task 1 Step 1 prints both for a live animal, a mandragora, an archon and an unholy creature |
| tracked expiry | n/a | `recordNpcAbilityExpiry` entries `{ targetId, conditionSlug, expiry: { whileCondition }, expiresAtWorldTime, source }` (live: `combat.getFlag(MODULE_ID, ...)`; read in Task 1 Step 1) |
| conditions | n/a | `actor.conditions` iterates condition items with `.slug` and `.value`; `actor.getCondition(slug)?.value` is a number |
| invisible | n/a | the go-dark precedent: a roll option `go-dark` toggles a derived Invisible; Task 4 Step 1 reads how Frighten's carriers get Invisible live (they carry the condition as an innate effect or a toggle) before choosing the toggle |

Type branches: the four degrees; a target that has or lacks the trait; the governing condition removed early; Fascinated ending by expiry versus removal; a poltergeist that is or is not Invisible.

## Review Focus

- A coupled condition ends when its governing condition ends, including when that condition is removed early (Task 2).
- A trait-conditional condition applies only to a matching creature: Slowed to animals, Paralyzed to animals, Stunned 3 to an unholy creature, and no effect from Piercing Shriek or Trumpet Blast on mandragoras or archons (Task 2).
- Fascinating Display's Sickened arrives when the fascination ends (by expiry or removal) and not before; a success gives Sickened 1 at once (Task 3).
- Frighten is offered only while the poltergeist is Invisible; it is visible for the use and Invisible again at the start of its next turn (Task 4).
- The stated immunities are recorded whatever the result where the text says so (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's wiring test drives the real vocabulary builder, dispatch and executor with a Mandragora, a Griffon, a Shoggti and a Poltergeist against fixture victims; it must **fail** while the table or executor is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** making Slowed unconditional on Regal Shriek (Task 2, animal test); applying the delayed Sickened at once (Task 3); ending a coupled condition when the governing one persists (Task 2); offering Frighten while visible (Task 4); swapping two hashes (Task 1, pin test).

---

### Task 1: The table, matcher and entry-to-descriptor step

**Files:**
- Create: `data/npc-coupled-conditions.json` (17 rows: `key: "coupled|<ability-slug>|<creature>-<hash4>"`, `name`, `descriptionHash`, `save { stat, dc }`, `shape?`, `targetFilter?`, `immuneSeconds`, `requiresPoltergeistInvisible?`, `degrees` per the outcomes above, each condition `{ slug, value, durationSeconds, while?, requiresTrait?, excludesTrait? }` and each degree optionally `after: [{ whenEnds: "fascinated", slug, value }]` and `gmNote`, `reviewer`, `fixture { name, descriptionHash }`), `data/schema/npc-coupled-conditions.schema.json`, `scripts/npc-coupled-conditions.mjs` (`validateCoupledTable`, `loadCoupledTable`, `getCoupledTable`, `setCoupledTable`, `coupledEntryFor(item)`, `degreeFor(entry, degree, target) -> { conditions, after, gmNote }` which resolves `while`, drops conditions the target's traits do not match)
- Test: `tests/npc-coupled-conditions.test.mjs` (new)

**Interfaces:**
- Produces: `degreeFor` returns the existing descriptor shape (`conditions: [{ slug, value, durationSeconds }]` where a `while` becomes `durationSeconds: "while:<slug>"`), plus `after` and `gmNote`.

- [ ] **Step 1 (live gate, worker, read-only):** read all 17 items from the world; print each hash against the table, `system.actions.value`, `system.frequency` and traits; print `actor.traits` (a Set) and `system.traits.value` for an animal, a mandragora, an archon and an unholy creature; read one tracked expiry entry. Record on the ticket.
- [ ] **Step 2: Write the failing tests:** every row loads without problems and its fixture equals its entry; a changed text drops only its row; `degreeFor` returns the listed conditions per degree; a condition with `requiresTrait: "animal"` is absent for a non-animal (Set-shaped traits in at least one fixture, Array-shaped in another); `excludesTrait: "mandragora"` drops the row's whole effect for a mandragora. Run `npx vitest run tests/npc-coupled-conditions.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2390): the coupled-conditions table`.

---

### Task 2: Offer and apply, with "while" riders and immunities

**Files:**
- Create: `scripts/npc-coupled-execute.mjs` (`executeCoupled(ctx, deps)`: per target a legality check (immunity window, trait exclusion), the save through `deps.rollSave`, the degree's conditions through `deps.applyDegree` (the existing `applyNpcAbilityDegree`), the stated immunity through `setNpcAbilityImmunityUntil`, one card naming the save, the outcome and the coupled rider)
- Modify: `scripts/agent-candidates.mjs` (the vocabulary: a `coupled` candidate when its requirement holds and an enemy is in the area; displays prefer the larger group), `scripts/dungeon-combat.mjs` (**call-through lines only**: table load, one vocabulary line, one dispatch branch `if (candidate.family === "coupled") return executeCoupled(..., COUPLED_CORE)`, a frozen `COUPLED_CORE`), `scripts/module.mjs` (table load)
- Test: `tests/npc-coupled-execute.test.mjs` (new)

- [ ] **Step 1: Write the failing tests** (compendium-shaped and live-shaped fixtures): each degree of Piercing Shriek, Regal Shriek, Sickening Display and Trumpet Blast grants exactly its conditions; Slowed on a critical failure is recorded as a `whileCondition: sickened` expiry and is removed when Sickened is removed (also removed early); Regal Shriek's Slowed and Paralyzed apply only to animals; Radiant Wings gives Stunned 3 only to an unholy creature on a critical failure; a mandragora is untouched by Piercing Shriek and an archon by Trumpet Blast; immunities are recorded as the text states (Regal Shriek 10 minutes whatever the result, Sickening Display 1 minute after the save, Trumpet Blast 10 minutes, Radiant Wings 24 hours on a critical success); the Slowed floor is a GM note. Run `npx vitest run tests/npc-coupled-execute.test.mjs`: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run to verify they pass**, plus `tests/combat-primitives.test.mjs` for `whileConditionEnded` (neighbour; `ls tests | grep -i "while\|npc-ability-degree"`). PASS.
- [ ] **Step 4: Commit** `feat(#2390): coupled conditions`.

---

### Task 3: The delayed rider (Fascinating Display)

**Files:**
- Modify: `scripts/npc-coupled-execute.mjs` (a degree's `after` entries become tracked entries with `expiry: { whenEnds: "fascinated" }` and a `then` list), `scripts/combat-leaves-2.mjs` (`removeTrackedCondition`: when the tracked condition ends, apply its `then` conditions; **a call-through, with the logic in `npc-coupled-conditions.mjs` (`thenConditionsFor(entry)`)**), the Fascinated critical failure's "can't use reactions" as a `gmNote`
- Test: `tests/npc-coupled-delayed.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** read `removeTrackedCondition` (`combat-leaves-2.mjs` ~2700) and the expiry entries live to confirm where a condition's end is detected (expiry, early removal). Record on the ticket.
- [ ] **Step 2: Write the failing tests:** a failed Fascinating Display gives Fascinated for 1 minute and Sickened 1 only once the fascination ends (by expiry and by early removal); a critical failure gives Sickened 2 afterwards and the reactions GM note; a success gives Sickened 1 at once; the 1-minute immunity is recorded. Run `npx vitest run tests/npc-coupled-delayed.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2390): delayed riders`.

---

### Task 4: Frighten's visibility

**Files:**
- Create: `scripts/poltergeist-visibility.mjs` (`isInvisibleNow(actor)`, `becomeVisibleForUse(actor, deps)`, `restoreInvisibleAtTurnStart(actor, combat, deps)`)
- Modify: `scripts/npc-coupled-execute.mjs` (the Frighten rows require `isInvisibleNow`; the executor calls `becomeVisibleForUse` before the saves and records a restore for the poltergeist's next turn start), `scripts/dungeon-combat.mjs` (**one** call-through line in the existing turn-start path)
- Test: `tests/poltergeist-visibility.test.mjs` (new)

- [ ] **Step 1 (live gate, worker, read-only):** read how a live Poltergeist carries Invisible (an innate condition, an effect or the go-dark roll option) and the Holy Hand and Watchtower variants. Choose the toggle accordingly and record on the ticket.
- [ ] **Step 2: Write the failing tests:** Frighten is not offered to a poltergeist that is not Invisible; using it makes the poltergeist visible, applies the saves (Frightened 2; Fleeing while Frightened on a critical failure; 1-minute immunity on a success) and restores Invisible at the start of its next turn; a poltergeist that is killed or removed first leaves nothing dangling. Run `npx vitest run tests/poltergeist-visibility.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2390): Frighten and the poltergeist's visibility`.

---

### Task 5: Wiring check, audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and `MIN_OFFERED_COUNT` in `tests/npc-self-parse-coverage.test.mjs` (the rows move to offered), `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS` for the seven abilities to #2390), `docs/architecture.md` (via `update-architecture-docs`: the new `scripts/` files and their importers)
- Test: `tests/npc-coupled-wiring.test.mjs` (new)

- [ ] **Step 1: Write the failing wiring test** (the wiring-red requirement). Run: FAIL before Tasks 1 to 4, PASS after.
- [ ] **Step 2: Update the fixture and count**; run the coverage tests; refresh the architecture docs; run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Mandragora's Piercing Shriek on a test party (animal and non-animal): Sickened 2 and, on a critical failure, Slowed 1 that ends with the Sickened; a Shoggti's Fascinating Display: Sickened arrives after the fascination. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2390): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2390, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** three new `scripts/` files (`npc-coupled-conditions.mjs`, `npc-coupled-execute.mjs`, `poltergeist-visibility.mjs`) imported by `agent-candidates.mjs` and `dungeon-combat.mjs`; Task 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 3.
- **Owner-review points:** (1) the owner approves each row at plan time (umbrella #1613 rule): the 17 rows above, including the two extra Piercing Shriek texts; (2) the visibility toggle for Frighten and the Slowed floor as a GM note are the spec's calls; (3) Fascinating Display's "can't use reactions" is a GM note; (4) the Oppali's Trumpet Blast stays out.
- **Ordering:** edits `agent-candidates.mjs`, `combat-leaves-2.mjs`, the `dungeon-combat.mjs` seams, the audit fixture and `tools/npc-self-audit.mjs`, shared with the other open plans: run one at a time.
