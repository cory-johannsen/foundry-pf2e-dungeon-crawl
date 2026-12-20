# End a Stance When Its Requirement Is Violated Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An active stance ends, with a whisper, when a later change violates its requirement; unreadable states, stances with no table entry, Rough Terrain Stance and the other six unreadable stances never end this way.

**Architecture:** New `scripts/stance-requirement-watch.mjs` holds the pure decisions (which changes matter, what to check); `scripts/module.mjs` registers the hooks. After a short settle it re-reads the actor, finds the active stance effect (`isStanceEffect`), looks up its table entry and calls #3124's evaluator.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-stance-ends-when-requirement-violated-design.md (#3129)`

**Depends on:** #3123 (`scripts/stance-guard.mjs`) and #3124 (`scripts/stance-requirements.mjs`, table, message builder) merged. The plan for #3124 is `2026-12-19-stance-requirements.md`; use its names.

## Global Constraints

- Trigger set: `updateItem`, `createItem` and `deleteItem` for `weapon`, `armor`, `shield` and `equipment` items when the change touches `system.equipped` (carry type, hands held, slot) or removes the item; `createItem` and `deleteItem` for the `fatigued` and `encumbered` condition items; `updateActor` when `system.traits` changed.
- The check: find the actor's active stance effect (`isStanceEffect`), map it to the feat and table entry (hash-pinned; drifted text = off), call `evaluateStanceRequirement`; only `ok === false` ends it. `ok === null`, no entry, Rough Terrain Stance and the six other unreadable stances (`NOT_ENFORCEABLE_STANCES`) never end.
- Only the client of the user who made the change acts (the hook's `userId` equals `game.user.id`), as the guard does, so it runs once and may delete the actor's items.
- Settle: the check runs after one animation frame and re-reads the actor then (specifier's usability call), so a stow-and-draw swap in two updates does not end the stance on the middle state. A second change inside the settle window shares one check (debounce per actor).
- Whisper to GMs and owner, in #3124's message form: "<Feat> ended: it needs you <requirement>, but <failed fact>." (a new `stanceEndedMessage(featName, result)` beside `stanceRequirementMessage`). One whisper per ended stance.
- Players' and the module's own stance effects both; the AI's stance offers are unchanged. No automatic re-entry (RAW: re-entering takes an action).
- Runtime change (`scripts/`): world reload. No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/plain shape | How checked |
|---|---|---|---|
| hook args | `updateItem(item, changes, options, userId)`; `changes.system.equipped` is a partial diff (dot-keys flattened as a nested object); `createItem/deleteItem(item, options, userId)` | n/a | Foundry 14 document hooks; the guard's `createItem` registration in `scripts/module.mjs` is the pattern |
| condition items | `type: "condition"`, `system.slug` `fatigued` / `encumbered` | same | existing condition helpers |
| equipped | `system.equipped { carryType, handsHeld, inSlot }` | same | #3124 table |
| stance effect | `type: "effect"`, trait `stance` in `system.traits.value` or on the origin feat; `system.context.origin.item` uuid | pack effect | `isStanceEffect` |

Fixtures carry the live hook shapes (a partial `changes.system.equipped` diff, a condition item) beside whole-item shapes.

## Review Focus

- A two-update weapon swap ending in a valid state keeps the stance. Task 2.
- A change by another user's client does nothing on this client. Task 2.
- Gaining Fatigued ends Duelist's Form; becoming Encumbered ends Stellar Dance; donning armor ends Crane Stance; stowing the required weapon ends Dueling Dance. Task 2.
- A change to an unrelated item (a potion) triggers no check. Task 1.
- Two stance effects on one actor (a transient state before the guard runs) do not crash the watcher. Task 2.

---

### Task 1: Which changes matter

**Files:**
- Create: `scripts/stance-requirement-watch.mjs`
- Test: `tests/stance-requirement-watch.test.mjs`

**Interfaces:**
- Produces: `relevantChange(kind: "create"|"update"|"delete", item, changes?): boolean`; `relevantActorChange(changes): boolean`; `stanceEndedMessage(featName, result): string`; pure.

- [x] **Step 1: Write the failing tests:** `relevantChange` is true for an `equipped.carryType` or `handsHeld` update on a weapon/armor/shield/equipment item, for a delete of such an item, for create/delete of a `fatigued` or `encumbered` condition, false for a potion, for a weapon name change and for any other condition; `relevantActorChange` true for a `system.traits` diff only; the message names the feat and the failed fact.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#3129): which changes can violate a stance requirement`.

### Task 2: The watcher

**Files:**
- Modify: `scripts/stance-requirement-watch.mjs` (add `handleStanceRelevantChange(actor, userId, deps)`: guards on `userId`, debounces per actor, waits `deps.settle()` (default one `requestAnimationFrame`, a resolved promise when absent), re-reads, finds the stance effect and entry, evaluates, on `ok === false` deletes the effect and posts the whisper; returns `"skipped" | "none" | "ended" | "failed"`, never throws; `deps`: currentUserId, originOf, table, post, settle), `scripts/module.mjs` (register the hooks: one `Hooks.on` per kind, each delegating in one line)
- Test: `tests/stance-requirement-watch.test.mjs` (extend), `tests/stance-guard.test.mjs` (unchanged and green)

- [x] **Step 1: Write the failing tests:** each case in Review Focus with a stub actor and stub `deps`; donning armor ends a Crane Stance effect and posts one whisper; an unreadable state and a stance with no entry end nothing; Rough Terrain Stance never ends; a swap in two calls inside the settle keeps the stance; `userId` mismatch returns `"skipped"`.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** both files plus `tests/stance-requirements.test.mjs tests/stance-guard.test.mjs`, PASS. **Commit** `feat(#3129): end a stance when its requirement is violated`.

### Task 3: Docs and gate

- [x] **Step 1:** Run `update-architecture-docs` (new `scripts/stance-requirement-watch.mjs`, imported by `module.mjs`).
- [ ] **Step:** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` together with the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs`; green. PR "Refs #3129, stays open" (no closing keyword), automerge with explicit `--subject/--body`; #3129 to `in review`, then `verification`. Deployment impact: `scripts/`, a world reload. The ops-verifier checks live in the zz scratch scope: a character in Crane Stance dons armor and the stance ends with the whisper.

## Self-review

Spec design 1 Task 1-2; 2 Task 2; 3 Task 2; 4 Task 2; 5 Task 1; 6 Global Constraints. Testing paragraph: Task 2.

## Review notes

- Setting hooks for `updateItem` fire on every item change; `relevantChange` is the cheap filter that keeps the cost down.
- The settle is one frame; if live play shows swaps taking longer, widen it in a follow-up.
