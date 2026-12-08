# Petrifying Glance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automate Petrifying Glance (Basilisk and variants, five Dracolisks) as a start-of-turn reaction whose failed Fortitude save applies Slowed 1 for 60 s tagged `petrifyingGaze`, and drop the Gaze's untagged-Slowed note.

**Architecture:** Ten reviewed entries in `npc-reaction-overrides.mjs` (the #961 override table) carry a new `saveCondition` effect shape and are executable. `buildDerivedReactionDefs` copies the shape's params onto the derived def; `collectProximityReactionOptions` offers a `saveCondition` def without a Strike; `resolveProximityTurnReactions` routes it to a new `executeSaveConditionReaction`, which rolls the save through `rollNpcAbilitySaveDetailed` and applies the degree through `applyNpcAbilityDegree` with `sourceFamily: "petrifyingGaze"`.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-petrifying-glance-design.md` (#1646)

## Global Constraints

- Trigger `proximityStartTurn`, 30 ft, opponents only, reactor must see the target (existing `canTargetState` + `hasLineOfSight` gates); one reaction per round (existing).
- Save: Fortitude, DC from each item's inline `@Check` (20 Basilisk MC and Stonemaker, Basilisk BB 20, Freshly Bloomed 25, Eylthia's 23, five Dracolisks 26). Failure and critical failure: Slowed 1, 60 s, `sourceFamily: "petrifyingGaze"`. Success and critical success: nothing.
- Sight: the item's `visual` trait means a blinded target is never offered the reaction (and so rolls no save); the Basilisk (Menace Under Otari) text has no `visual` trait, so sight is not required there. Unreadable blind state counts as not seeing.
- A target already carrying any Slowed with value >= 1 is not offered the reaction (Slowed does not stack; the Gaze reads the existing tag).
- Entries are text-guarded; a changed text disables the entry. Glance never applies to allies; a spell's Slowed never petrifies (Gaze's existing tag rule).
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code and fixtures only. The worker moves #1646 to `verification` (open) after merge; merging with explicit `--subject/--body` containing only "Refs #1646". Live check: a Basilisk and a PC token ending a turn change.

## Architecture impact

None, no file added or rewired (all edits are within existing files; if the builder adds one, run the `update-architecture-docs` skill).

## Planner decisions

