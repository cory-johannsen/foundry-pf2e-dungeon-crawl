# Controlled Creature Model and Spectral Corruption Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A generic "controlled" record lets one creature take another's side and turn, and Specter / Poisoning Room Specter use Spectral Corruption on it: a Vile Touch Strike that gives the specter 5 temporary HP and a Will DC 24 save whose failure makes the target a spectral thrall.

**Architecture:** New leaf module `scripts/controlled-creature.mjs` (imports only `MODULE_ID` and flag helpers, no combat modules, so the three side helpers can import it without a cycle) holds the record on the thrall's combatant flag, the side swap (`controllerOf(combat, combatant)`), the Controlled-condition grant (flagged as the module's own, the #1394 `go-dark-reveal.mjs` pattern), the end-of-turn end and re-save, and the controller-gone end. Three one-line seams in the side helpers (`sameSideAs`, `combatantOpponents`, `areHostile`) and one in the `agentControlled` turn branch (`dungeon-combat.mjs` ~7067) call it. Spectral Corruption is a reviewed entry on #2758's strike-then-save table (two new optional fields on a `family: "strike"` entry: `selfTempHp`, and a `control` degree outcome), pinned by hash. `dungeon-combat.mjs` gets call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-controlled-creature-design.md`. Refs #2965, #2758, #2381, #1817, #1613, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Controlled** (condition): "You have been commanded, magically dominated, or otherwise had your will subverted. The controller dictates how you act and can make you use any of your actions, including attacks, reactions, or even Delay. The controller usually doesn't have to spend their own actions when controlling you."
  - **Spectral Corruption** (2 actions; curse, divine, incapacitation, mental; Will DC 24): "The specter makes a Vile Touch Strike. If it damages a living creature, the specter gains 5 temporary Hit Points and the target must attempt a Will save (DC 24). Critical success: unaffected and temporarily immune to spectral corruption for 1 minute. Success: Stupefied 2 for 1 hour. Failure: the creature becomes a spectral thrall temporarily, Controlled by the specter, obeying its telepathic or spoken orders, though a spectral thrall does not obey obviously self-destructive orders. This lasts until the end of the thrall's next turn, at which point it is no longer controlled but becomes Stupefied 2 for 1 hour. Critical failure: as failure, but the duration is unlimited. The thrall can attempt a new Will save at the end of each of its turns; on a success, it is no longer controlled but becomes Stupefied 2 for 1 hour." Two texts, one row each (they differ only in markup): Poisoning Room Specter `19d06be9c12da3`, Specter `1fedff20ba46fc`.
