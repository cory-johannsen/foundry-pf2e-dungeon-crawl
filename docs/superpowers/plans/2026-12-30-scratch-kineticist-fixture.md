# Scratch kineticist fixture for the Conflagration route Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Two GM-only scratch hooks, `testing.buildScratchKineticist` and `testing.placeScratchFire`, let the ops-verifier build a `zz` character kineticist with Walk Through the Conflagration and a lit fire source on a scratch scene, so the Conflagration route can be run against a 2-segment troop from a script.

**Architecture:** A new leaf `scripts/scratch-kineticist.mjs` in the style of `fixture-items.mjs`: guards, a build that copies real pack documents (never hand-written data) onto a new `zz` character, and a registered spell fire. It reads `game` inside calls only, takes every Foundry dependency through `deps`, is spread into `extraApi` by one line in `module.mjs`, and cleans up with the scratch dungeon through the existing `afterDelete` chain.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-scratch-kineticist-fixture-design.md` (issue #4420; refs #4420, #4393, #2530, #4306, #4380, #4417, stays open as the tracker)

## Global Constraints

- Scratch only and GM only. Guards for both hooks (throw "…; nothing created", before anything is written): GM; the scene carries the scratch flag AND the `zz-scratch` name prefix (`isScratchScene`); no Party member's token on the scene; the `cell` (when given) is inside the scene; `buildScratchKineticist` also: name starts with `zz`, `level` an integer 14 to 20 (default 14; the feat is level 14), no actor with that name exists, at most 3 builds per scene. Never touches an existing actor, a real scene, settings or the agent service.
- The built actor is a NEW `character` named `zz...` with the actor flag `zzScratch` set to a non-empty string (the clone kind `startScratchCombat` and `isScratchPlayerActor` already accept, #4380). Fire element only; the aura is on at build.
- Every item is a copy of the real pack document (`toObject()`, `_id` dropped), flagged `flags["pf2e-dungeon-crawl"].testFixture` with the scene id; the feat copy must keep its reviewed description hash (`conflagration-walk-feat.mjs` checks it).
- `placeScratchFire` registers a spell fire with `registerSpellFire(scene, { position, magical: true })` (a scene flag, removed with the scene), never a torch token.
- Cleanup: the built actor (and its token, which dies with it) is recorded per scene in a module-level `Map` and deleted in `deleteScratchDungeon`'s `afterDelete` chain beside `removeFixtureItemsOnScene`, only when its `zzScratch` flag and `zz` name still match. No change to `scratch-dungeon.mjs`.
- `scripts/dungeon-combat.mjs` is frozen (#2388); `module.mjs` gets one call-through line, no `game` or socket read at load. A flag clear on an unlinked token's actor uses the empty-form write (none is added here). Foundry 14 only. Agents never bump `module.json`.
- Deployment impact: code only; the release job versions it; a Foundry reload picks it up. Architecture impact: new leaf `scripts/scratch-kineticist.mjs`; Task 5 refreshes `docs/architecture.md` prose and `GROUPS` (the Mermaid block and `docs/dungeon-combat-clusters.md` are generated, never edited by a PR).

## Live data shape

| Field read | Live shape | How checked | Fixture |
|---|---|---|---|
| class DC | `ClassPF2e#prepareActorData` (pf2e.mjs ~53680) itself sets `system.proficiencies.classDCs[<class slug>] = { rank: 1, attribute: details.keyability.value, primary: true }`; `actor.classDC` and `actor.classDCs` are Statistics; `classDcOf` reads them (`feat-action-sequences.mjs` ~411). **Confirmed read-only while planning (the specifier's open item): a bare Kineticist class item gives a finite class DC; no extra class feature is needed.** Key ability is `con` only, so `keyAbility.selected` fills itself | pf2e.mjs source (~53680, ~36862) and `kineticist.json` | a fake actor with `classDCs: { kineticist: { dc: { value: 27 } } }` beside one with none |
| kinetic state | `kineticState(actor)` needs the `kinetic-gate` item AND an element gate item (`fire-gate`) or the prepared flag `flags.pf2e.kineticist.elements` (an Array of `{ label, value }`); aura via the `effect-kinetic-aura` item or roll option `self:effect:kinetic-aura` | `kinetic-state.mjs` ~83 | live-shaped flag array beside slug-only items |
| pack items | slugs `kineticist` (classes pack), `kinetic-gate`, `fire-gate`, `kinetic-aura` (class features), `effect-kinetic-aura` (feat-effects), `walk-through-the-conflagration` (feats, level 14); resolved by slug from the pack index, never by a hard-coded id | `~/pf2e-data/packs/pf2e` (tag pf2e-8.7.2) | the real pack JSON read in tests |
| rule prompts | `kinetic-gate` has ChoiceSets (`kinetic-gate:initial`: dual or single gate; `elementOne`, `elementTwo`) and `fire-gate` has `impulseOne`/`impulseTwo` (level-1 fire impulses such as Burning Jet); an unanswered ChoiceSet opens a dialog on the GM client | pack JSON rules | tests assert every ChoiceSet of the copied items has a preset answer |
| scratch scene | scene flag `scratch: { runId, createdAt, actorIds }`, name prefix `zz-scratch` | `scratch-dungeon.mjs` | the `isScratchScene` fixtures of `tests/scratch-dungeon*.test.mjs` |

