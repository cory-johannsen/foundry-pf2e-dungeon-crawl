# Scratch Magus Builder and Shared Class-Builder Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract the shared scratch-character machinery out of `scratch-kineticist.mjs` into `scripts/scratch-class-builder.mjs` (no behaviour change), and add `module.api.testing.buildScratchMagus` on it, so the ops-verifier can drive the Split / Whirlwind Spellstrike reach gate of #4441 live.

**Architecture:** `scratch-class-builder.mjs` is an import-light leaf (it imports `scratch-dungeon.mjs` for `isScratchScene` and `choice-resolvers.mjs` for `sluggify` only) holding the guards, pack lookup and copy, preset merge, one `Actor.create`, undo, token placement and the shared per-scene record and cleanup. `scratch-kineticist.mjs` is refactored onto it (its tests pin that), and `scratch-magus.mjs` is a new class module that supplies data. Everything is imported by `module.mjs` only, never `dungeon-combat.mjs` (#2388). The first task is a read-only ops-verifier probe, as on #4420.

**Tech Stack:** Foundry VTT 14, pf2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-scratch-magus-gunslinger-builders-design.md` (issue #4473; refs #4474, #4441, #4420, stays open as the tracker). #4474's plan builds on this plan's core.

## Global Constraints

- Hook: `testing.buildScratchMagus(sceneId, { name, level?, cell?, weapons, spells, feats })` returns `{ actorId, tokenId }`. `weapons`: 1 or 2 pack melee weapon slugs, held one per hand when two. `spells`: `[{ slug, rank? }]`, each prepared in a slot of a prepared arcane `spellcastingEntry` (`rank` defaults to the spell's own rank). `feats`: magus class-feat slugs. `cell` is `{ col, row }` in canvas-origin cells (`col * grid.size`; on a padded scene add the sceneRect offset), as #4420.
- Level: omitted `level` defaults to the highest requested feat's level, minimum 1; `level` is an integer 1 to 20; a feat above the build level is refused; a feat must be a real magus class feat (a feat of the class document's trait `magus`, from the feats pack); Split Spellstrike is level 10, Whirlwind Spell 20.
- Class features come from the magus class document's own `system.items` map (each `{ uuid, name, level }`), filtered to `level <= build level`, not a hand list. The kineticist keeps its tested hand list.
- Build strategy B (the #4420 probe): ONE `Actor.create` whose `items` hold the class FIRST and every feature, so no grants run and no dialog opens; the builder never calls `createEmbeddedDocuments` with the class. Every item is a pack copy (`toObject()`, `_id` dropped, except the spellcasting entry and its spells, which get fresh ids so the slots can name them), flagged `testFixture: { sceneId }`, `core.sourceId` and `_stats.compendiumSource` set; the Hybrid Study choice is preset through `flags.pf2e.rulesSelections`. Spellstrike is charged by default (`agent-feature-state.mjs` reads "no record" as charged once the combat has started), so nothing writes it.
- Guards (a refusal throws "...; nothing created" and creates nothing): GM only; `isScratchScene` (flag AND `zz-scratch` prefix); name starts with `zz` and is not taken; no Party member's token on the scene; a per-class per-scene cap (3 for magus, as the kineticist's `MAX_BUILDS_PER_SCENE`); every pack item (class, features, weapons, spells, feats) resolved BEFORE anything is created; an unknown weapon, spell, feat or Hybrid Study is refused with the allowed list in the message; a dropped item or failed token deletes the half-built actor.
- The shared record and cleanup: `deleteScratchDungeon`'s `afterDelete` chain keeps ONE hook for every class builder; `removeScratchKineticistsOnScene` stays exported from `scratch-kineticist.mjs` as a re-export of the shared cleanup. Cleanup deletes only an actor whose `zzScratch` flag is a non-empty string and whose name still starts with `zz`.
- New `module.mjs` lines obey the module-load test (no `game` or socket read at load). `scripts/dungeon-combat.mjs` is not touched. Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code module only; the release job versions it; a Foundry reload picks it up; no container or host change. Architecture impact: Task 4.

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| class document `system.items` | a plain object keyed by id: `{ uuid, name, level, img }`; on disk the uuid is name-based (`Compendium.pf2e.classfeatures.Item.Spellstrike`); the magus has 19 entries (level 1: Arcane Cascade, Spellstrike, Magus Spellcasting, Hybrid Study, Conflux Spells) | `~/pf2e-data/packs/pf2e/classes/magus.json`; Task 1 re-reads live | the real magus JSON beside a hand-made 3-entry map |
| spellcasting entry | an item `type: "spellcastingEntry"` with `system.prepared.value: "prepared"`, `system.tradition.value: "arcane"`, `system.slots.slotN.prepared: [{ id: <spell item id> }]`; each spell item has `system.location.value = <entry id>` | pf2e 8.7.2 (`/srv/foundry/data/Data/systems/pf2e/pf2e.mjs`); Task 1 records the live shape | an entry plus two spells built the same way |
| weapon hold | `system.equipped: { carryType: "held", handsHeld: 1 }`, one per hand for the pair | Task 1; `twinFeintStrikePair` reader | two held weapons |
| feat identity | `findMagusFeat(item)` (`spellstrike.mjs` ~711) reads the item's slug/name | source | the real Split Spellstrike pack JSON |
| scratch scene | a scene with flag `scratch` (a string `runId`) AND name prefix `zz-scratch` | `scratch-dungeon.mjs` ~53 | the `mkScene` helper |

## Review Focus

1. The kineticist behaves exactly as before the extraction: same refusals and messages, same single `Actor.create`, same cleanup (Task 2; the #4420 tests unchanged).
2. A feat above the build level, a non-magus feat and an unknown weapon, spell or Hybrid Study each refuse with the allowed list and create nothing (Task 3).
3. Two weapons are held in different hands and both appear in `readyMeleeStrikeActions`; one weapon is valid (Task 3).
4. Each requested spell is really prepared: its id is in a slot of the entry and its `location` is the entry (Task 3).
5. A same-named real actor and an actor renamed away from `zz` survive the scene cleanup, for every class (Task 2).

---

## File Structure

- Create `scripts/scratch-class-builder.mjs`: the core.
- Create `scripts/scratch-magus.mjs`: `createScratchMagusApi(deps)`, `MAGUS_PACKS`, pure `magusFeatureSpecs(classDoc, level)`, `magusHybridStudySelection(...)`.
- Modify `scripts/scratch-kineticist.mjs`: onto the core; keeps every existing export (`createScratchKineticistApi`, `removeScratchKineticistsOnScene`, `MAX_BUILDS_PER_SCENE`, `MIN_LEVEL`, `MAX_LEVEL`, `PACKS`, `KINETICIST_SELECTIONS`, `KINETICIST_ITEMS`).
- Modify `scripts/module.mjs`: import and spread the magus api; `afterDelete` chain uses the shared cleanup.
- Modify `docs/architecture.md`.
- Tests: `tests/scratch-class-builder.test.mjs`, `tests/scratch-magus.test.mjs`, `tests/scratch-magus-pack.test.mjs`; `tests/scratch-kineticist.test.mjs` and `tests/scratch-kineticist-pack.test.mjs` must pass unchanged.

---

### Task 1: Probe (read-only, ops-verifier, no worker live writes)

**Files:** none (the result is a comment on #4473).

- [ ] **Step 1: Hand this task to the ops-verifier** (scratch scene, `noRewards`, `holdAi`; a probe actor named `zz-probe-magus` is deleted at the end). Record on #4473, as the #4420 probe did: (a) does ONE `Actor.create` whose items are the magus class FIRST and every class-document feature at or below level 10 run no grants and open no dialog on the GM's client (strategy B holds), or does the class still grant; (b) the Hybrid Study item's first ChoiceSet: its flag name (the `rulesSelections` key) and the allowed choices (Inexorable Iron, Laughing Shadow, Sparkling Targe, Striking Cascade, Twisting Tree, and the rest the pack lists); (c) the shape of a prepared arcane spellcasting entry the system itself builds for a magus (print `entry.system.prepared`, `system.slots.slot1`, and a prepared spell's `system.location`); (d) a weapon dragged to a hand: `system.equipped` for one-handed in each hand; (e) whether the class-document `system.items` uuids resolve through `fromUuid`.
- [ ] **Step 2: The worker starts Task 2 only after** the comment lands; if (a) fails, the worker adds the missing features by hand-list like the kineticist and notes it in the PR.

### Task 2: Shared core, kineticist refactored onto it

**Files:** Create `scripts/scratch-class-builder.mjs`; Modify `scripts/scratch-kineticist.mjs`; Test `tests/scratch-class-builder.test.mjs`.

**Interfaces:**
- Produces: `createScratchClassCore(deps = {}): { guardScene(sceneId, cell, { cellRequired }), pixelsOf(scene, cell), resolveItems(specs: {pack, slug}[]): Promise<Map<string, {uuid, source}>>, buildCharacter({ scene, name, level, cell, classKey, label, cap, items, extraFlags? }): Promise<{ actorId, tokenId }>, copyItem({ source, uuid, sceneId, selections? }): object }` with `deps = { isGm, getScene, partyMemberIds, actorNameTaken, findPackItem, createActor, runId }` (defaults read `game`, exactly as the kineticist's today); `export const PACKS` (adds `equipment: "pf2e.equipment-srd"`, `spells: "pf2e.spells-srd"` to the kineticist's six keys); `export async function removeScratchClassActorsOnScene(sceneId): Promise<void>`; `export const refuse`, `listOf`, `MODULE_ID`. The per-scene record is `sceneId -> [{ actorId, classKey }]`; `buildCharacter` refuses with `at most ${cap} ${label} per scene` when that class already has `cap` entries. Messages and order of checks are the kineticist's today, character for character.
- Consumes: nothing from other tasks.

- [ ] **Step 1: Write the failing tests** in `tests/scratch-class-builder.test.mjs`: every guard of `guardScene` and `buildCharacter` (not GM, non-scratch scene, Party token on the scene, bad `cell`, name without `zz`, taken name, level out of range given by the caller, cap reached per class and a different class unaffected, an unresolvable pack item, a throwing `createActor`, a dropped item, a failed token) throws and creates nothing; one `createActor` call holds every item with `_id` dropped, `testFixture` flags and `core.sourceId`; `selections` merge into `flags.pf2e.rulesSelections` without replacing the pack copy's own flags; `removeScratchClassActorsOnScene` deletes only an actor with a non-empty `zzScratch` string flag and a `zz` name, leaves a real same-named actor and a renamed-away actor alone, survives a throwing delete, and leaves another scene's records.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-class-builder.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the core by moving `guardScene`, `pixelsOf`, `defaultFindPackItem`, the defaults, the copy loop, the create/undo/token code and `removeScratchKineticistsOnScene` out of `scratch-kineticist.mjs`; then rewrite `scratch-kineticist.mjs` to call the core, keeping every export and re-exporting `removeScratchKineticistsOnScene` as an alias of `removeScratchClassActorsOnScene`. `buildScratchKineticist` keeps its own level range (14 to 20), item table and presets.
- [ ] **Step 4: Run** `tests/scratch-class-builder.test.mjs tests/scratch-kineticist.test.mjs tests/scratch-kineticist-pack.test.mjs tests/scratch-dungeon.test.mjs` and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS with the two kineticist test files UNCHANGED.
- [ ] **Step 5: Commit** `refactor(#4473): scratch class-builder core under the kineticist`.

### Task 3: The magus builder

**Files:** Create `scripts/scratch-magus.mjs`; Test `tests/scratch-magus.test.mjs`, `tests/scratch-magus-pack.test.mjs`.

**Interfaces:**
- Consumes: Task 2's `createScratchClassCore`; Task 1's recorded Hybrid Study flag key and prepared-slot shape.
- Produces: `createScratchMagusApi(deps = {}): { buildScratchMagus(sceneId, opts) }`; `magusFeatureSpecs(classDoc, level): { pack, slug }[]` (the class document's `system.items` filtered to `level <= build level`, uuid to slug); `MAGUS_MAX_PER_SCENE = 3`; `DEFAULT_HYBRID_STUDY` (the pack's first study the probe lists, chosen by the worker and named in the test).

- [ ] **Step 1: Write the failing tests** (the kineticist test's fakes for packs, `Actor.create` and scene, plus live-shaped pack items): (a) the class is first in `items` and every class-document feature at or below the level follows; at level 10 more features appear than at level 1 (assert the exact slugs from the real magus JSON); (b) one weapon and two weapons both build; two are held in different hands (`handsHeld: 1` each, distinct `carryType: "held"` slots), three refuse; (c) each spell is prepared: the entry is `prepared`/`arcane`, its slot lists the spell's new id, the spell's `location.value` is the entry id, a spell with no `rank` takes its own rank, a rank below the spell's own refuses; (d) feats resolve through `findMagusFeat` (Split Spellstrike at 10, Whirlwind Spell at 20); a feat above the build level, a non-magus feat and an unknown slug each refuse with the allowed list; (e) omitted `level` is the highest requested feat's level (10 for Split Spellstrike), minimum 1 with no feats; an explicit `level` of 0, 21 or 1.5 refuses; (f) Hybrid Study carries the preset selection under the probe's flag key; (g) `readyMeleeStrikeActions` on a real pf2e-shaped actor built from the result lists both weapons (pack-guarded test in `scratch-magus-pack.test.mjs`, `describe.skipIf` like the kineticist's, reading `~/pf2e-data`); (h) the cap of 3 per scene and cleanup by the shared hook.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-magus.test.mjs tests/scratch-magus-pack.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `scratch-magus.mjs` on the core: refuse every unknown name BEFORE the core creates anything; give the entry and its spells fresh ids (`randomID`), build the slot map, set the hold state; the weapon, spell and feat packs are `equipment`, `spells`, `feats`.
- [ ] **Step 4: Run** the two new tests, `tests/scratch-class-builder.test.mjs`, `tests/scratch-kineticist.test.mjs`, `tests/magus-feats-exec.test.mjs`, `tests/magus-analysis-exec.test.mjs`, `tests/magus-gunslinger-review.test.mjs` and the ~31 whole-`scripts/` scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4473): buildScratchMagus`.

### Task 4: Wiring and docs

**Files:** Modify `scripts/module.mjs` (~117, ~894-896), `docs/architecture.md`; Test `tests/scratch-magus-wiring.test.mjs`.

- [ ] **Step 1: Write the failing test**: a source pin that `module.mjs` imports `createScratchMagusApi` and `removeScratchClassActorsOnScene`, spreads `...createScratchMagusApi()` into `extraApi`, and the `afterDelete` `chainCleanups(...)` lists `removeScratchClassActorsOnScene` once and no longer `removeScratchKineticistsOnScene`.
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Wire** the two lines. Then use the `update-architecture-docs` skill: a `#4473` paragraph after #4420's in `docs/architecture.md` (new `scratch-class-builder.mjs`, `scratch-magus.mjs`; the kineticist now imports the core; who imports whom; never `dungeon-combat.mjs`) and the files in `GROUPS`. Do not edit the generated graph or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 4: Run** the wiring test, the module-load guard (`grep -ln "safeRegister" tests/*.test.mjs`), the architecture-docs guards (`grep -ln "architecture.md" tests/*.test.mjs`) and the ~31 scan guards through the flock. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4473): wire the magus builder and refresh architecture docs`.

## Gate

- Targeted tests and the scan guards pass; the two #4420 test files pass unchanged; `test` is green on the PR.
- **Ops-verifier live checks** (scratch scene, `noRewards`, `holdAi`; never the worker): Task 1's probe first; then `buildScratchMagus` of a level-10 magus with two held weapons, a prepared spell and Split Spellstrike builds with no dialog, the character appears in a held scratch combat, and `resolveSpellstrikePick` accepts a split pick against two foes (the #4441 check); deleting the scratch dungeon removes it and a kineticist built the same way.
- Deployment impact: code module only. Architecture impact: Task 4.

## Self-review

- **Spec coverage:** design 1 (core, no behaviour change, shared cleanup, re-export) -> Task 2; 2 (features from the class document) -> Task 3 (a); 3 (magus hook) -> Task 3; 6 (level) -> Task 3 (d, e); 7 (guards) -> Tasks 2-3; 8 (core ships with #4473) -> Task 2; probe -> Task 1; architecture -> Task 4. Design 4-5 (gunslinger, firearm setter) are #4474's plan.
- **Calls made here:** `feats` and `weapons` are slug arrays; the cap is 3 like the kineticist's; a rank below a spell's own rank refuses (a prepared spell cannot be heightened downward); the core's `label` and `cap` keep the kineticist message byte for byte.
- **Type consistency:** `{ actorId, tokenId }`, `classKey`, `removeScratchClassActorsOnScene` and `createScratchClassCore` are the only names #4474 uses.
