# Grabbing a Second Creature, and Releasing the First Properly Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A grabber's hold belongs to a limb: a Grab with a free limb adds a captive and keeps the others; a Grab with a limb already holding a different creature releases that creature completely (record, carry block, and the Grabbed/Restrained the grab applied). One release helper does all releasing, and it is the seam #2805 reuses ("the condition stays on the victim when the grabber dies").

**Architecture:** All in `scripts/dungeon-strike-riders.mjs` (the grab store: `storeGrab`, `recordGrab`, `clearGrab`, `clearGrabsInvolving`, `settleCarry`, `releaseGrab`). A new exported `endHold(combat, grabberId, entry, { restoreCaptive, removeCondition })` is the one release helper: removes the entry, settles the carry block, and removes the entry's recorded condition from the captive only if no **other** grabber's record still holds that captive. `recordGrab` gains an optional `condition` ("grabbed" | "restrained") written into the entry by every caller. `storeGrab` gains the limb rule. `releaseGrab` (~790) and the defeat path (`clearGrabsInvolving`, called at `dungeon-combat.mjs` ~5910) call `endHold`. `dungeon-combat.mjs` keeps its lines (the two Grapple `recordGrab` calls gain `{ condition }`); no new logic there (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-grab-second-creature-design.md`. Refs #1917, #1907, #1865, #2805, #2213, #1574.

## Global Constraints

- **Rule texts (pf2e 8.7.2 glossary), quoted:** **Grab**: "Requirements: the monster's last action was a successful Strike that lists Grab in its damage entry, or the monster has a creature Grabbed or Restrained. Effect: if used after a Strike, the monster attempts to Grapple the creature using the body part it attacked with. The monster can instead use Grab and choose one creature it's grabbing or restraining with an appendage that has Grab to automatically extend that condition to the end of the monster's next turn." **Constrict**: "The monster deals the listed damage to any number of creatures Grabbed or Restrained by it." Nothing says a second grab releases the first; the rules tie a hold to an appendage ("the body part it attacked with"), read as exclusive (one limb holds one creature, an owner-review point).
- **The limb rule (spec 1, Task 2):** the Grab rider's record stores the limb (`strike.item.slug ?? slug ?? label`, as `resolveGrabRider` ~298 already passes). `resolveGrabRider` now records with `single: false, holdsByLimb: true`. In `storeGrab`: (a) a free limb adds an entry and keeps the other captives; (b) a limb that already holds a **different** creature releases that creature through `endHold` (re-grabbing the **same** target refreshes its entry, spec 4: round refreshed, carry block kept, as today); (c) **impaled holds (#2213) are never dropped by another grab** (the limb is cleared on impalement, `convertToImpaled`); (d) a grab with **no limb** (the Grapple action, `dungeon-combat.mjs` ~11937/11942, `giant-ant-army.mjs` ~201 passes `single: false` already): limb-less holds replace **each other**, one at a time, as today; the replaced creature is released through `endHold`; limb-held and impaled entries are untouched (Task 2 Step 1 confirms today's behaviour for a limb-less grab with limb-held captives and the plan keeps the narrowest change: only limb-less entries are replaced).
- **The release helper (spec 2, Task 1):** `endHold(combat, grabberId, entry, { restoreCaptive = true, removeCondition = true })` (never throws): removes the entry from the grabber's list, calls `settleCarry` for it, and (when `removeCondition`) removes the condition the grab applied (`entry.condition`, else both slugs as `releaseGrab` does today) from the captive **only if no other grabber's record still holds the captive** (`grabEntriesOf` over every grabber in the combat; a hold by a second grabber keeps its own condition), with `decreaseCondition(slug, { forceRemove: true })`. Off-Guard and Immobilized go with the native condition (the system removes them with Grabbed/Restrained; Task 1 Step 1 confirms live and the plan does not add module code for them).
- **Entry record (Task 1):** each entry gains `condition: "grabbed" | "restrained"`, written by every `recordGrab` caller: `resolveGrabRider` ("grabbed"), Tail Impalement (~333, the condition its rider applies), the Grapple action (restrained on a critical success, grabbed on a success), `giant-ant-army.mjs` (`slug`), and any other caller Step 1 finds; a missing `condition` (a record written before this change, read from a stored combat) means "both slugs", the current `releaseGrab` behaviour.
- **Callers (spec 3, Task 3):** `releaseGrab` loops `endHold` for its entries; `clearGrabsInvolving` for a **defeated grabber** ends each captive's hold through `endHold` (so the condition goes if no other grabber holds it: the #2805 seam); a **defeated target** drops only its own entry with no condition removal (it is gone); `handleGrabConditionRemoved` (~812, the condition left the actor) stays a record-only clear (`removeCondition: false`: it must not remove a condition that is already gone or loop through `deleteItem`). `clearGrab` itself stays record-only for callers that already handle conditions.
- **AI (spec 5, Task 4):** the Grab Strike candidates say "releases <captive>" when the limb is occupied by a different creature, and the AI prefers a free Grab limb so it never drops a captive by accident. Display: the release is named on the card.
- **Left out (spec 6):** hand counting for the Grapple action (a character with two free hands could hold two creatures): the module does not track hands; the reporter can ticket it. Grapple-action holds stay one at a time (owner-review point).
- Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #1917, stays open; the ticket goes to `verification` after the last task merges (and #2805's plan reuses `endHold`).

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| grab store | n/a | `combat.flags[MODULE_ID]` grabs object `{ [grabberId]: { targets: [entry] } }` read by `readGrabs`/`grabEntriesOf`; entry `{ targetId, targetActorUuid, limb, round, impaled?, expiresOnGrabberTurn?, escapeDc?, carry?, condition? }`; Task 1 Step 1 prints a live combat's store |
| captive conditions | n/a | `actor.itemTypes.condition` items with `slug` and `value`; read with `actorHasAnyCondition`; removed with `decreaseCondition(slug, { forceRemove: true })` as `releaseGrab` does |
| limb | `strike.item.slug` | the Strike's item slug lower-cased (`storeGrab` lower-cases it); fixtures carry both a real talon/claw/jaws slug and null |
| second grabber | n/a | another grabber id in the same store holding the same `targetId` |

Type branches: free limb versus occupied limb; same target versus different; limb-less (Grapple) versus limb; impaled versus not; grabbed versus restrained; one holder versus two; grabber defeated versus target defeated versus condition removed externally; entry with `condition` versus legacy entry without.

## Review Focus

- A second grab with a free limb adds an entry and both captives stay Grabbed (Task 2).
- A second grab with the same limb removes the old record and its condition (Tasks 1, 2).
- A captive held by another grabber keeps its condition; a Restrained captive loses Restrained (Task 1).
- An impaled captive is never dropped by another grab (Task 2).
- A defeated grabber releases every captive's condition (unless another grabber holds it); Constrict still reads the list (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's test drives the real `resolveGrabRider` and `storeGrab` through two Grabs by one grabber with live-shaped records and actors (stubbed rolls), then a defeat, asserting records and conditions at each step; it must **fail** while `holdsByLimb` and `endHold` are absent (today the old captive keeps Grabbed with no record).
- **Mutations (each turns the named test red, run once, noted on the ticket):** removing the condition without the other-grabber check (Task 1); replacing instead of adding on a free limb (Task 2); dropping an impaled hold (Task 2); skipping the release on a defeated grabber (Task 3).

---

### Task 1: The release helper and the recorded condition

**Files:** Modify `scripts/dungeon-strike-riders.mjs` (`endHold`, `recordGrab` + `storeGrab` accept and write `condition`, `releaseGrab` refactored onto `endHold`), the `recordGrab` callers (`dungeon-combat.mjs` ~11937/11942, `giant-ant-army.mjs` ~201, ~298, ~333) to pass `condition`. Test: `tests/grab-release.test.mjs`; regression `tests/grab*.test.mjs`, `tests/dungeon-strike-riders*.test.mjs`.

**Interfaces:** `endHold(combat, grabberId, entry, { restoreCaptive?, removeCondition? }) -> Promise<boolean>` (true when the entry was ended; never throws); `recordGrab(..., { condition })`.

- [x] **Step 1 (live gate, read-only):** print a live combat's grab store after a real Grab and the captive's conditions (Off-Guard/Immobilized behaviour on removal); list every `recordGrab` caller; paste on #1917. (skipped: live gate, left to the ops-verifier; the code-side caller list was done in Step 0)
- [x] **Step 2: Write the failing tests** (live-shaped store and condition items beside the compendium shape): Review Focus lines 2 and 3; a legacy entry with no `condition` releases both slugs as today. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/grab-release.test.mjs tests/grab*.test.mjs tests/dungeon-strike-riders*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#1917: one release helper for a grab hold`).

