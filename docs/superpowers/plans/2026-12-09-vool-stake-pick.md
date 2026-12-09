# Vool's Wooden Stake Pick: Break and Repair Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model Vool's wooden stake pick breaking on a critical failure (the AI stops using it) and Instinctual Tinker's second mode that repairs it with a flat Crafting DC 20 check.

**Architecture:** A new pure module `scripts/vool-stake-pick.mjs` holds the reviewed entry match (item name plus action-text hash from `data/vool-stake-pick.json`), the break rule and the broken-state reads. `parseCheckHeal` stops discarding the stake-pick tail and reports it as `stakePick: { dc: 20 }`. `scripts/dungeon-combat.mjs` wires four seams: the Strike post-roll seam (break), a manual attack-roll `createChatMessage` handler (break), `strikeUsable` (skip), and the checkHeal candidate/apply path (repair mode). A `deleteItem` handler clears the flag when a GM deletes the effect.

**Tech Stack:** Foundry VTT 14, PF2e 8.5, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-vool-stake-pick-design.md` (#1249; builds on #1176)

## Global Constraints

- The break fires only on a critical failure Strike with the reviewed pick, on a reviewed Vool; drifted action text disables both break and repair.
- Repair: flat Crafting DC 20 (no Fortitude DC, no level gate, no `repairLimit`), the check's standard degrees; success or critical success clears the break; failure or critical failure leaves it with NO self-damage.
- Repair mode is offered only while `pickBroken` is set and the actor carries the Instinctual Tinker action; it shares that action's normal 2-action cost.
- The #1176 construct and hazard Tinker is unchanged.
- The break persists past combat. The "broken" effect is NOT tagged `agentSelfEffect` (that tag is swept at combat end by `cleanupAgentSelfEffectsPass`); tag it `flags.pf2e-dungeon-crawl.pickBrokenEffect: true` instead. This deviates from the spec's "agent-tagged" wording on purpose, for the persistence the spec requires.
- Foundry 14 only; no other creature's weapon is touched.
- Deployment impact: none. Architecture impact: a new `scripts/` file, so Task 5 runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse).

## Review Focus

- Critical failure on a second Strike while already broken: no duplicate effect, no second write.
- A hit, a miss and a plain failure: never break the pick.
- A different creature with an item named like the pick, or Vool with drifted text: nothing happens.
- A GM deletes the "broken" effect by hand: the flag clears and the pick is usable again.
- Repair offered with the pick intact, or on a Tinker without the stake-pick tail (Morlock, Warped Brew Morlock): never.
- The same critical failure seen by both the module's Strike seam and the manual chat handler: broken once.
- The flag write fails: the Strike result still stands, a GM note is posted.
- Combat ends while broken: flag and effect survive; the next encounter's Vool still skips the pick.

---

### Task 1: Reviewed entry, fixture and pure helpers

**Files:**
- Create: `scripts/vool-stake-pick.mjs`
- Create: `data/vool-stake-pick.json`
- Create: `tests/fixtures/vool-stake-pick.json` (the real pf2e items copied from the Shades of Blood bestiary pack: Vool's "+1 Wooden Stake Pick" weapon item and "Wooden Stake Pick" action item; use `PF2E_SYSTEM_PACKS_DIR`, or `foundry-rest` against the live world if no local install)
- Test: `tests/vool-stake-pick.test.mjs`

**Interfaces:**
- Consumes: `descriptionHash` from `scripts/npc-prose-table.mjs`.
- Produces:
  - `STAKE_PICK_FLAG = "pickBroken"`, `STAKE_PICK_EFFECT_FLAG = "pickBrokenEffect"`.
  - `stakePickEntry(actor, table): { weapon, action } | null`: matches an actor holding the weapon named `table.weaponName` and the action named `table.actionName` whose `descriptionHash(system.description.value)` equals `table.descriptionHash`.
  - `breaksStakePick({ outcome, item, entry }): boolean`: true only for `outcome === "criticalFailure"` and `item.id === entry.weapon.id`.
  - `isPickBroken(actor, table): boolean`: `entry` found and the weapon's `pickBroken` flag is true.
  - `pickBrokenEffectSource(): object`: the descriptive effect, name "Wooden stake pick: broken", slug `pf2edc-stake-pick-broken`, unlimited duration, no rules, flag `pickBrokenEffect: true`.

- [ ] **Step 1: Write the failing tests** using the real fixture text:
  - `stakePickEntry` matches the fixture actor; returns null with drifted action text (change one word), with the weapon renamed, with the action missing, for `null`/non-actor input, and for an unrelated actor holding a weapon of the same name but no action.
  - `breaksStakePick` is true for `criticalFailure` on the pick and false for `failure`, `success`, `criticalSuccess`, a missing outcome, and a different item id.
  - `isPickBroken` reads the flag from either `item.getFlag` or `item.flags`, false when drifted.
  - `pickBrokenEffectSource()` has the slug, the module flag, no `agentSelfEffect` flag, and `system.duration.unit === "unlimited"`.
  - `data/vool-stake-pick.json` loads and its `descriptionHash` equals `descriptionHash(fixtureAction.system.description.value)`.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/vool-stake-pick.test.mjs`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement** the module and data file. `data/vool-stake-pick.json`: `{ "version": 1, "note": "#1249 ...", "weaponName": "+1 Wooden Stake Pick", "actionName": "Wooden Stake Pick", "descriptionHash": "<computed from the fixture>", "effectSlug": "pf2edc-stake-pick-broken" }`. Pure functions take the table as an argument (no fetch); a `loadStakePickTable()` mirrors `loadOstoviteTables` (cached, never rejects, empty table on failure which disables the feature).

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/vool-stake-pick.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/vool-stake-pick.mjs data/vool-stake-pick.json tests/fixtures/vool-stake-pick.json tests/vool-stake-pick.test.mjs
git commit -m "feat: reviewed Vool stake pick entry and break rule (Refs #1249)"
```

### Task 2: Break wiring, `strikeUsable`, and the break/clear handlers

**Files:**
- Modify: `scripts/vool-stake-pick.mjs` (add `applyStakePickBreak`, `clearStakePickBreak`)
- Modify: `scripts/dungeon-combat.mjs` (`strikeUsable` near line 9020; `rollAndApplyStrikeAtVariant` after `outcome` is computed near line 16755; new exported `handleManualStakePickBreak(message)` and `handleStakePickEffectDeleted(item)`)
- Modify: `scripts/module.mjs` (two `Hooks.on` lines: `createChatMessage` and `deleteItem`, with `#1249` comments)
- Test: `tests/vool-stake-pick-break.test.mjs`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces:
  - `applyStakePickBreak({ actor, item, entry }, deps): Promise<{ applied: boolean }>`: no-op when the flag is already set; otherwise `item.setFlag(MODULE_ID, "pickBroken", true)` then `actor.createEmbeddedDocuments("Item", [pickBrokenEffectSource()])`; a failure is logged and `deps.gmNote(text)` is called, never thrown.
  - `clearStakePickBreak({ actor, item }, deps): Promise<void>`: unsets the flag first, then deletes every effect carrying `pickBrokenEffect` (the delete handler re-entering is a no-op).
  - `handleManualStakePickBreak(message)`: active GM only; an `attack-roll` message whose speaker token's actor matches `stakePickEntry` and whose `context.outcome` is `criticalFailure` and whose `context.options` includes `item:slug:` of the pick (or `message.item` id) runs `applyStakePickBreak`.
  - `handleStakePickEffectDeleted(item)`: active GM only; deleting a `pickBrokenEffect` effect clears the weapon's flag.

