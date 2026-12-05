# Corrupt Water Item Destruction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corrupt Water (Black Dragon Adult/Ancient, Scarhorn, Ilthuliak) becomes `auto`: each enemy within 90 ft carrying a liquid magic/alchemical item of lower level than the dragon makes a Will save; failed creatures' at-risk items are queued, and only items the GM ticks in a confirmation dialog are deleted. Nothing is destroyed without that confirmation.

**Architecture:** A #935 override entry (`scripts/npc-ability-overrides.mjs`) with a placed `emanation 90` shape, a new `targetFilter.requiresAtRiskLiquids`, and a new outcome effect kind `destroyLiquids` (`scripts/save-outcome-effects.mjs`) that does not delete: it pushes the creature's at-risk items onto a per-use queue (`ctx.queueDestruction`). After the executor's target loop in `scripts/dungeon-combat.mjs` (the `for (const target of targets)` loop in the NPC save-ability executor, ~line 21480), it opens one GM dialog from a new `scripts/item-destruction-dialog.mjs`, deletes only the ticked items, whispers owners, and posts the result card. Pure item selection lives in a new `scripts/liquid-items.mjs`. The dialog module takes every Foundry dependency by injection (pattern: `scripts/force-hostility-dialog.mjs`).

**Tech Stack:** Node ESM, vitest, Foundry v14 / pf2e 8.5.

**Spec:** `docs/superpowers/specs/2026-12-04-corrupt-water-item-destruction-design.md`

## Global Constraints