### Task 2: The limb rule

**Files:** Modify `scripts/dungeon-strike-riders.mjs` (`storeGrab` limb rule, `resolveGrabRider` passes `single: false, holdsByLimb: true`, `recordGrab` accepts `holdsByLimb`). Test: `tests/grab-second-creature.test.mjs`.

- [x] **Step 1: Write the failing tests:** Review Focus lines 1, 2 and 4 plus: re-grabbing the same target refreshes round and keeps the carry block; a Grapple-action grab replaces only limb-less holds; a replaced creature in a carry block has `settleCarry` run once. FAIL.
- [x] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/grab-second-creature.test.mjs tests/grab*.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#1917: a hold belongs to a limb`).

### Task 3: Release on defeat

**Files:** Modify `scripts/dungeon-strike-riders.mjs` (`clearGrabsInvolving` ends a defeated grabber's captives through `endHold`; a defeated target's own entry is record-only; `handleGrabConditionRemoved` passes `removeCondition: false`). Test: `tests/grab-defeat-release.test.mjs`.

- [x] **Step 1: Write the failing tests:** Review Focus line 5 (a defeated grabber releases every captive's condition unless another grabber holds it; a defeated captive is just dropped; an externally removed condition clears the record without touching conditions; Constrict still reads the list). FAIL.
- [x] **Step 2: Implement.** **Step 3: Run:** `npx vitest run tests/grab-defeat-release.test.mjs tests/grab*.test.mjs tests/constrict*.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#1917: a defeated grabber releases its captives`).

