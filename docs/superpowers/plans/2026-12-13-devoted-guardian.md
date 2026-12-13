# Devoted Guardian Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Champion or Fighter's Devoted Guardian gives one adjacent ward +1 AC (+2 for a tower shield) as a module-managed circumstance effect that lasts only while the guardian's shield stays raised and the ward stays adjacent.

**Architecture:** A new `scripts/devoted-guardian.mjs` holds the pure rules (requirement, ward choice, bonus, keep-alive check) and the Foundry half (apply, replace, remove). The feat is a reviewed entry pinned by name and description hash. The player card hooks on the acting client like Defensive Advance (`scripts/defensive-advance.mjs`); the AI gets a candidate; one re-check function runs from the shield, token-move, scene and combat events.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-devoted-guardian-design.md` (#2586, from the #2569 audit); builds on #1278 (`defensive-advance.mjs`) and #1688 (`creature-events.mjs`).

## Global Constraints

- Pin: feat `Devoted Guardian` (`feats/class/shared-class-feats/level-2/devoted-guardian.json`, traits `champion`, `fighter`, `actionType` action, `system.actions.value` 1, no rule elements), `descriptionHash` `0c1119de050f2d` (planner, `descriptionHash` on the 8.7.2 pack; the worker re-prints it in Task 1 Step 1). A changed text disables the entry and whispers the GM once. The cost is read with `featActionCost(item)`, never hard-coded.
- Lookup by the per-feat-item flag, because the feat is shared by two classes (do not key on class).
- The effect: circumstance bonus to `ac`, value 1, or 2 when the raised shield's `system.baseItem` is `tower-shield`; **no duration** (`duration: { unit: "unlimited", value: -1 }`); flag `flags.pf2e-dungeon-crawl.devotedGuardian = { guardianActorId, guardianTokenId, shieldId }`; slug `devoted-guardian`. One ward per guardian: a new use first removes the old one.
- Ward must be adjacent at the moment of use (`tokensAdjacent`, the helper the reaction code uses); never an enemy for the AI.
- The module does not hand-edit PF2e's own Raise a Shield effect or the shield.
- Foundry 14 only. Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2586, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| feat item | `type: "feat"`, `system.actionType.value: "action"`, `system.actions.value: 1`, `system.traits.value: ["champion","fighter"]` | prepared item on `actor.itemTypes.feat`; the worker prints it live in Task 1 Step 1 |
| held shield | shield item `system.baseItem` (`tower-shield`), `system.hp`, `system.hardness` | `actor.heldShield` (a prepared item); `.isRaised`, `.isBroken`/`.isDestroyed`; `actor.attributes.shield { raised, broken, destroyed, name, hardness }` (the same object `dungeon-combat.mjs` ~5326 reads); live-checked in Step 1 |
| raised state | pf2e `Effect: Raise a Shield` on the actor | `actor.itemTypes.effect` with `slug === "raise-a-shield"`; `isRaised` derives from it |
| event log | `{ current: [], previous: [] }` of events `{ kind, name, round, index }` | `getCreatureLog(combat, combatantId)` via `lastActionWas(log, { name })`; `kindOf` returns `other` for an unlisted type |
| positions | n/a | combatant `token` documents, `combat.scene.grid.size`, `tokensAdjacent(a, b, gridSize)` |

**Planner finding on the "last action" read:** no module code raises a shield for an AI actor (`grep` finds no `raiseAShield` outside `defensive-advance.mjs`), so the event log never records a Raise a Shield. Task 2 therefore reads the requirement as: shield currently raised **and** (the log's last event is named `raise-a-shield` **or** the log has no readable last event for this turn); a player's card carries the note "check your last action was Raise a Shield". Task 1 Step 1 prints what a player's shield raise leaves on the log and the PF2e Auto Action Tracker log (`TRACKER_NAMESPACE`), and records it on the ticket; if the tracker log names the last action, Task 2 reads it for a player.

## Review Focus

- A lowered, broken or unequipped shield, or no adjacent creature, offers nothing (Task 2).
- The ward gets +1, or +2 for a tower shield, and nothing stacks from a second guardian beyond PF2e's highest circumstance bonus (Task 1).
- Lowering the shield, breaking it, the ward moving out of adjacency, or either token leaving the scene or combat removes the effect and posts the reason (Task 3).
- A new use moves the effect; the AI never picks an enemy and picks the lowest AC, then lowest HP (Tasks 1, 2).
- A drifted text disables the feat (Task 1).

## Planner findings

- The log cannot show a Raise a Shield for an AI actor today (see above); the plan degrades to the raised-shield check plus a note rather than inventing an event.
- PF2e already derives `isRaised` from its own effect; the module removes only its own ward effect and never touches the shield.
- The effect needs no duration: the re-check function is the only expiry, so it must run on every event that can change adjacency or the shield (a missed event leaves the bonus on, so Task 3 lists them all).

---

### Task 1: Rules, effect and the pin

**Files:**
- Create: `scripts/devoted-guardian.mjs`
- Test: `tests/devoted-guardian.test.mjs` (new)

**Interfaces:**
- Produces: `DEVOTED_GUARDIAN = { name: "Devoted Guardian", descriptionHash: "0c1119de050f2d" }`; `isDevotedGuardian(item) => boolean` (name and hash); `wardBonus(shield) => 1 | 2` (2 for `system.baseItem === "tower-shield"`); `pickAiWard(candidates) => candidate | null` (allies only, lowest AC, then lowest HP, stable by id); `buildWardEffect({ guardian, ward, shield }) => effectSource`; `applyWard(combat, guardianCombatant, wardCombatant, deps?) => { applied, bonus }` (removes the guardian's previous ward effect first, then creates the new one on the ward actor); `removeWard(guardianActorId, reason, deps?)`.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** re-print the hash; on the live world print Herman Brightshield's feat item, `heldShield` (`system.baseItem`, `isRaised`), and the event log and Auto Action Tracker log after a shield raise; record on the ticket.
- [x] **Step 2: Write the failing tests:** `isDevotedGuardian` true for the real text, false for a one-word change; `wardBonus` returns 1 for a buckler and 2 for `tower-shield`; `pickAiWard` ignores enemies, prefers the lowest AC, breaks ties on lowest HP, and returns null for none; `buildWardEffect` has the +1/+2 `ac` circumstance rule element, unlimited duration and the guardian flag; `applyWard` removes the old ward effect and adds the new one (one effect per guardian). Fixtures carry the live shape (prepared shield with `isRaised`, flags) beside the pack shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/devoted-guardian.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2586): Devoted Guardian rules and ward effect`.

