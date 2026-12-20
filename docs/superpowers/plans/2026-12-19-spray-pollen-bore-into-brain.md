# Spray Pollen and Bore into Brain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI uses the Snapdrake family's Spray Pollen (a cone that exposes to a poison affliction), the Yellow Musk Creeper's Spray Pollen (a compelled Fascinated) and its Bore into Brain, each as a reviewed ability pinned by text.

**Architecture:** Reuse the existing reviewed tables. Snapdrake: three new affliction entries in `data/npc-afflictions.json` (the #1103 table, hash-pinned to the pollen text) and three Spray Pollen rows in `data/npc-save-overrides.json` whose degrees carry the `exposure` outcome and a recharge. Creeper: one ongoing-effect entry (`data/npc-ongoing-effects.json`, group C like Beckoning Call: compulsion `moveToward`, an end-of-turn repeat save, `attacked`), with a small validator extension for a `line` shape. Bore into Brain: a new reviewed grab-save-style entry plus the thrall note in a new `scripts/bore-into-brain.mjs`. `dungeon-combat.mjs` gets deps-bag lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-spray-pollen-bore-into-brain-design.md`. Refs #2764, #2381, #1613, #1103, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Spray Pollen, Snapdrake** `1cb7cbdce82567` (2 actions; DC 25): "The snapdrake breathes a blast of pollen in a 40-foot cone. Creatures caught in the blast must succeed at a Reflex save (DC 25, basic) or be exposed to snapdrake pollen. The snapdrake can't use Spray Pollen again for 1d6 rounds." **Marshy Snapdrake** `123ad576df31ee` (DC 25, area-effect, **not** basic; "exposed to marshy snapdrake pollen"). **Elite Mutant Cryptid Snapdrake** `13d89c0d3bf80f` (DC **28**, basic).
  - **Snapdrake Pollen** `1c41c504db2600` (Snapdrake and Marshy Snapdrake carry the same text; DC 25), and **Elite Mutant Cryptid Snapdrake's Snapdrake Pollen** `08a2a967090a79` (DC **30**, "dazzled" not "dazzled 1"): "Saving Throw Fortitude; Maximum Duration 8 rounds. Stage 1 1d6 poison damage plus Dazzled 1 (1 round). Stage 2 1d6 poison damage plus dazzled 1 and Sickened 1 (2 rounds). Stage 3 2d6 poison damage plus Confused and sickened 1 (2 rounds)." **Correction to the spec (found at plan time, as the spec asked):** the Elite's affliction DC is 30, not 25, so it gets its own affliction entry; the worker re-checks its dice and Dazzled value in Task 1 Step 1.
  - **Spray Pollen, Yellow Musk Creeper** `13f7f18b004054` (2 actions, incapacitation/mental/poison; Will DC 20): "...either a 30-foot line or a 15-foot cone. Each creature in the emanation must attempt a Will save (DC 20). Once a creature succeeds at any save against Spray Pollen, it becomes temporarily immune for 24 hours. Success unaffected. Failure Fascinated: it must spend each of its actions to move closer to the yellow musk creeper as expediently as possible, while avoiding obvious dangers. If adjacent, it stays still and doesn't act. If anyone takes a hostile action against the creature or its allies, the effect ends. Otherwise the creature can attempt a new save at the end of each of its turns. On a success, the effects end. Critical Failure As failure, but the condition doesn't end automatically if anyone takes a hostile action..."
  - **Bore into Brain** `0aeac2e09c89dd` (3 actions, manipulate/mental; Fortitude DC 18): "The creeper bores dozens of tendrils into the brain of a Small, Medium, or Large humanoid creature that's Unconscious, willing, or Fascinated by Spray Pollen, and within reach of the creeper's tendrils. The creature must succeed at a Fortitude save (DC 18, humanoid) or become Stupefied 1 (Stupefied 2 on a critical failure). Subsequent failed saves against Bore into Brain increase the stupefied value. If the creature reaches stupefied 5, it is turned into a yellow musk thrall. Boring into a creature's brain doesn't end fascination caused by Spray Pollen."
- **"Basic" with no damage (owner-review point, the spec's call):** the Snapdrake text's "basic" Reflex save lists no damage, so a failure or critical failure exposes and a success or critical success does not (the Marshy text is not basic and reads the same way).
- **Task 1 rows:** three affliction entries (`snapdrake-pollen` DC 25, `marshy-snapdrake-pollen` DC 25, `elite-snapdrake-pollen` DC 30; stages as above, durations 6 and 12 seconds, `maxDuration` 48 s; `reviewed.textHash` pinned) and three save-override rows (cone 40 ft; save reflex DC 25/25/28; `degrees` failure and criticalFailure `{ exposure: <slug> }`, success and criticalSuccess `none: true`; `rechargeFormula: "1d6"`). The AI offers the cone through `bestConeFacing` and waits out the recharge (the existing recharge path, `setAbilityRecharge`).
- **Task 2 row:** one ongoing entry `ongoing|spray-pollen|creeper-13f7f1`, group C, cost 2, save will DC 20, shape `{ type: "cone"|"line" }` (a new `line` type, Task 2; the AI picks whichever catches more enemies: a 30-foot line or a 15-foot cone), degrees: success `immuneSeconds: 86400`, critical success the same, failure and critical failure Fascinated with `recordSeconds` until the effect ends, `compulsion { kind: "moveToward" }` (the existing seam, `compelledCandidates`), `repeat` an end-of-turn save, `attacked { failure: "free", criticalFailure: "keep" }`. **Every succeeded save, at any time, grants the 24-hour immunity** (the text: "succeeds at any save against Spray Pollen": the end-of-turn save counts).
- **Task 3 (Bore into Brain):** reviewed entry (new `bore-into-brain` in the grab-save table or a small own table by the worker's Step 1 finding), requires a Small, Medium or Large humanoid within the creeper's reach that is Unconscious, willing (a PC that is the same disposition, never offered against hostile AI targets), or carries the creeper's Fascinated record; Fortitude DC 18 (with the humanoid trait): failure Stupefied 1, critical failure Stupefied 2, **a later failed save increases the existing value** (by the degree's amount); at Stupefied 5 a card note and a GM whisper say the creature becomes a yellow musk thrall (**a GM note only: the module cannot replace a creature**). It does not end the fascination. The Stupefied granted is the plain system condition.
- **Display:** cards name the cone or line, the save, the affliction stage or the fascination and the thrall note.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2764, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability items | `type: "action"`, `actions.value` 2 or 3, description HTML with templates | same live; Task 1 Step 1 prints hashes on a live Snapdrake, Marshy, Elite and Creeper |
| affliction marker | n/a | the effect item `flags[MODULE_ID].affliction` the #1103 code writes (`buildMarkerRecord`); Task 1 Step 1 prints a live marker |
| fascination record | n/a | the ongoing record on a module effect (`flags[MODULE_ID].ongoing`, `npc-ongoing-effects.mjs`) |
| conditions | `system.slug`, `system.value.value` | `conditionValue(actor, "stupefied")`, `applyCondition` |
| size / humanoid | `system.traits.size.value` `"sm"/"med"/"lg"`, `traits.value` includes `humanoid` | read from live actors in Task 3 Step 1 |

Type branches: failure versus critical failure; line versus cone; unconscious versus willing versus fascinated target; Stupefied below versus at 5; first versus repeated affliction exposure.

## Review Focus

- A success or critical success never exposes; the recharge holds (Task 1).
- Any succeeded Spray Pollen save grants 24-hour immunity; a critical failure keeps the effect on a hostile action, a failure does not (Task 2).
- Bore into Brain's requirement (size, humanoid, state) is enforced; the stupefied value accumulates; the thrall note appears only at 5 and the fascination is not ended (Task 3).
- A changed text disables its row only (Tasks 1-3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs the real tables, executors and offer builders on live-shaped creatures (stubbed saves); it must fail while any row, validator extension or deps line is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** exposing on a success (Task 1); no recharge (Task 1); no immunity on the end-of-turn success (Task 2); freeing a critical failure on a hostile action (Task 2); ending fascination on Bore into Brain (Task 3); changed hash (Tasks 1-3).

---

### Task 1: Snapdrake Spray Pollen and its afflictions

**Files:** Modify `data/npc-afflictions.json` (three entries), `data/npc-save-overrides.json` (three rows), `scripts/dungeon-combat.mjs` (deps lines only, if the cone offer needs any). Test: `tests/snapdrake-pollen.test.mjs`; regression `tests/afflictions*.test.mjs`, `tests/npc-save-overrides*.test.mjs`.

- [x] **Step 1 (live gate, read-only):** print the hashes of all six texts (expect those above; a mismatch stops the task) and the Elite's Pollen stage formulas and Dazzled value, a live affliction marker, and how an existing exposure save-override row (the #1103 kind) is written; paste on #2764.
- [x] **Step 2: Write the failing tests:** rows validate and a changed text drops its own row; failure and critical failure expose (each family's own affliction DC 25/25/30), success and critical success do not; the affliction stages follow the text's damage, conditions and durations; the cone is chosen by `bestConeFacing`; the recharge of 1d6 rounds holds. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/snapdrake-pollen.test.mjs tests/afflictions*.test.mjs tests/npc-save-overrides*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2764: Snapdrake Spray Pollen`).

### Task 2: Yellow Musk Creeper Spray Pollen

**Files:** Modify `scripts/npc-ongoing-effects.mjs` (`shape.type` accepts `line`), `scripts/npc-ongoing-execute.mjs` (line targeting; the AI picks line or cone by enemies caught), `data/npc-ongoing-effects.json` (one entry; since `shape` is one value, the entry carries `shapes: [{ type: "line", rangeFeet: 30 }, { type: "cone", rangeFeet: 15 }]` and the offer chooses), `scripts/dungeon-combat.mjs` (deps lines only). Test: `tests/creeper-spray-pollen.test.mjs`; regression `tests/npc-ongoing*.test.mjs`.

- [x] **Step 1 (live gate, read-only):** print the creeper's Spray Pollen hash (expect `13f7f18b004054`) and how Beckoning Call's offer and record look on a live rusalka; paste on #2764.
- [x] **Step 2: Write the failing tests:** line or cone chosen by catch count; a success (any save) grants 24-hour immunity; failure and critical failure Fascinated and compelled toward the creeper, adjacent creature takes no action; a hostile action ends a failure but not a critical failure; the end-of-turn save ends it on a success and grants immunity; changed text drops the entry. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/creeper-spray-pollen.test.mjs tests/npc-ongoing*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2764: Yellow Musk Creeper Spray Pollen`).

### Task 3: Bore into Brain

**Files:** Create `scripts/bore-into-brain.mjs` (`boreTargets`, `executeBoreIntoBrain`, `thrallNote`); data row per Step 1; `scripts/dungeon-combat.mjs` (deps lines only). Test: `tests/bore-into-brain.test.mjs`.

**Interfaces:** `boreTargets(combat, combatant, entry, deps) -> targetId[]` (requirement and size/humanoid filter); `executeBoreIntoBrain(combat, combatant, candidate, deps) -> Promise<{ performed, text, tone, gmNote? }>`; never throws.

- [x] **Step 1 (live gate, read-only):** print the hash (expect `0aeac2e09c89dd`), a live humanoid's size and traits, and how "willing" can be read (no field: take it as an ally-controlled or player-set willing flag if one exists, else only Unconscious or Fascinated by the creeper's record); paste on #2764.
- [x] **Step 2: Write the failing tests:** requirement and size/humanoid filter; failure Stupefied 1, critical failure 2; a second failure raises the value; Stupefied 5 posts the thrall note and a GM whisper; fascination record untouched; success applies nothing; changed text drops the entry. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/bore-into-brain.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2764: Bore into Brain`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/spray-pollen-wiring.test.mjs`.

- [x] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [x] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Snapdrake cones PCs (failed save: Snapdrake Pollen stage 1, recharge waits); a creeper sprays (compelled movement, immunity after a success) and Bores a Fascinated PC. Note results on the ticket. **Step 7: Commit** (`#2764: wire spray pollen and bore into brain`).

---

## Gate

- **Architecture impact:** one new `scripts/` file; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Design points (review notes):** (1) a "basic" Reflex save with no damage is read as pass or fail (the spec's call); (2) the thrall at Stupefied 5 is a GM note; (3) the Elite Mutant Cryptid Snapdrake's affliction is DC 30, so it gets its own entry (the spec's DC 25 was for the other two); (4) the ongoing validator gains a `line` shape.
- **Ordering:** 1, then 2 and 3 independent, 4 last. Task 2 touches `npc-ongoing-*.mjs`, shared with other plans: run one at a time.