- Entry: `name: "Corrupt Water"`, `save: "will"`; DC read from each item (28, 31, 35 or 41), not the table. **Read the real item text of every creature that has it** (the four Black Dragon rows in `tests/fixtures/npc-save-ability-slice.json` ~line 6667+, Scarhorn, Ilthuliak) and copy `verifiedText` verbatim ("permanently befouls 10 cubic feet of liquid within 90 feet", "destroys liquid magic or alchemical items if they're of a lower level than the dragon", "a creature can attempt a ... save to protect liquids in its possession", "doesn't affect liquids in a creature's body"). One entry if the texts share the strings, otherwise one per differing text. Frequency once per day comes from the item's own `system.frequency` (`{ max: 1, per: "day" }`); the executor already spends it (~line 21440); do not add tracking.
- Descriptor: `shape: { areaType: "emanation", distanceFeet: 90 }` (a reviewed shape overrides the regex-derived single-target range, since `...reviewed.descriptor` is spread last in `parseSaveAbility`); `affectsAllies: false` (the dragon's enemies only; planner decision following the specifier's call); `targetFilter: { ..., requiresAtRiskLiquids: true }`; degrees: critical success and success `none`; failure and critical failure `effects: [{ kind: "destroyLiquids" }]`; `gmNote` on the use: "10 cubic feet of liquid within 90 feet is permanently befouled (undrinkable, can't support water-breathing life); apply to the environment by hand."
- `scripts/liquid-items.mjs` (pure): `isLiquidItem(item) -> boolean` — a consumable whose `system.category` is `potion` or `oil`, or whose traits include `elixir`, `potion` or `oil` (small frozen table `LIQUID_CATEGORIES`/`LIQUID_TRAITS`; the GM untick covers misclassification); `atRiskItems(actor, dragonLevel) -> Array<{ id, name, quantity, level }>` — every item on the actor (items in containers count: pf2e keeps them in the flat `actor.items` with a `containerId`) that is a liquid item with `system.level.value < dragonLevel` (equal level excluded; non-numeric level excluded); quantity from `system.quantity` (a whole stack is destroyed). Nothing about liquids inside a creature's body is touched.
- `npcAbilityExcludesTarget(descriptor, actor)`: when `descriptor.targetFilter.requiresAtRiskLiquids`, a target with no at-risk items is excluded (no save, reported "unaffected"); the dragon level is `combatant.actor.level` (extend the call/`ctx` to pass it; **discover** the current signature).
- `destroyLiquids` applier: for a failed target computes `atRiskItems(target.actor, dragonLevel)` and calls `ctx.queueDestruction({ target, items })`; it deletes nothing and returns a summary like "N liquid item(s) at risk". Without `ctx.queueDestruction` (any other caller) it throws, so `applyOutcomeEffects` reports "apply by hand" rather than silently deleting.
- Dialog (`scripts/item-destruction-dialog.mjs`): `destructionFormHtml({ entries, labels }) -> string` (pure; one section per failed creature, each at-risk item a pre-checked checkbox `data-item`/`data-actor` with name, quantity and level; escapes names), `readDestructionForm(root) -> Array<{ actorId, itemIds }>`, `confirmDestruction(entries, deps) -> Promise<Array<{ actorId, itemIds }> | null>` (null on cancel/close), and `applyDestruction(selection, deps) -> Promise<{ destroyed: Array<{ actorId, name, quantity }>, failed: [...] }>` (deletes each ticked item via `deps.deleteItems(actorId, ids)`, a failure on one item is recorded and does not stop the rest, never throws). Only the GM client opens it.
- After confirmation: whisper each owning player (the actor's owners, GM excluded) what was destroyed, and post a GM-visible result card listing destroyed items (public card text names creatures and items, no DCs). Cancelling deletes nothing and notes "no items destroyed" on the card. If no creature failed, no dialog opens.
- The executor must `await` the dialog before returning its result so the turn card reflects the outcome; a dialog that is never answered must not wedge the AI turn forever: give it the executor's existing timeout convention (**discover** `NPC_ABILITY_SAVE_TIMEOUT_MS` style; treat a timeout as cancel and note it).
- Non-goals: environmental liquid, destroying anything unconfirmed. The existing grammar and every other effect kind unchanged.
- #935 audit: the Corrupt Water rows (`unparsedInline` -> `auto`/`override`; four Black Dragon rows plus Scarhorn/Ilthuliak if they appear in the audit) and the summary entry move; **regenerate** `tests/fixtures/npc-save-ability-audit.json` the way #1097/#1607 did (find the generator in the audit test), review that only these rows and counters move, and move the ratchet constants.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: two new files (`scripts/liquid-items.mjs`, `scripts/item-destruction-dialog.mjs`) imported from `dungeon-combat.mjs`/`save-outcome-effects.mjs`: run `update-architecture-docs` in the same PR (Task 3). Deployment impact: none (`scripts/`, `lang/`, tests only).

## Review Focus

- An item of equal level to the dragon, a non-liquid item, and a non-numeric-level item are never at risk (Task 1 tests).
- A creature with no at-risk items makes no save and queues nothing (Task 2 test).
- Success protects every liquid; failure queues all of that creature's at-risk items; nothing is deleted before confirmation (Task 2 tests).
- Unticking an item keeps it; cancelling deletes nothing; a failed deletion of one item does not stop the others (Task 3 tests).
- A dialog that is closed or times out never leaves the AI turn hanging (Task 3 test).

---

### Task 1: Pure liquid selection

**Files:**
- Create: `scripts/liquid-items.mjs`
- Test: `tests/liquid-items.test.mjs` (new)

**Interfaces:**
- Produces: `isLiquidItem(item)`, `atRiskItems(actor, dragonLevel)` as specified in Global Constraints; also `LIQUID_CATEGORIES`, `LIQUID_TRAITS` frozen arrays.

- [x] **Step 1: Write failing tests**: potion/oil category items and elixir/potion/oil-trait items are liquid; a scroll, a weapon and a non-consumable with an `oil` trait on a non-consumable type are not; level strictly below the dragon's only (equal excluded, higher excluded, missing level excluded); quantity carried through; items with `containerId` count; an actor with no items or a malformed actor yields `[]`; a real alchemical-elixir fixture shape and a real potion shape (copy from the pf2e pack JSON used elsewhere in tests, or hand-build with the same `system` fields and say so).
- [x] **Step 2: Run** `npx vitest run tests/liquid-items.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** both functions and tables.
- [x] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts/liquid-items.mjs tests/liquid-items.test.mjs && git commit -m "#1610: liquid item selection"`

### Task 2: Entry, target filter and queueing effect

**Files:**
- Modify: `scripts/npc-ability-overrides.mjs` (entry), `scripts/dungeon-combat.mjs` (`npcAbilityExcludesTarget` filter, executor `queueDestruction` collection), `scripts/save-outcome-effects.mjs` (`destroyLiquids` kind, header comment, `describeOutcomeEffect`), `tests/fixtures/npc-save-ability-slice.json` (expectations)
- Test: `tests/npc-ability-overrides.test.mjs`, `tests/dungeon-combat-npc-save-outcomes.test.mjs`, `tests/save-outcome-destroy-liquids.test.mjs` (new)

**Interfaces:**
- Consumes: `atRiskItems` (Task 1).
- Produces: the override entry; effect kind `{ kind: "destroyLiquids" }`; the executor collects `queue: Array<{ target, items }>` and exposes it after the loop (consumed by Task 3).

- [x] **Step 1: Write failing tests**: all Corrupt Water creatures (real texts) resolve via `parseSaveAbility` to `mode: "auto"`, `family: "override"`, each with its own DC and `save: "will"`, shape emanation 90, `affectsAllies: false`; a changed `verifiedText` does not match; a target with no at-risk items makes no save; a target with at-risk items rolls Will, success queues nothing and failure/critical failure queue exactly that creature's at-risk items; `destroyLiquids` without `ctx.queueDestruction` throws (reported "apply by hand", nothing deleted); `describeOutcomeEffect` text; no item is deleted anywhere in this task's code paths.
- [x] **Step 2: Run** `npx vitest run tests/npc-ability-overrides.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs tests/save-outcome-destroy-liquids.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the entry (reviewer comment: DCs, why the shape is overridden, enemies only, whole stack, containers count, GM note), the filter, the queue and the effect kind.
- [x] **Step 4: Run** `npx vitest run tests/npc-ability*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat-npc*.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1610: Corrupt Water override and at-risk queueing"`

### Task 3: GM confirmation dialog, deletion, docs and audit

**Files:**
- Create: `scripts/item-destruction-dialog.mjs`
- Modify: `scripts/dungeon-combat.mjs` (open the dialog after the target loop, apply, whisper, card), `lang/en.json`, `tests/fixtures/npc-save-ability-audit.json` (regenerated), `docs/architecture.md`, `module.json`
- Test: `tests/item-destruction-dialog.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs`, the audit test

**Interfaces:**
- Consumes: the executor queue (Task 2).
- Produces: `destructionFormHtml`, `readDestructionForm`, `confirmDestruction`, `applyDestruction` (above).

- [ ] **Step 1: Write failing tests**: form HTML lists each failed creature with every at-risk item pre-checked and escapes names; `readDestructionForm` returns only ticked items; `applyDestruction` deletes exactly the ticked items, records a failed deletion and continues, returns the destroyed list with quantities; `confirmDestruction` resolves null on cancel/close and on timeout; end to end through the executor: confirming with one item unticked deletes the others, the owning player is whispered what was destroyed (not the GM), the card lists destroyed items; cancel deletes nothing and notes it; no failed creature -> no dialog; non-GM client never opens it.
- [ ] **Step 2: Run** `npx vitest run tests/item-destruction-dialog.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs` plus the audit test — Expected: FAIL.
- [ ] **Step 3: Implement** the dialog module (shell and confirm prompt follow `openForceHostilityDialog`), the executor wiring and lang keys (`Title`, `Intro`, `Confirm`, `Cancel`, `Destroyed` whisper, `NoneDestroyed`); regenerate the audit fixture; run the `update-architecture-docs` skill (new files and edges) and add one sentence on item destruction to the save-ability paragraph; bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 4: Run** `npx vitest run tests/item-destruction-dialog.test.mjs tests/liquid-items.test.mjs tests/npc-ability*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat-npc*.test.mjs` and the audit test, then the full `npx vitest run` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts lang tests docs module.json && git commit -m "#1610: GM-confirmed liquid item destruction for Corrupt Water"`

### Planner decisions (spec was silent)

- Pure selection and the dialog are separate files; the dialog takes all Foundry deps by injection (acyclic import graph, like `force-hostility-dialog.mjs`).
- The `destroyLiquids` effect only queues; deletion exists solely in `applyDestruction`, so no code path can destroy an item without the dialog.
- An unanswered or closed dialog counts as cancel (nothing destroyed), including on timeout.
- The worker sends the ticket to `verification` after merge: a live check needs a Black Dragon with Corrupt Water against a party carrying potions below and above its level (one saved, one failed), confirming with an untick, and cancelling. Serialize with #1607/#1608/#1609/#1103, which regenerate `tests/fixtures/npc-save-ability-audit.json`.
