# Scene-Gated Heals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Scented Candle Homunculus (Dunk in Wax), the Bloom Cultist (Absorb the Bloom) and the Drainberry Bush (Consume Berries) use their self-heals, gated by a GM-drawn scene marker Region, a 24-hour world-time lockout and a rolled berry counter.

**Architecture:** A new "Scene marker" Region behavior (one slug field) and a pure `scripts/scene-marker.mjs` (slug read, footprint-in-region test with an adjacency ring). Three entries join #1686's own-state table (`data/npc-own-state-abilities.json`), which already carries `requirements` predicates, a `heal` effect and a frequency; the table grammar gains an `inMarker` predicate and two optional heal fields (`lockoutSeconds`, `spendsCounter`). A small pure `scripts/npc-heal-records.mjs` reads and writes the lockout and the counter as actor flags.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-11-scene-gated-heals-design.md` (#1935; split from #1744)

## Global Constraints

- Real texts (8.7.2, pinned per item by `descriptionHash`, each its own entry; the worker computes the hashes from the real items): Dunk in Wax (Scented Candle Homunculus, one-shot-bestiary/a-fistful-of-flowers; 2 actions, trait move): "adjacent to the large wax cauldron ... heals 2d6", no use limit. Absorb the Bloom (Bloom Cultist, kingmaker-bestiary; 1 action; divine, manipulate): places a hand against the wall or floor in the Cradle of Lamashtu, heals 4d6, "can't Absorb the Bloom for 24 hours". Consume Berries (Drainberry Bush, pathfinder-monster-core-2; 1 action; healing, primal, vitality): one cluster of blood berries, regains 2d8+10, that cluster dies. The bush's Blood Berries item says it has `1d6+3` clusters when encountered, each lasting a day.
- Region behavior type id `pf2e-dungeon-crawl.sceneMarker`, one required text field `slug` (kebab-case, `^[a-z0-9][a-z0-9-]*$`), declared under `documentTypes.RegionBehavior` in `module.json` as `"sceneMarker": {}`, registered at `init` beside the terrain, trigger and zone-effect behaviors, with `PF2EDC.Region.SceneMarker.*` lang strings.
- Predicate `{ "type": "inMarker", "slug": "<slug>", "adjacent": true? }` joins the closed predicate set in `npcSelfRequirementHolds` and the own-state table validator. It holds when the creature's token footprint is inside a Region of the current scene carrying that slug; with `adjacent: true` also when any footprint cell is within one square of it (Dunk in Wax only). No such Region in the scene, or an unreadable scene or token: false (never a guessed location), and a once-per-scene, per-slug GM note and AI-log line says which marker is needed.
- Heal effect additions (own-state `effect.kind: "heal"`): optional `lockoutSeconds` (positive integer; Absorb the Bloom 86400) and optional `spendsCounter: { key, rollFormula, sourceItem: { name, descriptionHash } }` (Consume Berries: key `blood-berries`, `rollFormula "1d6+3"`, sourceItem the Blood Berries item). Lockout: actor flag `flags.pf2e-dungeon-crawl.healLockouts = { "<ability slug>": <worldTime expiry> }`, written after the heal lands, ignored once past, not tied to a combat (it survives combat deletion). A failed lockout write is logged and never blocks the heal; an unreadable lockout record counts as not locked.
- Counter: actor flag `flags.pf2e-dungeon-crawl.healCounters = { "<key>": <integer> }`. The first time the ability is considered for a creature with no counter, the formula is rolled once and stored; each use stores one fewer; at zero the ability is not offered; an unreadable counter reads as zero. The roll formula is only trusted when the actor's own `sourceItem` text still hashes to the pinned `descriptionHash`; otherwise the counter is zero.
- Left out and said so in the entries' `limitations`: berry growth from Drain Blood and the one-day expiry of a cluster, and players consuming berries (Blood Berries' own healing property); also the audit rows stop being listed under #1935 in `LEFT_OUT`.
- Foundry 14 only. Deployment impact: `scripts/`, `lang/`, `data/` and `module.json` (`documentTypes`): world reload on the GM client after the update, no restart; scenes need their marker Regions drawn by the GM (named in the PR and entries). Architecture impact: two new `scripts/` files, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number, update `download` URL); this PR edits the manifest's `documentTypes`, so rebase carefully against other manifest edits.

