# Complex Hazards Join the Combat and Act on Their Turn Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A complex hazard triggered during a module combat becomes a combatant with the system's own Stealth initiative, takes a turn (a reviewed routine runs, otherwise a GM card), stays out of the win condition, targeting and XP, and leaves the tracker when it is disabled or the combat ends; #2311's Spew Toxins and Toss call the same join helper instead of posting a "rolls initiative" GM note.

**Architecture:** New module `scripts/hazard-turn.mjs` (`isComplexHazard`, `joinHazard`, `isHazardCombatant`, `leaveHazard`, `hazardTurn`, the routine table `validateRoutineTable`/`loadRoutineTable`/`getRoutineTable`/`setRoutineTable`/`routineFor`) and reviewed table `data/hazard-routines.json`, pinned by hazard name plus the routine text's `descriptionHash` (`npc-prose-table.mjs`; whole-or-nothing, a changed text disables its row; `reviewer`, `fixture { name, descriptionHash }`). The combatant is flagged `flags[MODULE_ID].hazardCombatant = true` (the `minionOf` precedent, #983, which 13 sites already filter on). Seams, each a one-line or deps-bag call-through (#2388): `triggerTrap` (`trap-combat.mjs` ~218) joins a complex hazard after a trigger; `hazard-reaction-runtime.mjs` ~326 and ~405 call the join helper in place of the GM note (the note stays when there is no module combat); the turn dispatcher gets a hazard branch before the agent branch (`dungeon-combat.mjs` ~7050, next to the `minionOf` branch); `combatSideStatus` (`combat-leaves.mjs` ~323-330) and `combatantOpponents` (~645) skip hazard combatants. No hazard is ever a target, a side or an XP source.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-hazard-initiative-design.md`. Refs #2664, #2311, #1574. Remaining routines are ticketed separately (#3028).

## Global Constraints

- **Rules basis (pf2e 8.7.2):** `HazardPF2e` gives only a complex hazard (`system.details.isComplex`) an initiative, `{ statistic: "stealth" }`; a simple hazard has none and acts only through its reaction. 16 of the 53 pack hazards are complex; 15 carry a `routine`. **Inventory (printed by the planner; the worker re-prints in Task 1 Step 1 and Task 4 Step 1), name | routine `descriptionHash` | text start:**
  - Banshee's Symphony `10f1d537ea92f3` (1 action; uses its action to force one random creature that failed its save against wail of the banshee ...), Confounding Betrayal `16a02764351735` (1 action), Dance Of Death `1833c0a26b2bc1` (1 action), Drowning Pit `08215cfa9181f5` (4 actions; loses 1 action per disabled spout), Eternal Flame `0f9e05a8df37e8` (1 action; 4d6 fire to each living creature ...), Flensing Blades `19c1ea7e41e4dd` (3 actions; moves 30 ft each), Gravehall Trap `0262eec6791855` (1 action; 4d6 bludgeoning to all creatures in the hall), Lava Flume Tube `014534e36af37d` (4 actions; a different channel each action), Malevolent Mannequins `13b6735aeb99ef` (9 actions), Perilous Flash Flood `098b02807d4c60` (1 action; advances 60 feet), Poisoned Dart Gallery `0da78b5cee914e` (1 action: "The trap launches one dart against every creature in the gallery as 1 action ... can also use the Continuous Barrage free action"), Quicksand `1e7d0cb172ba04` ("On its initiative, the quicksand pulls down each creature within it"), Spinning Blade Pillar `0bb4f722b9e907` (3 actions; a spinning blade Strike against each adjacent creature ...), Telekinetic Swarm Trap `032a86226f4174` (9 actions), Wheel Of Misery `0ed8c9c67e97cc` (2 actions; "On its initiative, the trap uses its first action to spin, then stops. Roll 1d6 ...", replicates a spell per segment); Summoning Rune has no routine.
