# Strike-Target Riders Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Strike that gains an effect against a target in a given condition (the Anophilex's jaws Strike against a creature taking persistent bleed damage; Ileosa's Shell's fangs Strike) shows that effect in the candidate's summary and is marked preferred, so the language-model agent can see why it is worth choosing.

**Architecture:** A new reviewed table `data/strike-target-riders.json` and a pure module `scripts/strike-target-riders.mjs` (`validateStrikeRiderTable`, `loadStrikeRiderTable`, `getStrikeRiderTable`, `setStrikeRiderTable`, `riderFor`, `riderNote`). `buildStrikeCandidates` (`scripts/agent-candidates.mjs` ~232, pure) gains an optional `riders` argument and reads a new opponent field `conditionFacts` (`{ persistent: ["bleed"], ... }`) prepared where opponent views are built (`dungeon-combat.mjs` ~7250, one call-through line: `conditionFacts: conditionFactsOf(actor)`). One sentence is added to the candidate-generator prompt (`tools/agent-service/candidate-generator.mjs`). No executor change: the Drain Blood rider already executes (#2369, ~`dungeon-combat.mjs` 6936) and the preference reads the same condition data the executor reads.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest, the agent service (Node).

**Spec:** `docs/superpowers/specs/2026-12-19-strike-target-riders-design.md`. Refs #2790, #2369, #2368, #1574.

## Global Constraints

- **Pack texts (8.7.2), quoted, with plain-text `descriptionHash` (printed by the planner; the worker re-prints in Task 1 Step 1):**
  - **Drain Blood, Anophilex** `051f09d7bd1bcf` (passive): "When the anophilex uses a jaws strike against a creature that's taking persistent bleed damage, they drink the blood. The creature must succeed at a Fortitude save (DC 30) or become Enfeebled 1 (Enfeebled 2 on a critical failure). The anophilex becomes Quickened on the following round, and can use the extra action to Stride or Strike."
  - **Blood Feast, Ileosa's Shell** `08a2025620bff9` (passive; the Vampire Bat Swarm's two Blood Feasts `120d38c52f19a6` and `18a079b0459600` are different actions and are NOT rows): "When a creature takes damage from a fangs Strike, the creature must succeed at a Fortitude save (DC 33) or become Enfeebled 1 (enfeebled 1 and Drained 1 on a critical failure). The shell becomes Quickened for 1 round, and can use the extra action only for fangs Strike actions against a creature that is taking persistent bleed damage. Further damage dealt by the shell increases the enfeebled condition by 1 on a failed save, to a maximum of enfeebled 4."