## Review Focus

- A scene with no marker Region: none of the three is offered, the GM is told which slug once, nothing throws.
- A token standing in two overlapping Regions, a Region that is not rectangular, and a large creature whose footprint only partly overlaps: the footprint test decides, not the center point alone (Task 1 tests).
- The lockout survives the combat being deleted and a world reload, and ends exactly at the expiry (Task 3 tests, no combat object).
- The berry counter is rolled once per creature, not per use or per combat, and two bushes keep separate counters (actor flags).
- A second Absorb the Bloom inside the 24 hours is not offered even when the first heal did not change HP (a full-HP use still starts the lockout, as the text does); decide by the heal "performed", and pin it in the test.

## Planner findings

- **Where the entries live.** #1744's gated-self table (`npc-gated-self.mjs`) lists these three in `LEFT_OUT` with a pointer to #1935, but its gates (item, coins, terrain-within-squares, none) cannot express a labelled Region marker or a counter. The own-state table (#1686: `requirements` predicates, a `heal` effect, `frequency`, `ownState` family offered by `ownStateOffer`, `dungeon-combat.mjs:25443`) already has the predicate shape the spec names, so the entries go there. Task 4 removes the three from the gated table's `LEFT_OUT` and points them at the own-state table; the audit tool `tools/npc-self-audit.mjs:256-258` maps them to #1744, so Task 4 re-points those three to `#1935` served.
- **No dependency on #1817.** The spec says the lockout is "a world-time actor record like #1817's", which is in progress; this plan uses its own small flag (`healLockouts`) so it can start now. If #1817 merges first, the worker may keep this as is: the two records are unrelated keys.
- **Frequency vs lockout.** The own-state entry's existing `frequency` is the item's own use count read from the item (Dunk in Wax and the others have none). Absorb the Bloom's 24-hour limit is in its text, not the item's frequency, hence `lockoutSeconds`.
- **"Adjacent" for Dunk in Wax** is the GM's Region plus a one-square ring around the creature's footprint; the GM draws the Region around the cauldron, so "inside or touching" is satisfied either way.

---

### Task 1: The Scene marker Region behavior and the pure marker logic

**Files:**
- Create: `scripts/scene-marker.mjs`, `scripts/scene-marker-region-behavior.mjs`
- Modify: `scripts/module.mjs` (import and call the register function at `init` beside the others, `:269-281`), `module.json` (`documentTypes.RegionBehavior.sceneMarker`), `lang/en.json`
- Test: `tests/scene-marker.test.mjs`, `tests/scene-marker-region-behavior.test.mjs`, `tests/module-manifests.test.mjs` (declared type)