## Review Focus

1. A name that already exists, even a real actor's, refuses before anything is created (Task 2).
2. A Party member's token anywhere on the scene refuses both hooks (Task 2).
3. A ChoiceSet left unanswered would open a dialog on the GM's screen: the build presets every selection and a test fails if a copied item has a ChoiceSet with no preset (Task 3).
4. A failed build (one item dropped by the system) deletes the half-built actor and creates nothing else (Task 3).
5. Deleting the scratch dungeon removes the actor and leaves a same-named real actor alone (Task 4).
6. A built actor must not start the Conflagration route in real play: its name starts with `zz`, so the `isScratchPlayerActor` and zz-clone checks already confine it; no new bypass is added (Task 2).

---

## File Structure

- Create `scripts/scratch-kineticist.mjs`: guards, `createScratchKineticistApi(deps)`, `removeScratchKineticistsOnScene`.
- Modify `scripts/module.mjs` (~879-881): spread `...createScratchKineticistApi()` into `extraApi`; add `removeScratchKineticistsOnScene` to the `chainCleanups(...)` at ~879.
- Tests: `tests/scratch-kineticist.test.mjs`, `tests/scratch-kineticist-pack.test.mjs` (reads the real pack JSON), `tests/scratch-kineticist-wiring.test.mjs`.
- Modify `docs/architecture.md` and `GROUPS` (Task 5).

---

### Task 1: Live probe of class creation (ops-verifier, before Task 3)