- **Entry shape:** one entry per distinct text, keyed by the lowercase item name `petrifying glance`. `NPC_REACTION_OVERRIDES` is a `Map` keyed by name, so it cannot hold several entries under one key. Planner decision: allow an entry to be an **array**; `findReactionOverride` returns the first element whose `verifiedAgainstSubstring` is in the text. The existing two entries stay single objects (accepted by the same function).
- **Three guard strings** (plain text after `stripHtml`, verified against the real items) cover all ten texts, one array element each: `"If it fails, it's Slowed 1 for 1 minute as its body slowly stiffens"` (Basilisk MC, Freshly Bloomed, Eylthia's, Stonemaker: 4), `"If it fails, it becomes Slowed 1 for 1 minute as its body stiffens"` (five Dracolisks: 5), `"it gains the Slowed 1 condition for 1 minute as its body slowly stiffens"` (Basilisk BB: 1). Each element carries `trigger: { kind: "proximityStartTurn", params: { rangeFeet: 30 } }` (the BB prose trigger is not parsed by the grammar, so the override supplies it for all three).
- **Effect params:** `{ shape: "saveCondition", params: { save: "fortitude", failureConditions: [{ slug: "slowed", value: 1, durationSeconds: 60, sourceFamily: "petrifyingGaze" }], requiresSightIfVisual: true } }`. The DC is not in the entry: it is read from the item at execution time with the same `@Check` regex `parseSaveAbility` uses (`/@Check\[([^\]]+)\]/`, then `parseCheck`). The `visual` trait comes from `item.system.traits.value`.
- **Sight and stacking checks are applied at collection time**, so a target that cannot be affected does not cost the reactor its reaction.
- **Tag constant:** export `GAZE_FAMILY` from `scripts/npc-aura-linked-abilities.mjs` (currently module-private, line 59) and import it where the entry is built, so the two cannot drift.

## Review Focus

- Blinded target vs a `visual` Glance: not offered; vs the BB Basilisk: offered (Task 3).
- Target already slowed (any source): not offered (Task 3).
- Ally of the reactor starting a turn: not offered (existing opponents gate; one assertion in Task 3).
- Critical failure and failure both apply the tagged Slowed; success and critical success apply nothing (Task 4).
- A text that differs by one word from each of the three guards: no entry, so not offered (Task 1).

### Task 1: Table entries

**Files:**
- Modify: `scripts/npc-reaction-overrides.mjs` (`NPC_REACTION_OVERRIDES`, `findReactionOverride`), `scripts/npc-reaction-triggers.mjs` (`EXECUTABLE_SHAPES`), `scripts/npc-aura-linked-abilities.mjs` (export `GAZE_FAMILY`)
- Test: `tests/npc-petrifying-glance.test.mjs`

**Interfaces:**
- Produces: `NPC_REACTION_OVERRIDES.get("petrifying glance")` is an array of three entries (see Planner decisions); `findReactionOverride(item)` accepts a single entry or an array and returns the first matching element or null; `EXECUTABLE_SHAPES` includes `"saveCondition"`; `classifyReactionItem(item)` for each real Glance text returns `{ trigger: { kind: "proximityStartTurn", params: { rangeFeet: 30 } }, effect: { shape: "saveCondition", ... }, executable: true, override: true }`.

- [x] **Step 1: Write the failing tests.** Build the real ten items from `~/pf2e-data/packs/pf2e` into a new fixture `tests/fixtures/npc-petrifying-glance-items.json` (name, `system.actionType`, `system.traits.value`, `system.description.value`, creature). For each: `classifyReactionItem` is executable `saveCondition` with save `fortitude`; the three guard groups each match exactly their texts (count 4, 5, 1) and never another group's; a one-word change in the guard sentence returns `override: false` and `executable: false`; the two pre-existing entries (`avenging bite`, `trip up`) still classify as before; `EXECUTABLE_SHAPES` still includes `counterStrike`; `character-reaction-feats` is unaffected (see Step 4).
- [x] **Step 2: Run** `npx vitest run tests/npc-petrifying-glance.test.mjs` → FAIL.
- [x] **Step 3: Implement** the array-capable `findReactionOverride`, the three entries, the shape name in `EXECUTABLE_SHAPES`, and the exported constant.
- [x] **Step 4: Run** the new test plus `tests/npc-reaction-triggers.test.mjs tests/character-reaction-feats.test.mjs tests/character-reaction-audit.test.mjs tests/character-reaction-coverage.test.mjs`. `character-reaction-feats.mjs` builds its executable set as `EXECUTABLE_SHAPES + saveBonus`, so characters would wrongly gain `saveCondition`: change `CHARACTER_EXECUTABLE_SHAPES` to subtract `"saveCondition"` and assert in `tests/character-reaction-feats.test.mjs` that a character item classified as `saveCondition` is not executable → PASS.
- [x] **Step 5: Commit** `git add -A && git commit -m "#1646: Petrifying Glance override entries and saveCondition shape"`

### Task 2: Derived def carries the shape

**Files:**
- Modify: `scripts/npc-reaction-triggers.mjs` (`buildDerivedReactionDefs`)
- Test: `tests/npc-petrifying-glance.test.mjs`

**Interfaces:**
- Produces: for a `saveCondition` effect the derived def has `shape: "saveCondition"`, `saveCondition: effect.params` (the params object), `limb: null`; counter-Strike defs are unchanged (no `shape` key added to them).

- [ ] **Step 1: Write the failing test:** `buildDerivedReactionDefs(actor)` for an actor holding the real Basilisk item returns one def with `derived: true`, `triggers: ["proximityStartTurn"]`, `shape: "saveCondition"`, `saveCondition.save === "fortitude"`; the Warg's Avenging Bite def has no `shape`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1646: derived reaction def carries the saveCondition params"`

### Task 3: Offering the reaction

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`collectProximityReactionOptions`)
- Test: `tests/dungeon-combat-npc-proximity-reactions.test.mjs`

**Interfaces:**
- Consumes: Task 2's def.
- Produces: for `def.shape === "saveCondition"` the collector skips `strikeReactionAt` and pushes `{ reactor, def, ctx: { item, actionSlug: null, triggerIndex: null, point } }` only when: the trigger is `proximityStartTurn` within `params.rangeFeet` with line of sight (existing code path); the target is not blind when `item.system.traits.value` includes `"visual"` (a pure helper `glanceBlocked(targetActor, item)` in the same file, true when the actor has the `blinded` condition or its state cannot be read); and the target has no `slowed` condition with value >= 1.