**Interfaces:**
- Produces:
  - `SCENE_MARKER_BEHAVIOR_TYPE = "pf2e-dungeon-crawl.sceneMarker"`.
  - `markerSlugsOf(region): string[]` — slugs of the region's enabled sceneMarker behaviors (unreadable: `[]`).
  - `tokenInMarker(token, regions, slug, { adjacent = false, gridSize }): boolean` — footprint cells (size from the token's width and height in squares) tested with `region.testPoint({x, y, elevation})` at each cell center; `adjacent` also tests the ring of cells one square out; any thrown or missing `testPoint` yields false.
  - `markerRegionsOf(scene, slug): Region[]`.
  - `registerSceneMarkerRegionBehavior(config = CONFIG)` and `buildSceneMarkerRegionBehaviorType()` (same lazy-`foundry` shape as `terrain-region-behavior.mjs`; schema `slug: StringField({ required: true, blank: false, initial: "" })` with a kebab-case validation message).

- [ ] **Step 1: Write failing tests:** `markerSlugsOf` reads one and several behaviors and ignores a disabled one and a terrain behavior; `tokenInMarker` for a 1x1 token inside, outside and on the edge, a 2x2 token overlapping by one cell (true), the ring (`adjacent` true when one square away, false when two away), no regions false, a `testPoint` that throws false; the register function adds `dataModels`, `typeIcons`, `typeLabels` for the type; the manifest test asserts `sceneMarker` is declared.
- [ ] **Step 2: Run** `npx vitest run tests/scene-marker.test.mjs tests/scene-marker-region-behavior.test.mjs tests/module-manifests.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the two files, the `module.json` declaration and the lang strings (`PF2EDC.Region.SceneMarker.Label` "Dungeon Crawl Scene Marker", `.Slug` "Marker slug").
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `#1935: Scene marker Region behavior`.

### Task 2: The `inMarker` predicate and the table grammar

**Files:**
- Modify: `scripts/npc-own-state.mjs` (`predicateProblems`: `inMarker`; `effectProblems`: heal `lockoutSeconds` and `spendsCounter`; the schema `data/schema/npc-own-state-abilities.schema.json`), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` case `inMarker`; the once-per-scene-per-slug note), `tests/npc-own-state.test.mjs`
- Test: `tests/npc-own-state.test.mjs`, `tests/dungeon-combat-in-marker.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1 (`markerRegionsOf`, `tokenInMarker`).
- Produces: predicate `{ type: "inMarker", slug, adjacent? }` accepted by `validateOwnStateTable` and evaluated by `npcSelfRequirementHolds(predicate, actor, opponents, ctx)` with the actor's token (`ctx.combatant.token`, else the actor's first active token) and `ctx.combat.scene` (else `canvas.scene`); heal effect validator accepts `lockoutSeconds` (positive integer) and `spendsCounter { key (kebab), rollFormula (dice), sourceItem { name, descriptionHash (14 hex) } }`.

- [ ] **Step 1: Write failing tests:** validator accepts and rejects (`inMarker` without slug, a bad slug, `adjacent` not boolean, `lockoutSeconds` 0 or fractional, a `spendsCounter` missing a field, an unknown extra field); evaluator: token in a Region with the slug holds, in a Region with another slug does not, no Region in the scene does not, `adjacent` ring case, a missing scene or token does not (and does not throw); the GM note fires once per scene and slug across repeated evaluations (inject the note sink).
- [ ] **Step 2: Run** `npx vitest run tests/npc-own-state.test.mjs tests/dungeon-combat-in-marker.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the validator additions and the `inMarker` case; the note goes through the module's existing GM-whisper helper if one exists for "not offered" notices (the worker finds the precedent used by #1774's terrain-not-readable or the gated Rebuild report), else a once-per-session `console.info` plus one GM whisper chat line.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-own-state-apply.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1935: inMarker predicate and heal lockout/counter grammar`.

### Task 3: Lockout and counter records, and applying the heals

**Files:**
- Create: `scripts/npc-heal-records.mjs`, `tests/npc-heal-records.test.mjs`
- Modify: `scripts/npc-own-state-apply.mjs` (heal effect: after a performed heal write the lockout and spend the counter), `scripts/dungeon-combat.mjs` (`ownStateOffer`: not offered while locked or at a zero counter; the counter rolled on first consideration; `applyNpcOwnState` deps: `lockout`, `counter`), tests `tests/npc-own-state-apply.test.mjs`, `tests/dungeon-combat-own-state-heal-records.test.mjs` (new)

**Interfaces:**
- Produces in `npc-heal-records.mjs` (pure, actor and clock injected):
  - `lockedOut(actor, slug, now): boolean`; `withLockout(record, slug, expiry, now): object` (prunes expired, never mutates).
  - `readCounter(actor, key): number | null` (null when absent, 0 when unreadable); `counterAfterRoll(actor, spec, { roll, itemText })` rules: returns the stored value when present, else rolls `spec.rollFormula` only if `descriptionHash(itemText) === spec.sourceItem.descriptionHash`, else 0; `spendOne(value): number`.
