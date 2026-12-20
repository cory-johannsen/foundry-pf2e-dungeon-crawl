# A Grab Ends When the Grabber Can No Longer Hold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a grabber is defeated, leaves the combat or gains Unconscious, every creature it holds is released: the record, the carry block and the Grabbed/Restrained the grab applied go, and effects that last while held end with them.

**Architecture:** #1917's plan (`docs/superpowers/plans/2026-12-19-grab-second-creature.md`) builds the one release helper `endHold` in `scripts/dungeon-strike-riders.mjs` and, in its Task 3, makes a defeated grabber release its captives through it. This plan adds the two other triggers (the Unconscious condition, and a combatant deleted from the combat), a release line on the chat card, and the tests. The dependent effects (Smothering Grasp's Blinded and Remaining Air) already end when the last Grabbed or Restrained condition is deleted (`scripts/while-grabbed.mjs`, #2371), so no per-effect code is added.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-grab-ends-with-grabber-design.md` (#2805; builds on #1917)

## Global Constraints

- **Ordering:** implement only after #1917's Tasks 1 and 3 have merged (`endHold`, the recorded `condition`, and the defeated-grabber release exist). If `grep -n "export async function endHold" scripts/dungeon-strike-riders.mjs` finds nothing, stop and tell the dispatcher.
- **Owner ruling (2026-12-19), the module's rule:** a hold ends when the grabber is defeated, leaves the combat, or gains Unconscious. Paralyzed and every other condition do not release. A grabber that wakes does not get its hold back.
- Only the condition the grab applied is removed, and only if no other grabber's record still holds the captive (the `endHold` contract). A Restrained from another source stays.
- The release line, exactly: `<victim> is released: <grabber> can no longer hold it.` One per released captive.
- Swallowed creatures and effects with their own held-by logic are untouched.
- New code goes in `scripts/dungeon-strike-riders.mjs` or a small new module, never new logic in `scripts/dungeon-combat.mjs` (#2388); hook registrations go in `scripts/module.mjs`.
- Runtime change: a world reload; no `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| grab store | `combat.flags[MODULE_ID]` grabs object `{ [grabberId]: { targets: [{ targetId, targetActorUuid, limb, round, impaled?, carry?, condition? }] } }`; a legacy entry has no `condition` | n/a | #1917's plan live-shape table; `readGrabs`/`grabEntriesOf` in `scripts/dungeon-strike-riders.mjs` |
| the created condition | `createItem` hook gets an `item` with `type: "condition"`, `slug`, `actor` (`item.actor ?? item.parent`) | n/a | `handleGrabConditionRemoved` reads `item.type`, `item.slug`, `item.actor ?? item.parent` the same way |
| combatants | `combat.combatants` a collection; each has `id`, `actor`, `isDefeated`, `name` | n/a | existing grab code (`Array.from(combat.combatants ?? [])`) |
| actor conditions | `actor.itemTypes.condition` items with `slug` and `value`; `actor.getCondition(slug)` | n/a | `while-grabbed.mjs isHeld` |
| `deleteCombatant` | the hook arg is the deleted combatant with `id` and `parent`/`combat` (the combat) | n/a | `scripts/module.mjs` hooks at the `deleteCombatant` registrations read `combatant.parent?.id ?? combatant.combat?.id` |

Fixtures in every task carry the live shape (a collection-like `combatants`, condition items with `slug`) alongside the plain object shape.

## Review Focus

- The grabber gains Paralyzed or Stunned: nothing is released. Task 1.
- The grabber gains Unconscious while two captives are held, one also held by a second grabber: both records go, only the singly held captive loses its condition. Task 1.
- The grabber is deleted from the combat (not defeated): its captives are released; a deleted captive only drops its own entry. Task 2.
- A grabber already defeated and then Unconscious (double trigger): no second line, no error. Task 1.
- The grabber wakes: no hold returns, no record reappears. Task 1.

---

### Task 1: Release on Unconscious

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (new `handleGrabberUnconscious`, new `announceRelease` helper)
- Modify: `scripts/module.mjs` (a `createItem` registration beside the existing condition ones, wrapped so a failure never blocks the others)
- Test: `tests/grab-ends-with-grabber.test.mjs` (create)

**Interfaces:**
- Consumes: `endHold(combat, grabberId, entry, { restoreCaptive, removeCondition })` from #1917.
- Produces: `export async function handleGrabberUnconscious(item, { combats = globalThis.game?.combats, isGm = globalThis.game?.user?.isGM, announce } = {}): Promise<number>`: for an `item` that is a condition with slug `unconscious`, finds every combat where a combatant's actor is `item.actor ?? item.parent` and that combatant holds entries, runs `endHold` for each entry (default options), and posts one line per released captive through `announce(html)` (default: a chat message); returns the number of captives released. Active GM only; never throws; `0` for any other condition.
- Produces: `export function releaseLine(victimName, grabberName): string` returning the exact line in Global Constraints (names HTML-escaped).

- [x] **Step 1: Write the failing tests:** Unconscious releases every captive and removes Grabbed; a captive also held by a second grabber keeps its condition and the line is still posted for that captive's entry from this grabber; Paralyzed, Stunned, Prone and a non-condition item return 0 and change nothing; Restrained from another source stays (entry says `grabbed`); a legacy entry with no `condition` removes Grabbed as `endHold` does; a second Unconscious (or an already-defeated grabber) releases nothing and posts nothing; a non-GM client does nothing; `releaseLine` text and escaping; a grabber with no combat or entries returns 0. Mutation check: dropping the `slug === "unconscious"` test turns the Paralyzed case red.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/grab-ends-with-grabber.test.mjs`, expect FAIL (function missing).
- [x] **Step 3: Implement** both exports; register `Hooks.on("createItem", (item) => handleGrabberUnconscious(item).catch(...))` in `scripts/module.mjs`.
- [x] **Step 4: Run** the new file plus `tests/dungeon-strike-riders-grab-list.test.mjs tests/dungeon-combat-grab-state.test.mjs`, expect PASS.
- [x] **Step 5: Commit** `feat(#2805): a grabber falling Unconscious releases its captives`.

### Task 2: Release when the grabber leaves the combat

**Files:**
- Modify: `scripts/dungeon-strike-riders.mjs` (new `handleGrabberLeftCombat`)
- Modify: `scripts/module.mjs` (a `deleteCombatant` registration)
- Test: `tests/grab-ends-with-grabber.test.mjs`

**Interfaces:**
- Produces: `export async function handleGrabberLeftCombat(combatant, { isGm = globalThis.game?.user?.isGM, announce } = {}): Promise<void>`: runs `clearGrabsInvolving(combat, combatant.id)` (which, after #1917, ends a leaving grabber's holds through `endHold` and drops a leaving captive's own entry) and posts a release line for each captive released. Active GM only; never throws.

- [x] **Step 1: Write the failing tests:** a deleted grabber releases every captive, removes the condition unless another grabber holds it, and posts one line each; a deleted captive drops only its own entry, no line and no condition change; a combatant with no grab involvement does nothing; it works when `combatant.parent` is the combat and when only `combatant.combat` is set.
- [x] **Step 2: Run to verify failure.**
- [x] **Step 3: Implement** and register `Hooks.on("deleteCombatant", (combatant) => handleGrabberLeftCombat(combatant).catch(...))`.
- [x] **Step 4: Run** the new file, expect PASS.
- [x] **Step 5: Commit** `feat(#2805): a grabber leaving the combat releases its captives`.

### Task 3: Dependent effects and the defeat path, end to end

**Files:**
- Test: `tests/grab-ends-with-grabber-effects.test.mjs` (create); no production change expected.

- [x] **Step 1: Write the tests** with the real `endHold`, `handleGrabConditionRemoved` and `while-grabbed.mjs` over a live-shaped actor: Smothering Grasp's setup (a Grabbed condition, a Blinded effect and a Remaining Air effect flagged `saveOutcome.whileGrabbed`) loses both effects when the grabber is defeated, when it gains Unconscious, and when it is deleted from the combat; an effect from another source (an unflagged Blinded) stays; a defeated captive removes only its own entry and no condition (the captive is gone); a grabber that wakes (the Unconscious condition removed) has no record and the captive stays free. A release line is posted once per captive in each path.
- [x] **Step 2: Run:** `npx vitest run tests/grab-ends-with-grabber-effects.test.mjs`, expect PASS; if the sweep does not run after `endHold`'s condition removal, fix the seam in `endHold`'s caller (the deleted condition item must reach the `deleteItem` hook path), not in `while-grabbed.mjs`.
- [x] **Step 3: Commit** `test(#2805): effects that last while held end with the hold`.

### Task 4: The affected tests and the gate

**Files:**
- Modify: whichever of the 35 test files that reference `clearGrabsInvolving`, `clearGrab`, `recordGrab` or `storeGrab` assert the old "condition stays on the victim" behaviour (the spec lists `tests/dungeon-strike-riders-grab-list.test.mjs`, `tests/dungeon-combat-grab-state.test.mjs`, `tests/dungeon-combat-liberating-step.test.mjs`, `tests/smothering-grasp-wiring.test.mjs`, `tests/npc-punishing-momentum-gate.test.mjs`, `tests/dungeon-combat-swallow-whole.test.mjs`; #1917's PR will already have changed the defeat-path ones)

- [x] **Step 1:** Run the whole group through the lock: `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run $(grep -rln "clearGrabsInvolving\|clearGrab\|recordGrab\|storeGrab" tests)` plus `tests/grab-ends-with-grabber*.test.mjs`. Expected: any failure is a test that asserts the old behaviour; update it to the new (the condition goes with the hold), never loosen an assertion that is about something else.
- [x] **Step 2:** Run the whole-`scripts/` scan guards and `tests/combat-module-cycles.test.mjs tests/dungeon-combat-reexports.test.mjs`, expect PASS. `docs/architecture.md`: no new file or import is expected; if `module.mjs` or the strike-riders imports changed, run `update-architecture-docs`.
- [x] **Step 3:** Open the PR, `Refs #2805, stays open` (no closing keyword), automerge with explicit `--subject/--body`, ticket to `in review` then `verification`. Deployment impact: `scripts/` change, a world reload. The ops-verifier checks live, in the zz scratch scope: a scratch grabber holding a scratch creature gains Unconscious and the Grabbed condition goes; then repeat with a defeated grabber and with a Smothering Grasp victim (the Blinded and Remaining Air effects end). (skipped: no push or PR in this run; the live check is left to the ops-verifier)

## Self-review

Spec design 1 (triggers) Tasks 1, 2 and #1917's Task 3; 2 (helper) #1917 Task 1; 3 (dependent effects) Task 3; 4 (defeated captive) Tasks 2, 3; 5 (no re-grab) Task 3; 6 (display) Tasks 1, 2; 7 (affected tests) Task 4; 8 left out.

## Review notes

- The spec says dependent effects end "via #933's `whileCondition`". In the code the mechanism is the `while-grabbed.mjs` sweep (#2371), which fires when the last Grabbed or Restrained condition is deleted; `whileCondition` is the expiry entry of NPC-ability conditions and is not involved. The outcome the spec wants is the same.
- "Leaves the combat" has no trigger today (only the defeat path calls `clearGrabsInvolving`), so Task 2 adds the `deleteCombatant` hook.
- Ordering with #1917 is hard: this plan needs its `endHold`.