- **Controlled record (spec 1, Task 1):** flag `flags[MODULE_ID].controlled` on the thrall's **combatant**: `{ controllerId, key, kind: "untilEndOfNextTurn" | "unlimited", startRound, startTurn, resave: { save: "will", dc: 24 } | null, conditionAdded: boolean }`. The module adds the native Controlled condition and sets `conditionAdded` only when the creature did not already have it; only a condition the module added is ever removed.
- **Side swap (spec 2, Task 1):** while the record holds, `sameSideAs`, `combatantOpponents` and `areHostile` treat the thrall as on its **controller's** side: each helper substitutes `controllerOf(combat, c) ?? c` for the thrall before comparing. Without a record nothing changes. The three seams are one line each; the helper reads only the flag (no cycle, `tests/combat-module-cycles.test.mjs`).
- **Who plays the turn (spec 3, Task 2):** the turn dispatcher branch at `dungeon-combat.mjs` ~7067 treats a controlled combatant like an `agentControlled` one: the AI chooses its actions with the swapped sides. A **player-driven** thrall (a `character` actor with no `agentControlled` flag) is the exception: the module posts "<name> is controlled by <controller>: the GM plays this turn" and leaves the turn to the GM; the AI does not run. Task 2 Step 1 lists every other `agentControlled` read (~4881, 7218, 11777, 16102) and decides which must follow the record (the turn loop's eligibility check does).
- **Obeying orders (spec 4, Task 2):** the thrall's candidate list drops candidates that move into hazard terrain (the kinds the module treats as hazards, `SCUTTLE_HAZARD_KINDS` and the scene's hazardous regions) and candidates that damage the thrall itself (self-target, or an area that includes the thrall). Otherwise orders are the AI's choice of what helps the controller. Stride candidates are posture-based (no destination at candidate time): Task 2 Step 1 reads how the hazard filter applies (candidate drop versus the path's own hazard avoidance) and the plan follows what the module already does for its own hazard avoidance.
- **Duration (spec 5, Task 3):** `untilEndOfNextTurn` ends at the **end of the thrall's first turn that ends after the record started**; `unlimited` ends only through the re-save or another removal. An unlimited thrall rolls Will DC 24 at the end of each of its own turns (`resave`), preferring #2381's machinery (`ongoing-schedule.mjs` `runTurnEnd`, `npc-ongoing-execute.mjs`) if its repeat save supports a turn-end timing, else the module's own turn-end hook calling the same save roller (`rollNpcAbilitySave`). On either end (and on a re-save success) the module removes the record, restores the sides, removes its own Controlled condition and applies **Stupefied 2 for 1 hour** through the existing timed-effect path (the `selfConditions`/timed-condition helper #2758 adds, else the same path Isolating Lash uses).
- **Controller gone (spec 6, Task 3):** if the controller is defeated or removed from the combat (`updateCombatant` defeated, `deleteCombatant`, combat end), the control ends and the thrall acts normally, **with no Stupefied** (the text is silent; a defeated specter gives no orders). Owner-review point.
- **The ability (spec 7, Task 4):** two reviewed rows on `data/npc-strike-save-abilities.json` (#2379/#2758's table): the Vile Touch Strike, then, **only if it damaged a living creature**, `selfTempHp: 5` (`largerTempHp`, `aura-linked-save.mjs` ~55: temporary HP do not stack, the larger stands) and the Will DC 24 save: critical success none plus 1-minute immunity through #1817's flag (`immunity-effect.mjs`); success Stupefied 2 for 1 hour; failure a record `untilEndOfNextTurn`; critical failure a record `unlimited` with the re-save. The item carries `incapacitation`, so a target of higher level than the specter (7) improves its save result by one degree through the engine's existing handling (#915; Task 4 Step 1 confirms the strike-then-save executor passes the item's traits to the roll). A changed text disables its row.
- **AI (spec 8):** offered when a living enemy is in reach, preferring a target not immune or already controlled. **Display (spec 9):** cards name the save, the result, the controller and the end time; the thrall's turn is announced as "controlled by the specter".
- **Left out (spec 10):** other Controlled effects (Dominate and similar): the record is generic, each is a later reviewed entry.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2965, stays open; the ticket goes to `verification` after the last task merges. **Ordering:** after #2758's plan is implemented (the table fields and the timed-condition helper it adds); Task 4 stops if they are absent.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| combatant flag | n/a | `combatant.flags[MODULE_ID].controlled` plain object; read with `getFlag` as the `agentControlled` flag is |
| controller | n/a | a combatant id in the same combat; resolved through `combat.combatants.get` |
| sides | token `disposition`, or `combat.flags` forces table | `sameSideAs`/`combatantOpponents`/`areHostile` as read today (forces first, else disposition); Task 1 Step 1 prints both for a live combat |
| thrall actor kind | `type: "npc"` / `"character"` | `actor.type` on the live actor; player-driven = `character` without `agentControlled` |
| Controlled condition | condition item slug `controlled` | `actor.itemTypes.condition` / `actorHasCondition(actor, "controlled")`; added with `increaseCondition` and removed with `decreaseCondition(..., { forceRemove: true })` (Go Dark precedent) |
| temp HP | `system.attributes.hp.temp` | `actor.system.attributes.hp.temp` (source), read with `largerTempHp` |
| turn end | n/a | `updateCombat` turn change: the combatant whose turn just ended is read from the previous turn index (`combat.previous` / `changes`); Task 3 Step 1 prints it for a live turn change |
| strike-then-save row | `data/npc-strike-save-abilities.json` | the existing #2379 rows are the live shape; the new fields are optional |

Type branches: thrall NPC versus player-driven character; forces versus disposition sides; untilEndOfNextTurn versus unlimited; re-save pass versus fail; controller defeated versus alive; target already had the Controlled condition versus not; target living versus not (no temp HP, no save for a non-living target).

## Review Focus

- While controlled, the thrall's opponents are its former allies and the controller's allies are its allies; with no record nothing changes (Task 1).
- An NPC thrall's turn runs the AI with swapped sides; a player-driven thrall gets the GM card and no AI (Task 2).
- A thrall never moves into a hazard or damages itself (Task 2).
- A failure ends at the end of the thrall's next turn with Stupefied 2 for 1 hour; a critical failure re-saves each turn and a success ends control with Stupefied 2 for 1 hour; a defeated controller ends control with no Stupefied (Task 3).
- Temporary HP only when a living creature was damaged; each save degree gives its listed result; the incapacitation shift applies; a changed text disables the row (Task 4).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's test runs the real side helpers, turn branch, turn-end hook and the strike-then-save row on live-shaped combatants (stubbed Strike and saves); it must **fail** while any seam line or row is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** not swapping sides in one of the three helpers (Task 1); running the AI for a player-driven thrall (Task 2); applying Stupefied when the controller is defeated (Task 3); granting temporary HP when no living creature was damaged (Task 4); changed hash (Task 4).

---

### Task 1: The record and the side swap

**Files:** Create `scripts/controlled-creature.mjs` (`controlledOf`, `controllerOf`, `startControl`, `endControl`; leaf, no combat imports); modify `scripts/combat-primitives.mjs` (`sameSideAs` ~2204), `scripts/combat-leaves.mjs` (`combatantOpponents` ~645), `scripts/force-hostility.mjs` (`areHostile` ~128): **one line each**. Test: `tests/controlled-creature.test.mjs`; regression `tests/force-hostility*.test.mjs`, `tests/combatant-opponents*.test.mjs`.

**Interfaces:** `controlledOf(combatant) -> record | null`; `controllerOf(combat, combatant) -> combatant | null` (null when no record, the controller is gone or defeated); `startControl(combat, thrall, controller, { key, kind, resave }) -> Promise<boolean>` (writes the flag, adds the condition once; never throws); `endControl(combat, thrall, reason, { stupefied: boolean }) -> Promise<void>` (removes record and the module's own condition, applies Stupefied 2 for 3600 s when asked).

- [ ] **Step 1 (live gate, read-only):** print a live combat's sides (forces table or dispositions) and the Controlled condition item on a test actor; paste on #2965 with the pack texts and hashes above (a mismatch stops the task).
- [ ] **Step 2: Write the failing tests** (live-shaped combatant flag and forces beside disposition fixtures): Review Focus line 1 for forces and disposition; `startControl` is idempotent and adds the condition once; `endControl` removes only the module's condition. FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/controlled-creature.test.mjs tests/force-hostility*.test.mjs tests/combatant-opponents*.test.mjs tests/combat-module-cycles.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2965: controlled record and side swap`).

### Task 2: Who plays the turn, and what a thrall will not do

**Files:** Modify `scripts/dungeon-combat.mjs` (**call-through lines** at the `agentControlled` turn branch ~7067 and the other reads Step 1 names), `scripts/controlled-creature.mjs` (`controlledTurnMode(combatant) -> "ai" | "gm" | null`, `thrallCandidateFilter(combat, thrall, candidates)`), `scripts/agent-candidates.mjs` only if the filter needs a seam. Test: `tests/controlled-creature-turn.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** list each `agentControlled` read and what it gates; print how the AI's stride candidates avoid hazards today; paste on #2965.
- [ ] **Step 2: Write the failing tests:** Review Focus lines 2 and 3 (NPC thrall runs the AI with swapped sides; a player-driven thrall gets the GM card and no AI; hazard moves and self-damaging candidates dropped; the card wording). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/controlled-creature-turn.test.mjs tests/agent-candidates*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2965: the controller plays the thrall's turn`).

### Task 3: Ending control

**Files:** Modify `scripts/controlled-creature.mjs` (`onTurnEnd(combat, endedId, deps)`, `onControllerGone(combat, controllerId, deps)`, `registerControlledHooks(Hooks, ...)`), `scripts/module.mjs` (registration through `safeRegister`, call-through only). Test: `tests/controlled-creature-end.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** print the previous combatant's id at a live turn change and whether #2381's repeat save supports a turn-end timing; paste on #2965 and choose the re-save path.
- [ ] **Step 2: Write the failing tests:** Review Focus line 4 (end at the end of the thrall's next turn, not the specter's; unlimited re-saves each turn; success ends control with Stupefied 2 for 1 hour; defeated or removed controller and combat end end control with no Stupefied; a condition from another source is never removed). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/controlled-creature-end.test.mjs tests/ongoing*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2965: controlled creatures are released`).