**Files:** none (a comment on #4420).

pf2e's `ItemPF2e` creation path calls `createGrantedItems` for a class (pf2e.mjs ~47229, ~53671), so creating the Kineticist class item may itself grant Kinetic Gate, Kinetic Aura, Impulses and every other class feature up to the actor's level, with the ChoiceSet prompts above. The spec assumes a bare class. This cannot be settled from the source alone.

- [ ] **Step 1: The ops-verifier probes** on a scratch scene under the zz scratch scope (a throwaway `zz...` character, level 14, deleted afterwards): create the pack's Kineticist class item once; record on #4420 (a) whether granted features appeared (names), (b) whether any ChoiceSet dialog opened, (c) whether `actor.classDC.dc.value` is finite, (d) which `rulesSelections` flag names the gate's ChoiceSets used (read from the created Kinetic Gate item's `flags.pf2e.rulesSelections`). Then try creating the actor with `items: [...]` (class plus a Kinetic Gate copy carrying preset `flags.pf2e.rulesSelections`) in one `Actor.create` call and record the same four facts.
- [ ] **Step 2: Record the decision** as a comment: strategy **A** (the class grants its features; the builder presets answers and does not create the features itself) or strategy **B** (the class is bare or its grants are skipped; the builder creates the six items itself). Task 3 implements the strategy the comment names; if neither strategy answers every ChoiceSet without a dialog, the ops-verifier files a capability request through the dispatcher instead of guessing.

### Task 2: The leaf, its guards and `placeScratchFire`

**Files:** Create `scripts/scratch-kineticist.mjs`; Test `tests/scratch-kineticist.test.mjs`.

**Interfaces:**
- Consumes: `isScratchScene` (`scratch-dungeon.mjs`; import it if that file stays import-light, else inject it as `deps.isScratchScene`), `registerSpellFire` (`fire-sources.mjs`; injected as `deps.registerFire`).
- Produces: `export function createScratchKineticistApi(deps = {})` returning `{ buildScratchKineticist(sceneId, opts), placeScratchFire(sceneId, { cell }) }`; `deps`: `isGm`, `getScene`, `isScratchScene`, `partyMemberIds`, `findPackItem(packId, slug)`, `createActor`, `registerFire`, `runId`. `export async function removeScratchKineticistsOnScene(sceneId)` (Task 4). `cell` is `{ col, row }` of integers, converted with `scene.grid.size`: token top-left pixel `x = col * size`. `placeScratchFire` returns `{ ok: true, sourceId, cell }`.

- [ ] **Step 1: Write the failing tests** (fakes with live shapes: a scene with `tokens` Collection, `grid.size`, `dimensions.sceneRect`, the scratch flag): every refusal pinned for both hooks, each asserting nothing was created and no fire registered: not GM; unknown scene; a scene without the scratch flag; a name without the `zz-scratch` prefix; a Party member's token present; `cell` outside the scene, non-integer or missing `row`; plus for the build: name not starting `zz`, an existing actor of that name, `level` 13 or 21 or 14.5, the fourth build on one scene. `placeScratchFire` with a good cell calls `registerFire(scene, { position: { x: col*size, y: row*size }, magical: true })` once.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-kineticist.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the guards and `placeScratchFire`; `buildScratchKineticist` stops after the guards in this task (Task 3 completes it).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4420): scratch kineticist guards and placeScratchFire`.

### Task 3: `buildScratchKineticist`

**Files:** Modify `scripts/scratch-kineticist.mjs`; Test `tests/scratch-kineticist.test.mjs`, `tests/scratch-kineticist-pack.test.mjs`.

**Interfaces:**
- Produces: `buildScratchKineticist(sceneId, { name, level = 14, cell? })` returns `{ actorId, tokenId }` (`tokenId` null without `cell`). It creates the `character` actor (`system.details.level.value` = `level`, flag `zzScratch` = the run id), then the items by the strategy Task 1 recorded (A: class only, presets the ChoiceSet answers on what it grants; B: the six pack copies), each flagged `testFixture`, with `flags.pf2e.rulesSelections` preset from a table `KINETICIST_SELECTIONS` (single gate, fire, `impulseOne` = Burning Jet) so no dialog opens; then `effect-kinetic-aura` and the feat. With `cell`, it places a token at that cell (`actor.getTokenDocument` then `scene.createEmbeddedDocuments("Token", ...)`). A throw or a dropped item deletes the actor and rethrows with "nothing created". It records `{ sceneId, actorId }` for Task 4.

- [ ] **Step 1: Write the failing tests**: (a) with fakes, a build creates one actor named as asked, flagged `zzScratch`, with the expected items each carrying `testFixture`; the token is created only with a `cell`, at `x = col*size`, `y = row*size`; (b) a dropped item (the fake `createEmbeddedDocuments` returns `[]`) deletes the actor and throws; (c) the copied items come from `findPackItem` and `_id` is removed; (d) in `tests/scratch-kineticist-pack.test.mjs`, read the real pack JSON (`~/pf2e-data/packs/pf2e`, tag pf2e-8.7.2) for the six slugs: each exists, and for every ChoiceSet in the copied items' rules that is active for a level-14 kineticist the `KINETICIST_SELECTIONS` table has an answer that is among the choices (or passes the filter); the feat's `parseTargetedFeat` shape is `conflagration` and its description hash is the one `conflagration-walk-feat.mjs` expects; (e) with a fake actor shaped as the live one (items by slug, `classDCs`, the prepared flag `flags.pf2e.kineticist.elements` as `[{ label, value: "fire" }]`): `kineticState` is a kineticist with `auraActive`, `classDcOf` finite and `computeConflagrationEntries` returns two entries (whorl before and after) with a lit fire source beside a free cell.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-kineticist.test.mjs tests/scratch-kineticist-pack.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the build per the strategy; keep it under one screen by looping a table of `{ pack, slug, selections? }`.
- [ ] **Step 4: Run** the same command plus `tests/kinetic-state.test.mjs` and the Conflagration tests (`ls tests | grep -i conflagration`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4420): buildScratchKineticist`.

### Task 4: Cleanup and wiring

**Files:** Modify `scripts/scratch-kineticist.mjs`, `scripts/module.mjs` (~879-881); Test `tests/scratch-kineticist.test.mjs`, `tests/scratch-kineticist-wiring.test.mjs`.

**Interfaces:** `removeScratchKineticistsOnScene(sceneId)` deletes each recorded actor whose `zzScratch` flag is a non-empty string and whose name starts with `zz`, never throws, and forgets the record; `module.mjs` adds it to `chainCleanups(clearForcedDecisionsOnScene, removeFixtureItemsOnScene, removeScratchKineticistsOnScene)` and spreads `...createScratchKineticistApi({ ... })` into `extraApi`.

- [ ] **Step 1: Write the failing tests**: (a) cleanup deletes the recorded actor and not a same-named real actor (its flag is missing); (b) a throwing delete does not stop the others and does not throw; (c) a source scan: `module.mjs` contains `createScratchKineticistApi(` once inside `extraApi` and `removeScratchKineticistsOnScene` inside the `chainCleanups(` call; (d) the module-load test passes.
- [ ] **Step 2: Run** `npx vitest run tests/scratch-kineticist.test.mjs tests/scratch-kineticist-wiring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both.
- [ ] **Step 4: Run** those files, the module-load test, `tests/scratch-dungeon*.test.mjs` and the ~31 whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(#4420): clean up the scratch kineticist with the scene`.

### Task 5: Architecture docs

**Files:** Modify `docs/architecture.md`, the `GROUPS` list.

- [ ] **Step 1: Run** the `update-architecture-docs` skill: add `scratch-kineticist.mjs` beside `fixture-items.mjs` (imports only the scratch-scene guard and `fire-sources.mjs`; reads `game` inside calls). Do not edit the Mermaid block or `docs/dungeon-combat-clusters.md`.
- [ ] **Step 2: Run** the architecture-doc tests the skill names. Expected: PASS.
- [ ] **Step 3: Commit** `docs(#4420): scratch kineticist in the architecture`.

## Gate

- Targeted tests: the files above, the module-load test and the ~31 whole-`scripts/` scan guards.
- Live acceptance by the ops-verifier on a scratch scene (`noRewards`, `holdAi`) with a 2-segment troop: `buildScratchKineticist` and `placeScratchFire`, `startScratchCombat`, two Conflagration entries (whorl before and after), then `runCandidate` (#4380 scratch player path) runs the route; `deleteScratchDungeon` removes the actor. Live world writes only under the zz scratch scope.
- Deployment impact: code only. Architecture impact: Task 5.

## Self-review

- Spec coverage: both hooks and guards (Task 2), the build and the open class-DC item (Task 3 and the live-shape table), cleanup (Task 4), acceptance (gate), architecture (Task 5).
- Open item answered: pf2e's class item itself creates `classDCs[slug]` (rank 1, primary), so a bare Kineticist class gives a class DC without another class feature.
- Departure for the specifier: creating a class item may grant all its class features through pf2e's own `createGrantedItems` (with ChoiceSet dialogs), so the spec's "bare class plus six items" may double-grant; Task 1 is a short ops-verifier probe that decides the build strategy before Task 3, and the builder presets every ChoiceSet answer.
- Types: `buildScratchKineticist` returns `{ actorId, tokenId }` and `placeScratchFire` `{ ok, sourceId, cell }` everywhere; the record is `{ sceneId, actorId }`.
- Proportion: signatures, assertions and one table; no bodies.
