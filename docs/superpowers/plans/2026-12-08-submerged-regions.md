# Submerged Regions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `submerged` flag on the module's water Terrain behavior makes a creature that ends its movement in such a Region start holding its breath (`Effect: Remaining Air`), and resets its air when it ends movement outside.

**Architecture:** The behavior's data model gains `submerged`; `terrainAt` reports it per zone. A new `scripts/submerged-regions.mjs` holds the pure decision (`submergedAt`, `breathesAir`, `planSubmersion`) and an injectable `reconcileSubmersion(tokenDoc, deps)`; `dungeon-combat.mjs` supplies the Foundry deps and `module.mjs` registers the hooks. Air is created through a new exported helper in `save-outcome-effects.mjs` (the body of the private `ensureRemainingAir`) and removed through the existing `restoreAir`.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-submerged-regions-design.md` (#1201)

## Global Constraints

- Flag `submerged` is a boolean, default `false`, meaningful only with kind `water`; existing Regions unchanged.
- Entry: `5 + Con modifier` rounds with the Breath Control factor (`maxAirRounds({ conMod, extensionFactor })`), the system's `Effect: Remaining Air`, flagged as created by a submerged Region, plus a short chat line.
- Exempt: `aquatic` and `amphibious` creatures; creatures where `actorDoesNotBreathe(actor)` (#1395); a creature already carrying any Remaining Air effect (e.g. from Drown).
- Leaving: `restoreAir` (air resets to full), but ONLY when the creature's air effect carries the submerged-Region flag; a Drown effect is never removed.
- Only a token's end-of-movement position counts (never mid-path); elevation is part of the point test; overlapping submerged Regions count as one; an unreadable Region/terrain result means "not submerged" and changes nothing; a non-active-GM client does nothing.
- Deleting a submerged Region removes the Region-created effects of creatures inside it.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module code only; no `tools/agent-service/` change, no `ops` ticket. Needs a live playtest, so the worker moves #1201 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1201". Live check: a scene Region with Terrain kind water + submerged, a token walking in and out.

## Architecture impact

New file `scripts/submerged-regions.mjs` (imports `terrain.mjs`, `breath-hooks.mjs`, `breath-math.mjs`, `save-outcome-effects.mjs`; imported by `dungeon-combat.mjs`). Task 4 refreshes `docs/architecture.md` via the `update-architecture-docs` skill.

## Planner decisions

- **Region-created marker:** the air effect's flag `flags.pf2e-dungeon-crawl.saveOutcome` is `{ kind: "remainingAir", whileGrabbed: false, submerged: true }`. `findSaveOutcomeEffects(actor, "remainingAir")` already finds it; leaving checks `.some(e => e.flags?.[MODULE_ID]?.saveOutcome?.submerged === true)` and then calls `restoreAir`. A creature never holds two air effects (both creators refuse when one exists), so no mixed case exists.
- **"End of movement" detection:** `updateToken` fires per position write, and module/player movement can write several times along a path. The hook coalesces writes per token with a trailing debounce (`SETTLE_MS = 400`, injected timer so tests are synchronous) and reconciles at the settled position. Triggers: `updateToken` when the change includes `x`, `y` or `elevation`; `createToken`.
- **Region changes:** `createRegion`, `updateRegion`, `deleteRegion`, `createRegionBehavior`, `updateRegionBehavior`, `deleteRegionBehavior` re-reconcile every token on that scene, once per scene per tick (coalesced by the same debouncer keyed by scene id). Foundry's `deleteRegion` runs after the Region is gone from `scene.regions` in the hook's callback, so the point test then reports "not inside" and the stop path removes the creature's Region-created effects; the test pins this with a fake scene that no longer lists the Region.
- **Who:** every token whose actor has a `system.attributes.hp` (characters and NPCs alike), not only combatants; air only ticks in combat (#1095), outside combat the effect just sits there with its counter.
- **Surface swimming** (`submerged` false) never creates air, by construction.

## Review Focus

- A token passing THROUGH a submerged Region during a multi-step move and ending outside: no air effect left behind (Task 3 test using the debouncer).
- A creature that already holds a Drown air effect enters and leaves: its effect is untouched in both directions (Task 2/3 tests).
- Aquatic and `no-breath` creatures never get air, including when the Region is created under them (Task 3 test).
- A Region unreadable (throwing `testPoint`) near a token holding Region-created air: the effect is kept, not removed (Task 2 test).
- Two overlapping submerged Regions: leaving one while still in the other changes nothing (Task 2 test).

### Task 1: The flag

**Files:**
- Modify: `scripts/terrain-region-behavior.mjs` (`defineSchema`), `scripts/terrain.mjs` (`terrainAt` zones), `lang/en.json` (a `PF2EDC.Region.Terrain.Submerged` label next to the existing Kind label; find the file with `grep -rn "PF2EDC.Region.Terrain.Kind" lang/`)
- Test: `tests/terrain-region-behavior.test.mjs`, `tests/terrain.test.mjs`

**Interfaces:**
- Produces: schema field `submerged: BooleanField({ required: false, nullable: false, initial: false })`; `terrainAt(...).zones[i].submerged: boolean` (true only when the behavior's kind is `water` and the field is true; a non-water kind reports false).

- [ ] **Step 1: Write the failing tests:** the schema has `submerged` with initial `false`; `terrainAt` over a fake Region with a water behavior `{ kind: "water", submerged: true }` reports `zones[0].submerged === true`; the same with kind `lava` reports false; a water behavior without the field reports false; existing zone fields unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/terrain-region-behavior.test.mjs tests/terrain.test.mjs` → FAIL. **Step 3: Implement** (the test file's `foundry.data.fields` stub needs `BooleanField`; extend the stub in the test, not production). **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1201: submerged flag on the water Terrain behavior"`

### Task 2: Pure decision and reconcile

**Files:**
- Create: `scripts/submerged-regions.mjs`
- Modify: `scripts/save-outcome-effects.mjs` (export `createRemainingAir`)
- Test: `tests/submerged-regions.test.mjs`, `tests/save-outcome-hooks.breath.test.mjs`

**Interfaces:**
- Produces in `save-outcome-effects.mjs`: `export async function createRemainingAir(actor, { whileGrabbed = false, submerged = false } = {}): Promise<{ created: boolean, rounds?: number, reason?: string }>`; `ensureRemainingAir` becomes a caller of it (behaviour and its string results unchanged); the `submerged` option sets `saveOutcome.submerged: true` in the flag.
- Produces in `submerged-regions.mjs`:
  - `submergedAt(scene, point, { terrainAt = defaultTerrainAt } = {}): boolean` — true when any `zones` entry has `submerged`; false on any error.
  - `breathesAir(actor): boolean` — false for `aquatic`/`amphibious` traits (`actor.traits` Set or `system.traits.value`) or `actorDoesNotBreathe(actor)` (imported from `npc-ability-parse.mjs`).
  - `planSubmersion({ inside, breathes, hasAir, hasRegionAir }): "start" | "stop" | null` — start when inside, breathes and not hasAir; stop when not inside and hasRegionAir; else null. (An unreadable result must be passed by the caller as `inside: null`, which yields null.)
  - `reconcileSubmersion(tokenDoc, deps): Promise<"start"|"stop"|null>` — `deps = { isActiveGm(), pointOf(tokenDoc) -> { x, y, elevation } , createAir(actor), restoreAir(actor), announce(html), terrainAt? }`; never throws; does nothing when not the active GM or the token has no actor/scene.

- [ ] **Step 1: Write the failing tests:** `submergedAt` true/false/throwing; `breathesAir` for a plain creature, an aquatic one, an amphibious one, a `no-breath` item and a suffocation-immune one; the whole `planSubmersion` table (8 input rows); `reconcileSubmersion`: entering starts air once and announces, a second call with air present does nothing; leaving with Region-flagged air calls `restoreAir` and announces, leaving with an unflagged (Drown) air effect does nothing; exempt creatures never start; non-GM does nothing; a `terrainAt` that throws changes nothing in either direction; overlapping Regions (two zones, one removed) keep air; `createRemainingAir` creates the effect with `badge.value = max = rounds` and the `submerged` flag, returns `{ created: false, reason: "already holding its breath" }` when one exists (add to `save-outcome-hooks.breath.test.mjs`, which already covers `ensureRemainingAir`).
- [ ] **Step 2: Run** `npx vitest run tests/submerged-regions.test.mjs tests/save-outcome-hooks.breath.test.mjs` → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1201: submerged-region decision and reconcile"`

### Task 3: Foundry wiring

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`installSubmergedRegions()` export and `makeSubmergedDeps()`), `scripts/module.mjs` (import it beside `installAirActions` and add `safeRegister("installSubmergedRegions", () => installSubmergedRegions());` right after `safeRegister("installAirActions", ...)`, module.mjs ~1445)
- Create (in `submerged-regions.mjs`): `export function registerSubmergedHooks(deps, { hooks = globalThis.Hooks, setTimer = setTimeout, clearTimer = clearTimeout, settleMs = 400 } = {})`
- Test: `tests/submerged-regions.test.mjs`, `tests/dungeon-combat-submerged-regions.test.mjs`

**Interfaces:**
- Produces: `registerSubmergedHooks` registers `createToken` (reconcile that token), `updateToken` (only when `changes` has `x`, `y` or `elevation`), and `createRegion`/`updateRegion`/`deleteRegion`/`createRegionBehavior`/`updateRegionBehavior`/`deleteRegionBehavior` (reconcile every token of the owning scene; for behavior hooks the scene is `doc.parent?.parent`); calls are debounced per key (token id, or `scene:<id>`) with `setTimer(fn, settleMs)`; each callback catches and logs. `deps` adds `tokensOf(scene): TokenDocument[]` and `sceneOf(doc)`.
- `makeSubmergedDeps()` in `dungeon-combat.mjs`: `isActiveGm: isActiveGmClient`, `pointOf: (t) => ({ x: t.x + (t.width * gridSize) / 2, y: t.y + (t.height * gridSize) / 2, elevation: t.elevation ?? 0 })` (grid size from `t.parent.grid.size`), `createAir: (actor) => createRemainingAir(actor, { submerged: true })`, `restoreAir`, `announce: (html) => ChatMessage.create({ content: html })`.

- [ ] **Step 1: Write the failing tests:** with fake hooks and a manual timer: an `updateToken` with only `hidden` changed schedules nothing; three rapid `updateToken` position writes for one token produce one reconcile at the last position (a path through a submerged Region ending outside leaves no air effect: use a deps whose `pointOf` returns the settled position); `createToken` reconciles; each Region/behavior hook reconciles all tokens of the scene once, even when two hooks fire in one tick; `deleteRegion` (fake scene no longer listing the Region) stops air for a token inside it that holds Region-flagged air; a throwing reconcile is caught and logged and the other tokens still run; `makeSubmergedDeps().pointOf` returns the token centre with elevation.
- [ ] **Step 2: Run** the two files → FAIL. **Step 3: Implement.** **Step 4: Run** the two files plus `tests/breath-hooks.test.mjs tests/breath-restore.test.mjs tests/terrain-elevation.test.mjs` → PASS.
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1201: wire submerged Regions to token and Region hooks"`

### Task 4: Architecture docs, version, gate

- [ ] **Step 1:** Run the `update-architecture-docs` skill: add `submerged-regions.mjs` to the graph and a short subsystem sentence (a `submerged` water Terrain Region starts and stops Remaining Air at a token's settled position; creation reuses `save-outcome-effects.mjs`, removal `breath-hooks.mjs`'s `restoreAir`).
- [ ] **Step 2:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s (0.131.155 when planned).
- [ ] **Step 3: Gate:** full `npx vitest run` → PASS.
- [ ] **Step 4: Commit** `git add -A && git commit -m "#1201: architecture docs and version bump"`; open the PR "Refs #1201"; merge with explicit `--subject/--body`; apply `verification`; release `in progress` and `claimed`.
