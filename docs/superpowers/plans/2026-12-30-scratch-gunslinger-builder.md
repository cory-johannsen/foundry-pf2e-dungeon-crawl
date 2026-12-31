# Scratch Gunslinger Builder and Firearm Setter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `module.api.testing.buildScratchGunslinger` and `setScratchFirearmLoaded` on the shared scratch class-builder core, so the ops-verifier can drive the gunslinger feat target sites (`executeGunslingerFeat`, `gunslingerFeatNow`) of #4441 live.

**Architecture:** `scratch-gunslinger.mjs` is a new class module on `scratch-class-builder.mjs`, which #4473 ships; this plan adds no change to the core. A firearm's loaded state is its `subitems` (ammo items with a quantity), not a flag, so loading and unloading writes the weapon's subitems. The first task is a read-only ops-verifier probe.

**Tech Stack:** Foundry VTT 14, pf2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-scratch-magus-gunslinger-builders-design.md` (issue #4474; refs #4473, #4441, #4420, stays open as the tracker)

**Depends on:** #4473 (the merged PR with `scripts/scratch-class-builder.mjs`). The ticket carries `blocked`; the dispatcher unblocks it when #4473 merges.

## Global Constraints

- Hook: `testing.buildScratchGunslinger(sceneId, { name, level?, cell?, way?, firearms, ammo, feats })` returns `{ actorId, tokenId, weaponIds }`. `firearms`: `[{ slug, loaded }]` pack firearms or crossbows (`isLoadable` true), at most 2; `ammo`: `{ slug, quantity }` a pack ammunition item; `feats`: gunslinger class-feat slugs; `way`: default `pistolero` (the owner may change it); `cell` as #4473.
- `testing.setScratchFirearmLoaded(actorId, weaponId, loaded)` (boolean, no coercion) sets or clears the rounds of a built firearm; it accepts only an actor and weapon this family built, recorded and flagged `testFixture`; returns `{ ok, actorId, weaponId, loaded, was }`. The mechanism for changing `subitems` is the probe's finding.
- A loaded firearm has its ammo as `subitems` with a `quantity` (`firearm-state.mjs`: `isLoadable`, `loadedRounds`); a compendium weapon is never loaded; the firearm is equipped and held.
- Level: omitted `level` defaults to the highest requested feat's level, minimum 1; level 1 to 20 integer; a feat above the build level is refused; a feat must be a real gunslinger class feat. Class features come from the gunslinger class document's `system.items` filtered to the level (17 entries; level 1: Gunslinger's Way, Slinger's Precision); the Way choice is preset through `rulesSelections`.
- Build strategy B and every guard of #4473's plan apply unchanged (GM only, `isScratchScene`, `zz` name, no Party token, a per-class per-scene cap of 3, every pack item resolved BEFORE anything is created, an unknown firearm, ammo, feat or way refused with the allowed list, a refusal creates nothing); cleanup is the shared `removeScratchClassActorsOnScene`.
- New `module.mjs` lines obey the module-load test. `scripts/dungeon-combat.mjs` is not touched. Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code module only; the release job versions it; a Foundry reload picks it up; no container or host change. Architecture impact: Task 4.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| firearm `system.ammo` | `{ baseType, builtIn, capacity }`; no `ammo.value` | `firearm-state.mjs` header (pf2e 8.7.2) | a real pistol JSON from the pack |
| loaded rounds | the weapon's `subitems` (ammo items, `quantity`); a magazine counts while `system.uses.value > 0`; `system.reload.value` is the cost in actions | `firearm-state.mjs` | a weapon with one subitem of quantity 1, and one with none |
| held | `system.equipped.carryType === "held"` plus `handsHeld` | `firearm-state.mjs` | as the pack-guard test builds |
| class document `system.items` | keyed object of `{ uuid, name, level }` | `~/pf2e-data/packs/pf2e/classes/gunslinger.json` | the real JSON |
| recorded firearms | in memory: `actorId -> Set<weaponId>`, plus the item flag `testFixture` | spec | n/a |

## Review Focus

1. `setScratchFirearmLoaded` refuses a weapon on a real or non-scratch actor, a weapon this family did not build, and a non-boolean (Task 3).
2. A firearm built `loaded: false` reads unloaded and `true` reads loaded through the production `isLoadable` and `loadedRounds` (Task 2).
3. Loading twice and unloading twice are no-ops in effect and report `was` correctly (Task 3).
4. Capacity: more rounds than `capacity` refuses; a built-in or non-loadable weapon refuses with the reason (Task 2).
5. A feat above the level, a non-gunslinger feat, an unknown firearm, ammo or way each refuse with the allowed list and create nothing (Task 2).

---

## File Structure

- Create `scripts/scratch-gunslinger.mjs`: `createScratchGunslingerApi(deps)` (`buildScratchGunslinger`, `setScratchFirearmLoaded`), `gunslingerFeatureSpecs(classDoc, level)`.
- Modify `scripts/module.mjs`: import and spread.
- Modify `docs/architecture.md`.
- Tests: `tests/scratch-gunslinger.test.mjs`, `tests/scratch-gunslinger-pack.test.mjs`, `tests/scratch-gunslinger-wiring.test.mjs`.

---

### Task 1: Probe (read-only, ops-verifier, no worker live writes)

**Files:** none (the result is a comment on #4474).

- [ ] **Step 1: Hand this task to the ops-verifier** (scratch scene, `noRewards`, `holdAi`; a probe actor deleted at the end). Record on #4474: (a) does ONE `Actor.create` with the gunslinger class FIRST and every class-document feature at the level run no grants and open no dialog; (b) Gunslinger's Way's first ChoiceSet: its `rulesSelections` flag key and the choices (Drifter, Pistolero, Sniper, Triggerbrand, Vanguard); (c) how the system itself loads a firearm: after the Interact/Reload action, print the weapon's `subitems` and the ammo item's `quantity`, and which API does it (`weapon.update`, `actor.createEmbeddedDocuments` with `system.containerId`, or `subitems` on the source); (d) how it unloads; (e) the shape of a pack ammunition item (`system.quantity`, `system.uses`) as a subitem.
- [ ] **Step 2: The worker starts Task 2 only after** the comment lands; the mechanism in (c)/(d) is what Tasks 2 and 3 use.

### Task 2: The gunslinger builder

**Files:** Create `scripts/scratch-gunslinger.mjs`; Test `tests/scratch-gunslinger.test.mjs`, `tests/scratch-gunslinger-pack.test.mjs`.

**Interfaces:**
- Consumes: `createScratchClassCore`, `removeScratchClassActorsOnScene`, `refuse`, `PACKS` from `scratch-class-builder.mjs` (#4473); the probe's Way flag key and load mechanism.
- Produces: `createScratchGunslingerApi(deps = {}): { buildScratchGunslinger, setScratchFirearmLoaded }` (this task adds the first; Task 3 the second); `gunslingerFeatureSpecs(classDoc, level): { pack, slug }[]`; `GUNSLINGER_MAX_PER_SCENE = 3`; `DEFAULT_WAY = "pistolero"`; `recordFirearm(actorId, weaponId)` and `isRecordedFirearm(actorId, weaponId): boolean` (module-level map).

- [ ] **Step 1: Write the failing tests**: (a) class first, class-document features at or below the level follow (assert exact slugs at levels 1 and 4 from the real JSON); (b) `firearms: [{ slug: <pistol>, loaded: true }]` with `ammo: { slug, quantity: 1 }` builds an equipped, held weapon whose subitems hold the rounds, and the production `isLoadable(weapon)` is true and `loadedRounds(weapon)` equals the quantity; `loaded: false` has no subitems and `loadedRounds` is 0; (c) refusals, each creating nothing and listing the allowed values: three firearms, a non-loadable or built-in weapon, `loaded` without `ammo`, `ammo.quantity` above capacity, an unknown firearm, ammo, feat or `way`, a feat above the level, a non-gunslinger feat; (d) the default way is `pistolero` and the Way item carries it under the probe's flag key; (e) `gunslingerFeatNow(combat, combatant, candidate)` finds a built gunslinger's feat (pack-guarded test, `describe.skipIf`, reading `~/pf2e-data`); (f) each built weapon id is recorded and returned in `weaponIds`; (g) the cap of 3 and shared cleanup.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-gunslinger.test.mjs tests/scratch-gunslinger-pack.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `buildScratchGunslinger` on the core: resolve every pack item first, build the firearm copies (fresh ids so subitems can name their container if the probe says so), set the hold state, record the weapon ids after the actor is created.
- [ ] **Step 4: Run** the two new tests, `tests/scratch-class-builder.test.mjs`, `tests/firearm-state.test.mjs`, `tests/gunslinger-feats-exec.test.mjs`, `tests/gunslinger-shot-feats-exec.test.mjs` and the ~31 whole-`scripts/` scan guards through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4474): buildScratchGunslinger`.