### Task 4: AI candidates and card text

**Files:** Modify the Grab Strike candidate builder (Step 1 names the file: `agent-candidates.mjs` or the strike-candidate assembly) and the strike card text; **call-through lines only** in `dungeon-combat.mjs`. Test: `tests/grab-second-creature-ai.test.mjs`.

- [x] **Step 1 (live gate, read-only):** find where the Grab Strike candidates are built and how the captive's name can reach the summary; paste on #1917.
- [x] **Step 2: Write the failing tests:** the summary says "releases <captive>" when the limb is occupied by a different creature; a free Grab limb is preferred; no change for a creature holding nothing. FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/grab-second-creature-ai.test.mjs tests/agent-candidates*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#1917: the AI knows what a Grab releases`).

### Task 5: Wiring and live check

**Files:** Test `tests/grab-second-creature-wiring.test.mjs`; `docs/architecture.md` only if imports changed (`update-architecture-docs`).

- [x] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [x] **Step 3: Run:** the wiring test, Tasks 1-4 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** run `update-architecture-docs`; no new file or import expected.
- [x] **Step 6 (live, verification):** a creature with two Grab limbs grabs two PCs (both Grabbed); a third Grab with an occupied limb releases that captive and its Grabbed; kill the grabber and both lose Grabbed. Note results on the ticket. **Step 7: Commit** (`#1917: wire the grab release`). (skipped: live gate, left to the ops-verifier)

---

## Gate

- **Architecture impact:** none expected (no new file); Task 5 Step 5 confirms.
- **Deployment impact:** `scripts/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 6.
- **Owner-review points (spec):** (1) one limb holds one creature (the text says a grab uses "the body part it attacked with", read as exclusive, not stated outright); (2) Grapple-action holds stay one at a time because the module does not track free hands.
- **Design points (review notes):** a limb-less grab replaces only other limb-less holds (Task 2 Step 1 confirms against today's `single: true` behaviour); `endHold` is the seam #2805 reuses; `handleGrabConditionRemoved` stays record-only.
- **Ordering:** Tasks 1, 2, 3 in order, then 4, 5. #2805's plan depends on `endHold` (Task 1/3); `dungeon-strike-riders.mjs` seams overlap #2790's strike-target riders and #2792-#2795's last-strike follow-ups: run one at a time.