- Consumes: the heal effect's `lockoutSeconds` / `spendsCounter`; `descriptionHash` from `npc-prose-table.mjs`.

- [ ] **Step 1: Write failing tests:** lockout written with `now + 86400` after a performed heal, ability not offered at `now + 86399` and offered at `now + 86400`, no combat object involved; a failed flag write logs and still reports the heal; counter rolled once (a second consideration does not re-roll), decremented per use, not offered at zero, two actors independent; a changed source item text yields counter 0 and no heal; an unreadable counter reads as zero; heals do not exceed max HP (`applyNpcSelfHeal` clamps; assert healed amount reported); a use at full HP still starts the lockout and spends a berry (the heal was "performed", per Review Focus).
- [ ] **Step 2: Run** `npx vitest run tests/npc-heal-records.test.mjs tests/dungeon-combat-own-state-heal-records.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and wire them into the offer and apply paths (flags written with `actor.setFlag`; reads with `actor.getFlag`, both wrapped so a throw degrades as above).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/npc-own-state-apply.test.mjs tests/dungeon-combat-own-state*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1935: heal lockout and berry counter records`.

### Task 4: The three entries, audit rows and release

**Files:**
- Modify: `data/npc-own-state-abilities.json` (three entries), `scripts/npc-gated-self.mjs` (`LEFT_OUT`: remove the three rows or reword to "served by the own-state table (#1935)", keeping the gated table's own left-out count test consistent), `tools/npc-self-audit.mjs` (`:256-258` map the three to the own-state table instead of #1744), `tests/fixtures/npc-self-ability-audit.json` (regenerate with `UPDATE_NPC_SELF_AUDIT=1`), `tests/npc-gated-self.test.mjs` and `tests/npc-own-state-table.test.mjs` (counts and the three new entries), `docs/architecture.md` (via `update-architecture-docs`), `module.json`
- Test: `tests/npc-own-state-scene-heals.test.mjs` (new)

- [ ] **Step 1: Write failing tests:** each entry validates and is hash-pinned to the real item (hashes computed from the 8.7.2 items, never copied from this plan); Dunk in Wax: cost 2, requirement `inMarker wax-cauldron adjacent`, heal `2d6`, no lockout; Absorb the Bloom: cost 1, requirement `inMarker cradle-of-lamashtu`, heal `4d6`, `lockoutSeconds 86400`; Consume Berries: cost 1, no marker requirement, heal `2d8+10`, `spendsCounter` with the Blood Berries `descriptionHash`; the audit lists the three as served; the gated table's left-out rows no longer include them (counts updated with a `// #1935` comment).
- [ ] **Step 2: Run** `npx vitest run tests/npc-own-state-scene-heals.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Write the entries** (reviewer notes quote each text and the three out-of-scope items), update the gated table and audit tool, regenerate the audit fixture.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5:** Run `update-architecture-docs` (new `scene-marker.mjs`, `scene-marker-region-behavior.mjs`, `npc-heal-records.mjs`); fetch `origin/main`; bump `module.json` (patch, `download` URL); commit `#1935: scene-gated heals (vX.Y.Z)`; merge with `Refs #1935` and `Refs #1744`, no closing keyword; move #1935 to `verification` (live test needs GM-drawn Regions).

### Gate

- `npx vitest run` green; `tests/module-manifests.test.mjs` green. World reload on the GM client after the update; no restart.
- Live check by the verifier: draw a Region with the Scene marker behavior slug `wax-cauldron` around a cauldron; the Homunculus beside it uses Dunk in Wax (2 actions, 2d6) and away from it does not; a Bloom Cultist inside a `cradle-of-lamashtu` Region absorbs once (4d6) and not again until 24 game hours later (also after the combat ends); a Drainberry Bush uses Consume Berries up to its rolled cluster count and then stops; a scene with no markers offers none and the GM gets a note naming the slug.
