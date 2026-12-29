# Troop Effect Creator Fixtures Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Depends on:** #4188 (forced reaction decision hook; plan `docs/superpowers/plans/2026-12-29-forced-reaction-decision-hook.md`). Task 2 imports `isForcedScratchScene` from `scripts/forced-decisions.mjs` and extends the `testing` wiring and the `afterDelete` dep that #4188 adds. The ticket carries `blocked` until #4188's code is on `main`; Task 1 (read-only) may run earlier.

**Goal:** Give the verifier drivable setups for the #3489 troop effect creators: named pack-creature setups, and `module.api.testing.grantFixtureItem` for the two the pack cannot supply (Revealing Light via Flash of Grandeur; Cover Fire).

**Architecture:** A new leaf `scripts/fixture-items.mjs` holds `createFixtureItemApi(deps)` (`grantFixtureItem`) and the cleanup helpers. It copies a real compendium item onto a scratch combatant's actor, flags the copy `testFixture`, and removes copies on combat end and in `deleteScratchDungeon`. `module.mjs` spreads the API into `testing`. The named setups are a verification table in the plan's Gate and the ticket, not code.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-troop-effect-creator-fixtures-design.md` (#4191, PR #4209).

## Global Constraints

- `module.api.testing.grantFixtureItem(combatantId, { uuid }): Promise<string>` (the created item id). GM only (`game.user.isGM`); the combatant's scene must be scratch right now (`isForcedScratchScene(scene)` from #4188: a `zz-scratch` scene with its flag, or a `noRewards` non-real-play scene), checked at call time.
- The item is a real compendium document copied intact (`fromUuid(uuid)` then `toObject()`): never custom text, so the reviewed rows' `descriptionHash` pins match. Accepted `item.type`: `feat`, `action`, `spell`; anything else, an unresolvable uuid or a non-Item uuid throws.
- Goes only to an actor the scratch run created (recorded in the scene's `scratch.actorIds`) or a scratch-scene synthetic troop actor (an unlinked token's actor on a scratch scene); never a player-owned actor (`actor.hasPlayerOwner`), never a linked world actor outside the record.
- At most 5 fixture items per combat (the sixth throws). The copy is flagged `flags.pf2e-dungeon-crawl.testFixture = { combatId }`.
- Cleanup: copies are removed when the combat is deleted (`deleteCombat`) and by `deleteScratchDungeon` (through the `afterDelete` dep from #4188). A cleanup failure is logged, never thrown.
- No setting write, no agent-service call. `scripts/dungeon-combat.mjs` is not edited (#2388). New `module.mjs` lines obey the module-load test (no `game` or socket read at load; hook registration through `safeRegister`). Foundry 14 only; agents never bump `module.json`. Repo is public: fixtures in tests use made-up names; pack-reading tests read `~/pf2e-data` at run time.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Compendium uuid | `Compendium.pf2e.<pack>.Item.<id>`; Flash of Grandeur is an `action` in `actions/class/champion/flash-of-grandeur.json`, Cover Fire a `feat` in `feats/class/gunslinger/level-1/cover-fire.json`, Haste a `spell` | pack files read; Task 1 takes the ids from them |
| Combatant | `combat.combatants.get(id)` with `.actor`, `.token`, `.sceneId`/`combat.scene`; an unlinked token's actor is synthetic (`actor.isToken`), a created scratch actor is a world actor listed in `scene.flags[MODULE_ID].scratch.actorIds` | `scratch-dungeon.mjs` |
| Created item | `actor.createEmbeddedDocuments("Item", [source])` resolves an array of created docs; pf2e may resolve `[]` for an item it drops | `createOnEachSegmentDetailed` comments |
| Copied hash | `descriptionHash(item.system.description.value)` of the copy equals the pack item's | Task 2 test |

Task 1 reads the three uuids and one live scratch troop actor shape (read-only, ops-verifier) before Task 2's fixtures are fixed.

## Review Focus

- A player-owned actor, a linked world actor outside the scratch record, and a real-play scene all throw and create nothing (Task 2).
- A uuid that resolves to a non-feat/action/spell (an effect, a weapon) throws (Task 2).
- The sixth fixture on one combat throws; the count survives a failed create (Task 2).
- Deleting the combat or the scratch dungeon removes the copies and leaves the actor's own items untouched (Task 2).
- pf2e drops the item (`createEmbeddedDocuments` resolves `[]`): the call throws "dropped", not returns an id (Task 2).

## File Structure

- Create `scripts/fixture-items.mjs`: `createFixtureItemApi(deps)`, `removeFixtureItems(combatId)`, `removeFixtureItemsOnScene(sceneId)`, `MAX_FIXTURE_ITEMS = 5`.
- Modify `scripts/module.mjs`: spread into `testing`, one `deleteCombat` line, and pass the scene cleanup to `afterDelete`.
- Modify `docs/architecture.md` and `GROUPS` (skill `update-architecture-docs`).
- Tests: `tests/fixture-items.test.mjs`, `tests/fixture-items-wiring.test.mjs`.

### Task 1: Read-only confirmations

**Files:** none changed.

- [ ] **Step 1: Read the three pack ids** (`flash-of-grandeur`, `cover-fire`, `haste`) from `~/pf2e-data/packs/pf2e` and write their uuids and item types in the PR description. Expected: `action`, `feat`, `spell`.
- [ ] **Step 2: Check which reviewed rows each fixture feeds** (`grep -n "applyRevealingLight\|cover-fire\|Cover Fire" scripts/*.mjs`): Flash of Grandeur on a scratch champion character for the Revealing Light rider (`descriptionHash` pinned where the row is), Cover Fire on a scratch gunslinger character. Expected: a short list in the PR description of the row ids and the hash each copy must satisfy.
- [ ] **Step 3: Confirm #4188 is on `main`** (`ls scripts/forced-decisions.mjs`). If not, stop: the ticket stays `blocked`.

### Task 2: The leaf `fixture-items.mjs`

**Files:**
- Create: `scripts/fixture-items.mjs`
- Test: `tests/fixture-items.test.mjs`

**Interfaces:**
- Consumes: `isForcedScratchScene` (`forced-decisions.mjs`, #4188); injected `deps`: `getCombat(id)`, `fromUuid(uuid)`, `isScratchActor(actor, scene)` (defaults read `game.combats`, `globalThis.fromUuid` and the scene's `scratch.actorIds`).
- Produces: `createFixtureItemApi(deps): { grantFixtureItem(combatId, { uuid }) }`; `removeFixtureItems(combatId): Promise<void>`; `removeFixtureItemsOnScene(sceneId): Promise<void>`.

- [ ] **Step 1: Write the failing tests** (`tests/fixture-items.test.mjs`, fixtures in the live shapes above, made-up names):
  - `copies a real pack item intact`: the created source has the same `name`, `type`, and `descriptionHash(system.description.value)` as the pack item (use a real Flash of Grandeur read from `~/pf2e-data`), flagged `testFixture`, id returned.
  - `accepts feat, action and spell`; `rejects effect, weapon, a non-Item uuid and an unresolvable uuid`.
  - `rejects a non-GM, an unknown combatant, a real-play scene, a non-scratch scene, a player-owned actor and an actor outside the scratch record`; each creates nothing.
  - `accepts a scratch-scene synthetic troop actor (unlinked token) and a scratch-created actor`.
  - `the sixth item on a combat throws; a failed create does not count`.
  - `a dropped item (createEmbeddedDocuments resolves []) throws`.
  - `removeFixtureItems(combatId) and removeFixtureItemsOnScene(sceneId) delete only flagged copies`; a failing delete is swallowed and logged.

- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/fixture-items.test.mjs`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement** `scripts/fixture-items.mjs` to the interfaces above: an in-memory `Map` combatId → `{ sceneId, items: [{ actorUuid, itemId }] }`; validation order GM, combatant, scratch scene, actor eligibility, uuid and type, cap; copy via `item.toObject()`, delete `_id`, set the flag, create on the combatant's actor. No `game` read at module load.

- [ ] **Step 4: Run the test** plus `tests/combat-module-cycles.test.mjs`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(#4191): fixture-items leaf`.

### Task 3: Wiring and docs

**Files:**
- Modify: `scripts/module.mjs`, `docs/architecture.md`
- Test: `tests/fixture-items-wiring.test.mjs`

- [ ] **Step 1: Write the failing tests:** a source-pin test that `module.mjs` spreads `createFixtureItemApi` into `testing`, calls `removeFixtureItemsOnScene` from the `afterDelete` dep (chained with #4188's cleanup, both run, a throw in one does not stop the other) and registers one `deleteCombat` line through `safeRegister`; and that the `testing` object still holds the #4177 and #4188 functions.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/fixture-items-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the three `module.mjs` lines; update the comment above `testing:` to list `grantFixtureItem`.
- [ ] **Step 4: Docs.** Run the `update-architecture-docs` skill: one sentence for `fixture-items.mjs` (imported by `module.mjs`; imports `forced-decisions.mjs`) and its `GROUPS` entry; do not edit the generated graph or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 5: Run** both new test files, `tests/module-load-safety.test.mjs`, `tests/scratch-dungeon*.test.mjs`, `tests/forced-decisions*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the same `flock` command. Expected: PASS.
- [ ] **Step 6: Commit** `feat(#4191): module.api.testing.grantFixtureItem`.

## Gate

- All the test files above pass; `module-load-safety`, the cycle test and the scan guards pass.
- **Architecture impact:** one new leaf imported by `module.mjs`; Task 3 Step 4 updates the prose and `GROUPS`.
- **Deployment impact:** `scripts/` change, so a world reload after the update; no restart.
- No `module.json` change and no closing keyword ("Refs #4191, stays open").
- **Live setups (the ops-verifier's, with the owner's confirmation; a scratch combat via #4177 with `noRewards` and `holdAi`):** each reads the effect on at least two segments of the target troop with `troopHasCondition` or the effect lookup, and its end condition (until-healed ends when any segment heals).
  - Until-healed Drained: Giant Tick Blood Drain on a Skeleton Infantry troop; Clumsy: Bergworm Gnaw on the same.
  - Disarm (Success): Murxie (Rapier, `disarm`) against a troop.
  - castBuff: Stumpfield War Chanter Choir casts Haste on Skeleton Infantry. If the held AI will not choose the cast, record that on the ticket and use `grantFixtureItem` to give a scratch character Haste as the caster (overlaps #4192).
  - Revealing Light: `grantFixtureItem` Flash of Grandeur to a scratch champion character; a troop attacker is Dazzled; read it from two segments.
  - Cover Fire: `grantFixtureItem` Cover Fire to a scratch gunslinger character, with #4188's `forceReactionDecision` forcing the duck decision.

## Self-review

- **Spec coverage:** named setups (Gate); hook, accepted types, copy intact and flag (Task 2); safety (GM, scratch twice-checked, no player actor, cap 5, no write) (Task 2); cleanup on combat end and `deleteScratchDungeon` (Tasks 2, 3); per-creator verification (Gate); left-out creators (none planned).
- **Decisions beyond the spec:** the scratch gate and the `afterDelete` dep are #4188's, so this plan depends on it (ticket `blocked` until it merges); the actor-eligibility rule is "recorded scratch actor or a synthetic token actor on a scratch scene", read from `scratch.actorIds`; a dropped create throws.
- **Type consistency:** `grantFixtureItem(combatId, { uuid })`, `removeFixtureItems`, `removeFixtureItemsOnScene`, `MAX_FIXTURE_ITEMS` and the `testFixture` flag are named the same in every task.
- **Proportion:** three tasks: confirm, leaf, wiring.