- **Joining (spec 1, Task 1):** when a complex hazard is triggered during a module combat, `joinHazard(combat, hazardToken)` creates a combatant for its token and rolls initiative with the system's own Stealth initiative (`combat.rollInitiative([id], { skipDialog: true })` on the created combatant, as the module's other initiative rolls do, `dungeon-combat.mjs` ~1942; Task 1 Step 1 reads what `HazardPF2e` initiative does live). A simple hazard is never added. With no module combat the existing GM note stays. A hazard joins **once** however often it triggers (idempotent: an existing combatant for the token returns it). #2311's reaction entries that say "rolls initiative" (Spew Toxins, Toss) call the same helper after they fire and drop the note only when the join happened.
- **Bookkeeping (spec 2, Task 2):** a hazard combatant never counts as a hostile side (`combatSideStatus` skips it exactly as it skips `minionOf`), so the fight can end with it alive; it is never in `combatantOpponents` (never targeted as a creature), gives no XP through the encounter's rules (Task 2 Step 1 lists every `combat.combatants` consumer: XP, loot, defeated counts, `isAgentEligible`, auto-start, and the 13 `minionOf` sites as the checklist, and adds the hazard filter where each needs one); it is removed from the tracker at combat end (the token stays on the map) and **at once** when the module's disable attempt disables or destroys it (`trap-combat.mjs` ~179 where `trapDisabled` is set calls `leaveHazard`).
- **The hazard's turn (spec 3, Task 3):** the dispatcher's hazard branch runs before the agent branch. A **reviewed routine** (a `data/hazard-routines.json` row matching the hazard's name and routine hash) runs and then ends the turn through the existing next-turn path; each row is a fixed sequence of the hazard's own actions that the trap machinery can already run: `{ steps: [{ action: "trigger", targets: "allCreaturesInArea" | "adjacentCreatures" | "oneRandomCreature" }] }` (the exact vocabulary is fixed by Task 3 Step 1 from what `triggerTrap` can take; nothing needing a per-hazard parser is entered). With **no reviewed routine** the module posts a GM card with the routine text and the hazard's actions and **leaves the turn for the GM to end** (RAW the GM runs a routine the module does not model); with **no GM present** (offline play) the card is posted and the turn ends automatically. Cards say "the <hazard> acts".
- **First table (spec 4, Task 4):** the worker enters only routines that reduce to the hazard's own modelled actions (the planner's reading of the inventory: Poisoned Dart Gallery, Spinning Blade Pillar, Gravehall Trap, Eternal Flame and Quicksand are the candidates; Task 4 Step 1 decides each against the modelled actions and records the rest), naming each entered row in the PR; every other routine falls back to the GM card and the remaining routines are #3028.
- **#2311 interaction (spec 5):** reaction entries keep firing on their triggers as written; a hazard in the combat uses its reaction the same way (each entry's own frequency text, nothing new). **Display (spec 6):** the tracker shows the hazard with its initiative; the cards say "the <hazard> acts".
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2664, stays open; the ticket goes to `verification` after the last task merges. Live scratch writes (creating a combat with a hazard) go to the ops-verifier (zz scratch scope), not the worker.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| complex flag | `system.details.isComplex` boolean | `actor.system.details.isComplex` on a live hazard actor; Task 1 Step 1 prints it for a simple and a complex hazard |
| initiative | `system.initiative` / `details` | `HazardPF2e` `initiative: { statistic: "stealth" }` on the live actor; read-only print |
| routine text | `system.details.routine` HTML | the same string on the live actor; hashed with `descriptionHash` |
| hazard token | n/a | `token.actor.type === "hazard"`; `token.disposition`; `combat.combatants` entry by `tokenId` |
| combatant flag | n/a | `combatant.flags[MODULE_ID].hazardCombatant` (read with `getFlag`, as `minionOf` is) |
| disabled | n/a | `actor.flags[MODULE_ID].trapDisabled` |

Type branches: complex versus simple hazard; module combat versus none; joined already versus not; routine reviewed versus not; GM present versus not; hazard disabled versus alive; combat ends with it alive.

## Review Focus