### Task 3: setScratchFirearmLoaded

**Files:** Modify `scripts/scratch-gunslinger.mjs`; Test `tests/scratch-gunslinger.test.mjs`.

**Interfaces:**
- Consumes: `isRecordedFirearm`, the probe's load mechanism, `isLoadable` and `loadedRounds` from `firearm-state.mjs`.
- Produces: `setScratchFirearmLoaded(actorId, weaponId, loaded: boolean): Promise<{ ok: true, actorId, weaponId, loaded, was }>`, in the object `createScratchGunslingerApi` returns.

- [ ] **Step 1: Write the failing tests**: refusals (not GM; `loaded` not a boolean: `"true"`, `1`, `undefined`; an actor not recorded; a weapon id not recorded for that actor; a recorded weapon whose item is gone; an actor whose `zzScratch` flag or `zz` name no longer holds) throw "...; nothing changed" and write nothing; `true` on an unloaded built firearm makes `loadedRounds` equal 1 (one chamber) and returns `was: false`; `false` clears it and returns `was: true`; a second identical call returns `was` equal to `loaded` and changes nothing; only that weapon's subitems change (the other firearm and the actor's other items are deep-equal before and after); which ammo it loads is the ammo the build recorded.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** with the probe's mechanism; keep the ammo item and quantity the build used (record them beside the weapon id).
- [ ] **Step 4: Run** `tests/scratch-gunslinger.test.mjs tests/firearm-state.test.mjs` and the scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4474): setScratchFirearmLoaded`.

### Task 4: Wiring and docs

**Files:** Modify `scripts/module.mjs`, `docs/architecture.md`; Test `tests/scratch-gunslinger-wiring.test.mjs`.

- [ ] **Step 1: Write the failing test**: a source pin that `module.mjs` imports `createScratchGunslingerApi` and spreads `...createScratchGunslingerApi()` into `extraApi`, with no `game` read at load.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Wire** the two lines; `afterDelete` already holds the shared cleanup from #4473. Use the `update-architecture-docs` skill: a `#4474` paragraph after #4473's (new `scratch-gunslinger.mjs`, imports the core, imported by `module.mjs` only) and `GROUPS`. Do not edit the generated graph or the clusters doc.
- [ ] **Step 4: Run** the wiring test, the module-load guard (`grep -ln "safeRegister" tests/*.test.mjs`), the architecture-docs guards and the ~31 scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4474): wire the gunslinger builder and refresh architecture docs`.

## Gate

- Targeted tests and scan guards pass; `test` is green; #4473's tests pass unchanged.
- **Ops-verifier live checks** (scratch scene, `noRewards`, `holdAi`; never the worker): Task 1's probe first; then a level-7 gunslinger with a loaded pistol builds with no dialog; `setScratchFirearmLoaded(..., false)` makes the production loaded check read false and `true` makes it read true; a gunslinger feat of #4441 runs from a held scratch combat; the scratch dungeon's delete removes the character.
- Deployment impact: code module only. Architecture impact: Task 4.

## Self-review

- **Spec coverage:** design 4 (gunslinger hook, way default, feats) -> Task 2; 5 (setter, recorded and flagged only) -> Task 3; 6 (level) -> Task 2 (c); 7 (guards) -> Task 2 via the core; probes -> Task 1; architecture -> Task 4; design 1-3 and 8 are #4473's plan.
- **Calls made here:** `firearms` capped at 2, ammo quantity capped at the firearm's capacity, `weaponIds` added to the result so the setter has an id to name; `way` default is the spec's `pistolero`.
- **Type consistency:** `weaponIds`, `recordFirearm`, `isRecordedFirearm` and `setScratchFirearmLoaded` are named once and used the same in every task.