---

### Task 2: Offering the feat (player card and AI candidate)

**Files:**
- Modify: `scripts/devoted-guardian.mjs` (`devotedGuardianOffer(combat, combatant, deps?)`, `onDevotedGuardianCard(message, deps?)`), `scripts/dungeon-combat.mjs` (the AI candidate beside the other reviewed feat candidates, named by the worker after reading `computeCompositeVocabularyEntries` ~12096), `scripts/module.mjs` (register `registerDevotedGuardianHooks` beside line 1564), `lang/en.json` (card and prompt text)
- Test: `tests/devoted-guardian-offer.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `devotedGuardianOffer(...) => { ok, reason?, wards: [combatantId], note? }` (needs a raised, unbroken shield, a feat action cost within the actions remaining, at least one adjacent creature); the player path prompts a choice among adjacent creatures and the AI path uses `pickAiWard`, with a candidate cost from `featActionCost`.

- [x] **Step 1: Write the failing tests:** not offered with a lowered, broken or absent shield or no adjacent creature; offered with a raised shield and one adjacent ally; the "last action" read: last event `raise-a-shield` offers, an unreadable log offers with the note, a log whose last event is something else does not; the player card on the acting client (as `onDefensiveAdviceCard`: author is the user, active turn, not agent-controlled) applies the ward chosen; the AI candidate picks the lowest-AC ally and never an enemy; a ward not adjacent at use is refused.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/devoted-guardian-offer.test.mjs` FAIL.
- [x] **Step 3: Implement** (the card matcher mirrors `isDefensiveAdvanceMessage`: `flags.pf2e.origin.rollOptions` contains `origin:item:slug:devoted-guardian`, then the hash check on the item).
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2586): offer Devoted Guardian to players and the AI`.

---

### Task 3: Keeping it in step, architecture and version

**Files:**
- Modify: `scripts/devoted-guardian.mjs` (`recheckWards(scene, deps?)`, `registerDevotedGuardianHooks`), `docs/architecture.md` (only if imports change shape: run `update-architecture-docs`), `module.json` (`version`, `download`)
- Test: `tests/devoted-guardian-recheck.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `recheckWards(scene, deps?)`: for every ward effect on the scene's actors, `removeWard(guardianActorId, reason)` when the guardian's shield is not raised, broken or unequipped (`updateItem` on the shield or its Raise a Shield effect, `deleteItem`), the two tokens are no longer adjacent (`moveToken` or `updateToken` on either), either token left the scene (`deleteToken`) or the combat (`deleteCombatant`, `deleteCombat`); a short card names the reason.

- [x] **Step 1: Write the failing tests:** lowering the shield, breaking it, unequipping it, the ward stepping away, the guardian stepping away, either token deleted and the combat ending each remove the effect and post one card with the reason; the ward still adjacent with the shield raised keeps it; a second use moves the effect; a ward effect whose guardian actor no longer exists is cleaned up. Fixtures use live shapes.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/devoted-guardian-recheck.test.mjs` FAIL.
- [x] **Step 3: Implement** and register the hooks (`updateItem`, `deleteItem`, `moveToken`, `deleteToken`, `deleteCombatant`, `deleteCombat`); `recheckWards` is idempotent and never throws into a hook.
- [x] **Step 4: Run to verify they pass.** Run `npx vitest run tests/devoted-guardian.test.mjs tests/devoted-guardian-offer.test.mjs tests/devoted-guardian-recheck.test.mjs tests/defensive-advance.test.mjs tests/module-manifests.test.mjs` (plus any `tests/defensive-advance*` neighbours). PASS; one full suite on the branch before the PR.
- [x] (skipped: versions are assigned at merge time, #2386; architecture docs refreshed) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; refresh `docs/architecture.md` if the import graph changed.
- [x] **Step 6: Commit** `feat(#2586): keep Devoted Guardian wards in step (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2586, stays open").

---

## Gate

- **Architecture impact:** none expected beyond one new `scripts/` file; Task 3 runs `update-architecture-docs` and commits any change in the same PR.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** on Herman Brightshield, Raise a Shield then use Devoted Guardian on an adjacent ally: the ward shows +1 AC (+2 with a tower shield) and a card; lower the shield, move the ward away, or end the combat: the effect goes with a reason card; use it on a second ally: the first loses it.
- **Owner-review points:** (1) the "last action" read cannot see an AI's shield raise today, so the AI offer rests on a raised shield, and a player's card carries the note unless the tracker log names the action; (2) the AI ward choice (lowest AC, then lowest HP) is the spec's call.