### Task 4: Spectral Corruption

**Files:** Modify `data/npc-strike-save-abilities.json` (two rows), `scripts/npc-strike-save.mjs` (`selfTempHp`, a `control` degree outcome, validated, only on `family: "strike"`), `scripts/npc-strike-save-execute.mjs` (apply them), `scripts/controlled-creature.mjs` (`applyControlOutcome`). Test: `tests/spectral-corruption.test.mjs`; regression `tests/npc-strike-save*.test.mjs`.

- [ ] **Step 1 (live gate, read-only):** confirm #2758's fields are merged and the executor passes the item's traits to the save; print both hashes on a live Specter and a Poisoning Room Specter; paste on #2965. Missing #2758 pieces stop the task.
- [ ] **Step 2: Write the failing tests:** Review Focus line 5 (the temp HP only after damaging a living creature and the larger value stands; each degree's result; the 1-minute immunity on a critical success; a level 8 target shifts one degree; a changed text drops its row; the AI offer prefers a non-immune, non-controlled target). FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/spectral-corruption.test.mjs tests/npc-strike-save*.test.mjs`. PASS.
- [ ] **Step 5: Commit** (`#2965: Spectral Corruption`).

### Task 5: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/controlled-creature-wiring.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-4 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new leaf module, three seams); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Specter hits an NPC and a player character: failure makes the NPC thrall fight its allies for one turn, then Stupefied 2; critical failure repeats the save each turn; a player-driven thrall shows the GM card; the specter defeated frees a thrall with no Stupefied. Note results on the ticket. **Step 7: Commit** (`#2965: wire the controlled creature`).

---

## Gate

- **Architecture impact:** a new leaf module and three seams; Task 5 Step 5 refreshes `docs/architecture.md`, and the cycle test keeps the dependency direction.
- **Deployment impact:** `scripts/` and `data/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 6.
- **Owner-review points (spec):** (1) a player-driven character who is a thrall is played by the GM and the module does not take over (recommended; the alternative is that the AI plays any thrall); (2) when the controller is defeated, control ends with no Stupefied (the text is silent); (3) the "obviously self-destructive" filter is hazard terrain and self-damage only, not a general judgment.
- **Design points (review notes):** the re-save rides on #2381's machinery only if it supports a turn-end timing (Task 3 Step 1); the hazard filter follows the module's existing hazard avoidance (Task 2 Step 1); the table fields depend on #2758's implementation.
- **Ordering:** after #2758. Tasks 1-5 in order. `dungeon-combat.mjs`, `combat-primitives.mjs` and `module.mjs` seams overlap other open plans: run one at a time.