- A complex hazard triggered in a module combat becomes one combatant with a Stealth initiative; a simple one never; with no combat the note stays (Task 1).
- The combat ends with a hazard alive; a hazard is never targeted or counted for XP; a disabled hazard leaves the tracker; the combatant is removed at combat end (Task 2).
- A reviewed routine runs and ends the turn; an unreviewed one posts the GM card and waits (or ends with no GM); a changed routine text disables its row (Task 3).
- Spew Toxins and Toss call the join helper (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's test runs the real `triggerTrap`, join helper, win-condition check and turn dispatcher over a live-shaped complex hazard and party (stubbed rolls); it must **fail** while any seam line or the table is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** counting the hazard as a hostile side (Task 2); joining a simple hazard (Task 1); not ending the turn after a reviewed routine (Task 3); changed routine hash (Tasks 3, 4).

---

### Task 1: Joining the combat

**Files:** Create `scripts/hazard-turn.mjs` (`isComplexHazard`, `joinHazard`, `isHazardCombatant`; leaf-level, imports only module constants and flag helpers); modify `scripts/trap-combat.mjs` (`triggerTrap` ~218: a deps-bag call after the trigger), `scripts/hazard-reaction-runtime.mjs` (~326, ~405: call the helper, keep the note when no join). Test: `tests/hazard-turn-join.test.mjs`; regression `tests/hazard-reaction*.test.mjs`, `tests/trap-combat*.test.mjs`.

**Interfaces:** `joinHazard(combat, hazardToken) -> Promise<{ joined: boolean, combatantId?: string, reason?: "simple" | "noCombat" | "already" }>` (never throws).

- [ ] **Step 1 (live gate, read-only):** print a simple and a complex hazard's `isComplex`, `initiative` and routine hash, and how the pf2e system's initiative would roll for a hazard token (the bundle's `HazardPF2e` initiative); paste on #2664 (a hash mismatch against the inventory stops the task).
- [ ] **Step 2: Write the failing tests** (live-shaped hazard actor and token beside the compendium shape): Review Focus lines 1 and 4. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/hazard-turn-join.test.mjs tests/hazard-reaction*.test.mjs tests/trap-combat*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2664: complex hazards join the combat`).

### Task 2: Bookkeeping

**Files:** Modify `scripts/combat-leaves.mjs` (`combatSideStatus` ~328, `combatantOpponents` ~645: one `hazardCombatant` skip each), `scripts/hazard-turn.mjs` (`leaveHazard`), `scripts/trap-combat.mjs` (~179: `leaveHazard` when disabled or destroyed), the combat-end cleanup Step 1 names, and any other consumer Step 1 lists (call-through lines only in `dungeon-combat.mjs`). Test: `tests/hazard-turn-bookkeeping.test.mjs`.

- [ ] **Step 1 (read-only):** list every consumer of `combat.combatants` that decides a side, a target, XP, loot or turn eligibility (use the 13 `minionOf` sites as the checklist) and the combat-end path that removes combatants; paste on #2664.
- [ ] **Step 2: Write the failing tests:** Review Focus line 2 (fight ends with the hazard alive; never in opponents; no XP; disabled leaves at once; removed at combat end, token kept). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/hazard-turn-bookkeeping.test.mjs tests/combat-side*.test.mjs tests/combatant-opponents*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2664: a hazard combatant is not a side, a target or XP`).

### Task 3: The hazard's turn and the routine table

**Files:** Modify `scripts/hazard-turn.mjs` (`hazardTurn`, `validateRoutineTable`, `loadRoutineTable`, `getRoutineTable`, `setRoutineTable`, `routineFor`, `runRoutine`), create `data/hazard-routines.json` (empty `entries` until Task 4), modify `scripts/dungeon-combat.mjs` (**one call-through** in the turn dispatcher before the agent branch ~7050, plus the table load beside the other table loads). Test: `tests/hazard-turn-routine.test.mjs`, `tests/hazard-routines-table.test.mjs`.

**Interfaces:** `hazardTurn(combat, combatant, deps) -> Promise<{ ran: boolean, reason?: string }>` (a reviewed routine runs then ends the turn; otherwise posts the GM card and ends the turn only when no GM is active; never throws).

- [ ] **Step 1 (live gate, read-only):** read what `triggerTrap` can take (target selection, area) to fix the routine step vocabulary, and how the dispatcher ends a turn; paste on #2664.
- [ ] **Step 2: Write the failing tests:** Review Focus line 3 (reviewed runs and ends; unreviewed posts the card and waits; offline ends automatically; a changed text drops its row; the table validates whole-or-nothing). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/hazard-turn-routine.test.mjs tests/hazard-routines-table.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2664: the hazard takes its turn`).

### Task 4: The first routines

**Files:** Modify `data/hazard-routines.json` (rows), Test `tests/hazard-routines-data.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** re-print the 15 routine hashes and texts, decide each against the modelled actions (Global Constraints, first table), and list entered versus left to the GM card on #2664 and in the PR.
- [ ] **Step 2: Write the failing tests:** each entered row validates and matches its hazard by name and hash; a changed text drops only its row; each row's steps run through `runRoutine` against a live-shaped hazard (stubbed trigger). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/hazard-routines-data.test.mjs tests/hazard-routines-table.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2664: the first reviewed hazard routines`).

### Task 5: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/hazard-turn-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-4 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, a table, seams in four files); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification, ops-verifier scratch scope):** a combat with a Poisoned Dart Gallery (or the first entered routine) and PCs: the hazard joins on trigger with a Stealth initiative, acts on its turn, the fight ends with it alive, disabling it removes it; an unreviewed hazard posts the GM card. Note results on the ticket. **Step 7: Commit** (`#2664: wire the hazard turn`).

---

## Gate

- **Architecture impact:** a new `scripts/hazard-turn.mjs` and `data/hazard-routines.json`, seams in `trap-combat.mjs`, `hazard-reaction-runtime.mjs`, `combat-leaves.mjs` and `dungeon-combat.mjs`; Task 5 Step 5 refreshes `docs/architecture.md`, and the cycle test keeps the dependency direction.
- **Deployment impact:** `scripts/` and `data/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 6 (through the ops-verifier's scratch scope).
- **Owner-review points (spec):** on a hazard's turn the module runs reviewed routines and otherwise hands the turn to the GM (the alternative is to leave all routines to the GM for now); hazards stay out of the fight's win condition and XP.
- **Design points (review notes):** the first table's contents are decided at Task 4 Step 1 against the modelled actions; the remaining routines are #3028; the hazard flag follows the `minionOf` precedent.
- **Ordering:** Tasks 1-5 in order. Blocks Self-Repair (Aethusa's Prison) planning until this is planned (now done). `dungeon-combat.mjs`, `combat-leaves.mjs` and `trap-combat.mjs` seams overlap other open plans: run one at a time.