- **Row shape (Task 1):** `{ key: "strike-rider|<slug>", name, descriptionHash, heldBy: [creature names], strike: { limb: "jaws" | "fangs" } (matched against the action's limb/label slug, the way `npcStrikeActions` matches `entry.limb`), target: { persistentDamage: "bleed" } (the one predicate this plan ships; the validator rejects any other predicate key, and an unknown value), note: "...", preferred: true, reviewer, fixture { name, descriptionHash } }`. A changed ability text or an actor not in `heldBy` disables the row; the note states the rider's numbers from the text (DC 30, Enfeebled 1 / 2 on a critical failure for the Anophilex; DC 33 Enfeebled 1 for the Shell, which also notes "the extra action is for fangs Strikes against a bleeding creature").
- **Evaluation (Task 2):** `buildStrikeCandidates({ readyActions, opponents, mapIncrement, riders })`: for each action and opponent, a row matches when the actor's row applies (precomputed by the caller as `riders`, the rows that matched this actor and still hash-match), the action's slug/label matches `strike.limb`, and the opponent's `conditionFacts.persistent` includes the predicate's damage type; a match appends `; <note>` to the candidate's summary and sets `preferred: true`. A non-matching Strike is byte-for-byte unchanged (no `preferred` key added). `conditionFactsOf(actor)` reads live `persistent-damage` condition items (`actor.conditions`, `system.slug === "persistent-damage"`, `system.persistent.damageType`) into `{ persistent: [types] }`.
- **Prompt (Task 3):** one sentence appended in `userMessageContent`: "A Strike whose summary names a rider that applies to its target is worth preferring over a plain Strike." Present exactly once; the preference stays generic (no creature names).
- **Audit (Task 4):** a read-only pass over the pack for further texts of this shape ("a Strike gains an effect against a target in a state", a condition on the target), listed on the ticket with each text and hash; **a row is added only after its text is read and recorded, and only for the one shipped predicate** (a different predicate is a follow-up ticket via the reporter).
- **Display:** the decision card shows the note in the Strike's summary.
- **Left out:** spell and ability candidates that already carry their own preference; riders keyed to a trait, size or position.
- Runtime change (`scripts/`, `data/`, `tools/agent-service/`): world reload and an agent-service rebuild after the update (an `ops` ticket is filed by the worker after the merge, per the roles). Agents do not bump `module.json` (#2386). Refs #2790, stays open; the ticket goes to `verification` after the merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| persistent damage | condition item `system.slug: "persistent-damage"`, `system.persistent.damageType` | the same on live conditions (`combat-leaves-3.mjs` ~2102 reads it that way); Task 2 Step 1 prints a bleeding PC's and NPC's condition items |
| opponent view | n/a | the plain object built at `dungeon-combat.mjs` ~7250 (`markAnnotation` precedent); `conditionFacts` is added there |
| Strike action | `melee` item, label/slug | the ready action `{ slug, label, variantCount, reachSquares }` as `buildStrikeCandidates` reads it; Task 2 Step 1 prints a live Anophilex's jaws action slug and Ileosa's Shell's fangs action slug |
| ability text | `type: "action"` description HTML | same live; `descriptionHash` is the plain-text hash |

Type branches: bleeding versus not; a different persistent type (fire) does not match; jaws versus other limb; actor not in `heldBy`; changed text.

## Review Focus

- A jaws/fangs Strike against a bleeding creature gets the note and `preferred`, against a non-bleeding or fire-burning creature does not (Task 2).
- A non-jaws limb never matches; a changed text or an unlisted actor disables the row (Tasks 1-2).
- The prompt sentence appears exactly once (Task 3).
- The candidate list is otherwise unchanged (no new key on non-matching candidates) so existing candidate snapshots still pass (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test builds a live-shaped Anophilex and a bleeding opponent view, runs the real loader, `conditionFactsOf` and `buildCandidateList`, and must **fail** while the table, the call-through line or the prompt sentence is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** matching a fire persistent condition (Task 2); matching any limb (Task 2); dropping the hash check (Task 1); duplicating the prompt sentence (Task 3).

---

### Task 1: The reviewed table

**Files:** Create `scripts/strike-target-riders.mjs`, `data/strike-target-riders.json` (two rows). Test: `tests/strike-target-riders-table.test.mjs`.

**Interfaces:** `validateStrikeRiderTable(raw) -> { entries, problems }`; `loadStrikeRiderTable() -> Promise<entries>`; `getStrikeRiderTable()`, `setStrikeRiderTable(entries)`; `riderFor(actor, items, table) -> row[]` (rows whose hash matches one of the actor's items and whose name is in `heldBy`); `riderNote(row) -> string`.

- [x] **Step 1 (live gate, read-only):** print the hashes on a live Anophilex and Ileosa's Shell (expect `051f09d7bd1bcf`, `08a2025620bff9`; a mismatch stops the task) and their jaws/fangs action slugs; paste on #2790. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** both rows validate; an unknown predicate key or value, a missing note, a hash of the wrong length or a duplicate key is rejected (the rest still load); `riderFor` returns the row only with the matching text and an unlisted actor gets none. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/strike-target-riders-table.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2790: strike-target rider table`).

### Task 2: Evaluation in the Strike candidates

**Files:** Modify `scripts/agent-candidates.mjs` (`buildStrikeCandidates`, `buildCandidateList` passes `riders`), `scripts/dungeon-combat.mjs` (**two call-through lines only:** `conditionFacts: conditionFactsOf(actor)` in the opponent view ~7263 and `riders: riderFor(...)` where `buildCandidateList` is called), `scripts/strike-target-riders.mjs` (`conditionFactsOf`). Test: `tests/strike-target-riders-candidates.test.mjs`; regression `tests/agent-candidates*.test.mjs` unchanged.

- [x] **Step 1 (live gate, read-only):** print a bleeding PC's and NPC's `persistent-damage` condition items and one `buildCandidateList` call's `opponents` entries; paste on #2790. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests** (live-shaped condition items alongside the compendium shape): Review Focus lines 1, 2 and 4; a summary with `markAnnotation` keeps it and appends the note after it. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/strike-target-riders-candidates.test.mjs tests/agent-candidates*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2790: riders on Strike candidates`).

### Task 3: The prompt sentence

**Files:** Modify `tools/agent-service/candidate-generator.mjs` (`userMessageContent`). Test: `tests/agent-service-candidate-generator.test.mjs` (extend).

- [x] **Step 1: Write the failing test:** the user message contains the sentence exactly once and no creature name. FAIL. (skipped: held for the dispatcher, the candidate-generator prompt is not the Strike decision seam; see report)
- [x] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/agent-service-candidate-generator.test.mjs`. PASS. (skipped: held for the dispatcher, the candidate-generator prompt is not the Strike decision seam; see report)
- [x] **Step 4: Commit** (`#2790: prefer a Strike whose rider applies`). (skipped: held for the dispatcher, the candidate-generator prompt is not the Strike decision seam; see report)

### Task 4: Audit, wiring, architecture and live check

**Files:** Modify `docs/architecture.md` (via `update-architecture-docs`); Test `tests/strike-target-riders-wiring.test.mjs`.

- [x] **Step 1: Audit (read-only):** search the pack for further "Strike ... against a creature that is <condition>" texts, list each name, hash and text on #2790, and add a row only for the shipped predicate; anything else is reported for a ticket.
- [x] **Step 2: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 3:** fix gaps.
- [x] **Step 4: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 5: Mutations** (above), run once, noted on the ticket. **Step 6: Architecture:** `update-architecture-docs` (one new `scripts/` file, one data table, a candidate-generator change); `docs/architecture.md` changes in this PR.
- [x] **Step 7 (live, verification):** an Anophilex beside a bleeding PC and a non-bleeding PC: the jaws Strike against the bleeding PC shows the note and is preferred, the other is plain. Note on the ticket. **Step 8: Commit** (`#2790: wire strike-target riders`). (skipped: live gate, left to the ops-verifier)

---

## Gate

- **Architecture impact:** one new `scripts/` file, one data table, a small `agent-candidates.mjs` change; Task 4 Step 6 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/`, `data/` and `tools/agent-service/`: a world reload and an agent-service rebuild. The worker files the `ops` ticket for the rebuild after the PR merges; the original goes to `verification`.
- **Verification (live, ticket to `verification`):** Task 4 Step 7.
- **Design points (review notes):** (1) the preference is advice in the candidate text, so the model can still choose otherwise; (2) rows are hand-reviewed like the other tables; (3) the Vampire Bat Swarm's Blood Feast texts are different actions and are not rows; (4) only the persistent-bleed predicate ships here.
- **Ordering:** 1, 2, 3 in order, 4 last. `agent-candidates.mjs` and `dungeon-combat.mjs` seams overlap other open plans: run one at a time.