- [ ] **Step 1: Write the failing tests** (the file's existing fakes): a Basilisk reactor and a PC subject within 30 ft with line of sight → one option with `def.shape === "saveCondition"`; at 35 ft → none; an ally subject → none (the reactor's own side); a blinded subject vs a `visual` Glance → none, vs the BB text (no visual trait) → one option; a subject already `slowed` 1 → none; a reactor whose reaction is used → none; a Warg's counter-Strike option is unchanged by this change.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the branch and `glanceBlocked`. **Step 4: Run** the file → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1646: offer Petrifying Glance at start of turn"`

### Task 4: Executing it

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`resolveProximityTurnReactions` dispatch, new `export async function executeSaveConditionReaction(combat, chosen, target, decision, deps = {})`)
- Test: `tests/dungeon-combat-npc-proximity-reactions.test.mjs`

**Interfaces:**
- Consumes: `rollNpcAbilitySaveDetailed`, `applyNpcAbilityDegree`, `markReactionUsed`, `postReactionChat`, `reactionDecisionNote` (all existing in `dungeon-combat.mjs`); `deps.rollSave` and `deps.applyDegree` are test seams defaulting to the first two.
- Produces: `resolveProximityTurnReactions`'s executor lambda dispatches `chosen.def.shape === "saveCondition"` to `executeSaveConditionReaction`, before the `INVOKING_REACTION_KINDS` and counter-Strike branches. `executeSaveConditionReaction` marks the reaction used, reads the DC from the item's first `@Check` (return `{ performed: false }` without spending when absent), builds a descriptor `{ save, dc, traits: item.system.traits.value, rollOptions: [], area: false }`, rolls the save for the target, and on `failure`/`criticalFailure` calls `applyDegree(combat, reactor, item, target, { none: false, conditions: def.saveCondition.failureConditions, penalties: [], immuneSeconds: null }, { dc })`; posts a chat card with the degree; never throws; returns `{ outcome }`.

- [ ] **Step 1: Write the failing tests:** failure and critical failure each call the applier once with Slowed 1, 60 s, `sourceFamily: "petrifyingGaze"`; success and critical success apply nothing; the DC passed to the roll is the item's (20/25/23/26 cases parametrised from the fixture); the reaction is marked used; an item without a `@Check` returns `performed: false` and does not mark the reaction used; a thrown roll is swallowed and logged; `resolveProximityTurnReactions` end to end (fake combat, real defs from the fixture) runs the Glance for a Basilisk and leaves a Warg's counter-Strike path untouched.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `tests/dungeon-combat-npc-proximity-reactions.test.mjs tests/npc-reaction-proximity.test.mjs` → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1646: execute Petrifying Glance as a tagged-Slowed save"`

### Task 5: Close the loop with the Gaze, audits, gate

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs` (Petrifying Gaze entry), `scripts/dungeon-combat.mjs` (`untaggedPriorNote` use at ~22252), `tests/fixtures/npc-other-reaction-audit.json`, `tests/npc-reaction-other-coverage.test.mjs`, `tests/npc-aura-linked-abilities.test.mjs`, `tests/dungeon-combat-npc-save-outcomes.test.mjs`, `module.json`

- [ ] **Step 1: Write the failing tests:** the Gaze descriptor has no `untaggedPriorNote`; a Gaze failure against a target with an untagged Slowed adds no GM note and does not petrify; a Gaze failure against a Slowed tagged by a Glance application (build the target through `applyNpcAbilityCondition`'s tag, `flags.pf2e-dungeon-crawl.sourceFamily === "petrifyingGaze"`) petrifies; an untagged (spell) Slowed never petrifies.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement:** delete `untaggedPriorNote` from the Gaze entry and its reviewer comment sentence, and remove the `descriptor.untaggedPriorNote` branch and `actorHasUntaggedPrior` if nothing else uses them (grep first; keep the helper if used).
- [ ] **Step 4:** Regenerate the reaction audit golden with the coverage test's own generator command (see its header comment; run it with the pf2e data dir) and check `git diff --stat tests/fixtures/npc-other-reaction-audit.json` changes only the ten Glance rows (`effect: "saveCondition"`, `offered: true`) and the `offered` count (+10) in `counts`; raise the floor constant in `tests/npc-reaction-other-coverage.test.mjs` to the new offered count.
- [ ] **Step 5:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.151 when planned).
- [ ] **Step 6: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 7: Commit** `git add -A && git commit -m "#1646: Gaze note removed, reaction audit and version bump"`; open the PR "Refs #1646"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