- [ ] **Step 1: Write the failing tests:**
  - `applyStakePickBreak` sets the flag and creates one effect; a second call writes nothing; a flag-write failure calls `gmNote` and does not throw; an effect-create failure still leaves the flag set and notes the GM.
  - `strikeUsable({type:"strike", ready:true, item:{ flags:{ "pf2e-dungeon-crawl":{ pickBroken:true } } }})` is false; the same without the flag is true; the Jaws Strike of the same actor stays usable.
  - A module-driven Strike (fake `rollAndApplyStrikeAtVariant` outcome seam) with `outcome: "criticalFailure"` on the pick breaks it; `"failure"` does not.
  - `handleManualStakePickBreak` breaks on a critical-failure attack message for the pick, ignores `failure`, ignores a non-GM client, and ignores another weapon; a module Strike and the manual handler seeing the same roll break it once.
  - `handleStakePickEffectDeleted` clears the flag when the effect is deleted; ignores other effects.
  - The flag and effect persist across a simulated combat end (`cleanupAgentSelfEffectsPass` does not remove the effect).

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/vool-stake-pick-break.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement.** Add to `strikeUsable` one clause, `!isPickBrokenItem(action.item)` (a flag read only, table-free and synchronous, like `chariotFlagState`; export `isPickBrokenItem(item)` from the new module). In `rollAndApplyStrikeAtVariant` call a small `maybeBreakStakePick(combatant, strike, outcome)` right after `outcome` is final and before the rider calls; it uses `cachedStakePickTable()` (warmed in `handleOstoviteActorPreUpdate`'s sibling spot, i.e. also from `loadStakePickTable()` at ready) and never throws. Register the two handlers in `module.mjs`.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/vool-stake-pick-break.test.mjs tests/vool-stake-pick.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/vool-stake-pick.mjs scripts/dungeon-combat.mjs scripts/module.mjs tests/vool-stake-pick-break.test.mjs
git commit -m "feat: a critical failure breaks Vool's stake pick (Refs #1249)"
```

### Task 3: Parse the stake-pick tail

**Files:**
- Modify: `scripts/npc-check-heal.mjs` (`STAKE_PICK_TAIL` handling in `parseUnsafe`; header comment)
- Test: `tests/npc-check-heal.test.mjs`
- Modify (golden): any self-parse/audit golden that serializes descriptors (`tests/npc-self-parse-coverage.test.mjs` fixtures), regenerated if it fails.

**Interfaces:**
- Produces: `parseCheckHeal(item)` result gains `stakePick: { skill: "crafting", dc: 20 } | null`; non-null only when the closed tail `STAKE_PICK_TAIL` is present. Nothing else in the descriptor changes.

- [ ] **Step 1: Write the failing tests:** Vool's real Instinctual Tinker (from `tests/fixtures/npc-self-ability-slice.json`) parses with `stakePick: { skill: "crafting", dc: 20 }`; Morlock and Warped Brew Morlock parse with `stakePick: null`; a tail with a different DC (`dc:25`) still rejects the whole ability (closed grammar) as today.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/npc-check-heal.test.mjs`
Expected: FAIL (`stakePick` undefined).

- [ ] **Step 3: Implement.** In `parseUnsafe`, record `const stakePick = text === STAKE_PICK_TAIL` before the `text !== STAKE_PICK_TAIL` check, return `stakePick: stakePick ? { skill: "crafting", dc: 20 } : null`. Update the comment above `STAKE_PICK_TAIL` (#1249 is now modeled).

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/npc-check-heal.test.mjs tests/npc-check-heal-exec.test.mjs tests/npc-check-heal-repair.test.mjs tests/npc-self-parse-coverage.test.mjs`
Expected: PASS (regenerate a golden only if the new field is the sole diff).

- [ ] **Step 5: Commit**

```bash
git add scripts/npc-check-heal.mjs tests
git commit -m "feat: parse the Vool stake pick repair tail (Refs #1249)"
```

### Task 4: Repair mode candidate and execution

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (checkHeal candidate branch near line 8327; `applyNpcCheckHeal` near line 19425; description text via `describeNpcSelfAbility` / `describeCheckHeal` in `scripts/npc-check-heal.mjs`)
- Modify: `scripts/npc-check-heal.mjs` (`describeCheckHeal` gains a `mode: "repairPick"` body)
- Test: `tests/npc-check-heal-stake-pick.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`isPickBroken`, `clearStakePickBreak`) and Task 3 (`descriptor.params.stakePick`).
- Produces: a candidate with `checkMode: "repairPick"`, `targetId` = the actor's own combatant id, and summary `Tinker: repair wooden stake pick (Crafting DC 20)`; `applyNpcCheckHeal` branches first on `candidate.checkMode === "repairPick"`.

- [ ] **Step 1: Write the failing tests:**
  - The candidate list for Vool with the pick broken includes exactly one `repairPick` candidate plus the usual construct/hazard entries; with the pick intact, none; for Morlock (no `stakePick`), none; with drifted pick text, none.
  - Execution: `rollSkillAgainstDc` stub returning success or critical success clears flag and effect and returns `{performed:true, tone:"success", text containing "repairs"}`; failure and critical failure return `performed:true`, `tone:"failure"`, no self-damage (assert `applyDamage` is never called), flag and effect intact.
  - A `repairPick` candidate is re-checked live: if the pick was repaired meanwhile, `{performed:false}` and nothing is spent.
  - The #1176 construct heal path still passes its existing tests untouched.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run tests/npc-check-heal-stake-pick.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement.** In the checkHeal branch of the candidate builder, after the per-target loop, push the self candidate when `descriptor.params.stakePick && isPickBroken(combatant.actor, cachedStakePickTable())`. In `applyNpcCheckHeal`, handle `repairPick` before target resolution: re-verify `isPickBroken`, `rollSkillAgainstDc(actor, "crafting", 20)`, then clear on success/critical success via `clearStakePickBreak`, else report failure with no damage. `describeCheckHeal` gets the `repairPick` summary string.

- [ ] **Step 4: Run to verify pass**

Run: `npx vitest run tests/npc-check-heal-stake-pick.test.mjs tests/npc-check-heal-exec.test.mjs tests/npc-check-heal.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/dungeon-combat.mjs scripts/npc-check-heal.mjs tests/npc-check-heal-stake-pick.test.mjs
git commit -m "feat: Instinctual Tinker repairs a broken stake pick (Refs #1249)"
```

### Task 5: Architecture docs, full suite, version bump

**Files:**
- Modify: `docs/architecture.md` (via the `update-architecture-docs` skill)
- Modify: `module.json`

- [ ] **Step 1: Run the `update-architecture-docs` skill** (new `scripts/vool-stake-pick.mjs`, imported by `dungeon-combat.mjs`, importing `npc-prose-table.mjs`) and commit the refreshed doc.

- [ ] **Step 2: Full suite**

Run: `npx vitest run`
Expected: PASS.

- [ ] **Step 3: Bump `module.json`.** `git fetch origin`, read `origin/main`'s version, add one patch, never reuse.

- [ ] **Step 4: PR.** Body says "Refs #1249" (no closing keyword). The live behaviour (a critical failure with the real pick, the effect icon, repair by the AI) needs a playtest, so after merge with an explicit `--subject/--body` the worker sets `verification`, removes `in progress` and `claimed`, and keeps the issue open.

```bash
git add docs/architecture.md module.json
git commit -m "chore: architecture docs and version bump for #1249"
```
