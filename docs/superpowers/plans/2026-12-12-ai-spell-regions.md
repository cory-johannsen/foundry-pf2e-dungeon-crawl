# AI Spell Regions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an AI NPC casts a lasting area spell with the fire or darkness trait, place one Region carrying the same `flags.pf2e.origin` a player's placed spell gets, so #1594's fire detection and #1422's magical-darkness readers see it unchanged; remove it when the duration ends, on combat end for short spells, and through the existing Drench delete path.

**Architecture:** A new file `scripts/spell-region.mjs` holds the pure gate and Region-data builder plus `placeSpellRegion` and the sweep. The two AI area-spell executors in `scripts/dungeon-combat.mjs` call it right after the cast. A module flag on the Region (not the prose-zone flag) carries the cast key and the expiry, so prose zones' `removeAllZones` leaves these alone.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-ai-spell-regions-design.md`; builds on #1594 (`spellFireRegionSources`), #1422 (`resolveSpellOrigin`, `findMagicalDarknessAreasAt`, `docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md`), `scripts/prose-zones.mjs` (`createEmbeddedDocuments("Region")` pattern).

## Global Constraints

- Scope (owner-chosen): an AI cast of a spell with an **area**, a **duration past instantaneous** and the **fire or darkness** trait places one Region per cast; nothing else (instant, other traits, single-target). `registerSpellFire` and the detection helpers are untouched.
- The Region carries `flags.pf2e.origin` exactly as `placeRegionFromItem` builds it: `{ name, slug, traits (copy of system.traits.value), ...spell.getOriginData() }` (`actor` uuid, `uuid`, `type: "spell"`, `rollOptions`, `castRank`, `variant`) and `flags.pf2e.areaShape` = the spell's area type; the module adds its own flag `flags.pf2e-dungeon-crawl.spellRegion = { castKey, expiresAtWorldTime, endsWithCombat }`.
- Placement is GM-client only, after the cast succeeded, at the point the module already computes (a burst/cylinder at the `centerId` token; an emanation at the caster). It never throws into the spell: a failure is `console.warn`ed and the spell's effects continue. A scene that already holds a Region with the same `castKey` gets none.
- Removal: `expiresAtWorldTime` reached (swept on `updateCombat` and `updateWorldTime`, active GM only); combat end removes those with `endsWithCombat`; Drench's existing `extinguish` deletes by region id and needs no change (a test pins it).
- Left out: cones, lines and squares (the candidate carries no facing or origin for them; the cast is logged as unplaced), other traits, non-area AI casts.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2115, stays open".

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (22 spells have an area, a duration and the fire or darkness trait: area types burst 14, cylinder 3, emanation 2, cone 1, square 1; durations `"1 minute"` (20), `"1 hour"`, `"1 round"`) and `pf2e.mjs` 8.7.2 (`placeRegionFromItem`, `shapeDataFromEffectArea`, `getOriginData`). Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| `spell.system.area` | `{ type: "burst", value: 20 }`; `null` for a spell with no area | prepared spell: the same object; `value` is a Number (feet), `type` a string key of `CONFIG.PF2E.areaTypes` |
| `spell.system.duration` | `{ value: "1 minute", sustained: false }`: **a string, not `{value, unit}`** (so `durationSecondsOf` does not apply); `""` or `"instant"`-like for instantaneous; some read `"until the end of the target's next turn"` | same strings; parse only `N round(s)`, `N minute(s)`, `N hour(s)`, `N day(s)`; anything else is unreadable and places nothing |
| `spell.system.traits.value` | Array of strings | an **Array** on the prepared item (the Region copies it with `deepClone`) |
| `spell.getOriginData()` | n/a (runtime) | `{ actor: <actor uuid string>, uuid, type: "spell", rollOptions: Array, castRank, variant }`; for an unlinked NPC the actor uuid is the token's (`Scene.s.Token.t.Actor.a`) |
| placed Region | n/a | `flags.pf2e.origin` per the 2026-12-02 note; `flags.pf2e.messageId` absent when no chat card; **no expiry field**: pf2e never expires a Region it placed (Task 1 Step 1 confirms), so the module owns expiry |
| `scene.regions` | n/a | a collection with `.contents`; `region.getFlag(MODULE_ID, "spellRegion")` reads the module flag |
| `areaCtx` | n/a | `{ centerType, centerId }`; `centerId` is a combatant id (burst/cylinder centre); `saveAreaFor` resolves its cell |

Type branches: area types burst, cylinder (circle at the centre), emanation (circle of token radius plus reach at the caster), cone, line, square, none (unplaced); fire only, darkness only, both, neither; duration parseable, instantaneous, unreadable; area as Number and as numeric string; traits Array and Set. Each is in the tests.

## Review Focus

- An instant, non-fire, non-darkness or single-target cast places nothing (Task 1).
- A failing `createEmbeddedDocuments` never stops the spell's damage and saves (Task 2).
- A second call for the same cast places no second Region (Tasks 1, 2).
- The placed Region is read unchanged by `spellFireRegionSources` and `findMagicalDarknessAreasAt`, rank and DC included (Task 1).
- Expiry and combat-end removal leave unrelated Regions, player-placed spell Regions and prose zones alone (Task 3).
- A Drench counteract finds the AI cast's Region and a success removes it (Task 3).

## Planner findings

- **The executors only run save-based area spells** (`castArea` and `castAreaTier` candidates), so the placeable set is a subset of the 22: those whose area type is burst, cylinder or emanation. The cone (Swallow Light) and the square (Floating Flame) are not placed; the spec's "shaped from the area the module already computes" has no facing for a cone, so the plan leaves them out and logs. Owner-review point.
- **pf2e never expires a placed Region**, and `sweepExpiredZones`/`removeAllZones` act only on the prose-zone flag, so the module needs its own flag and sweep. Using the zone flag instead would make `removeAllZones` delete a 1-hour darkness at every combat end.
- **`endsWithCombat`** is a plan decision: a duration of 1 minute or less (ten rounds) ends with the combat; longer ones persist until their world-time expiry. Owner-review point.
- **The cast key** is `${scene.id}:${combatant.id}:${spell.id}:${round}:${turn}` (a caster casts one spell once per turn slot with the same id; a repeat in the same turn needs a different action, so Task 2 appends a per-process counter only if a live check shows the same slot casting twice).
- Both executors share one call site, so the helper is called once per executor, after `castSpellEntry`.

---

### Task 1: The pure gate and Region data

**Files:**
- Create: `scripts/spell-region.mjs`
- Test: `tests/spell-region.test.mjs` (new)

**Interfaces:**
- Produces: `parseSpellDurationSeconds(duration) => number | null` (string forms above; `null` for instantaneous or unreadable); `spellRegionShape(spell, { centerPx, casterPx, tokenRadiusPx, gridSize, gridDistance }) => { type: "circle", x, y, radius } | null` (burst and cylinder at `centerPx`, emanation at `casterPx` with `tokenRadiusPx` added, others null); `qualifiesForSpellRegion(spell) => boolean` (area present, duration seconds > 0, traits include `fire` or `darkness`); `castKeyOf({ sceneId, combatantId, spellId, round, turn })`; `buildSpellRegionData({ spell, name, centerPx, casterPx, tokenRadiusPx, gridSize, gridDistance, worldTime, castKey }) => region data | null` with the origin flags and module flag from Global Constraints (`endsWithCombat` true when the duration is 60 s or less).

- [x] **Step 1 (live gate, worker, read-only):** on the live world print, for a player-placed area spell Region and for an AI NPC's lasting fire or darkness spell item: the Region's full `flags.pf2e`, whether any expiry field exists on the Region document, the spell's `system.area`, `system.duration`, `system.traits.value` and `getOriginData()`. Record on the ticket anything that differs from the table above (and whether an instantaneous area spell leaves no Region). Read only; no casting.
- [x] **Step 2: Write the failing tests:** `parseSpellDurationSeconds("1 minute")` is 60, `"1 round"` 6, `"1 hour"` 3600, `""`, `"instant"` and `"until the end of the target's next turn"` null; `qualifiesForSpellRegion` true for Darkness (burst 20, 1 minute, darkness) and Incendiary Aura-shaped (emanation 10, fire), false for an instant area fire spell, a lasting non-fire area spell, a lasting fire single-target spell, and a spell whose traits are a Set vs an Array (both qualify); `spellRegionShape` gives radius 100 for burst 20 on a 50-px grid at `centerPx`, adds the token radius for an emanation at `casterPx`, null for a cone and a square; `buildSpellRegionData` carries `flags.pf2e.origin` with `type: "spell"`, copied traits, `castRank`, actor and spell uuid strings, `areaShape`, and the module flag with `expiresAtWorldTime = worldTime + 60` and `endsWithCombat: true` (1 hour: false); a fixture shaped like the live Region round-trips through `spellFireRegionSources` (fire) and `findMagicalDarknessAreasAt` (darkness) with the rank and DC resolved, using a compendium-shaped and a live-shaped fixture; a spell with no `getOriginData` returns null.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/spell-region.test.mjs` FAIL.
- [x] **Step 4: Implement** the functions above.
- [x] **Step 5: Run to verify they pass,** plus `tests/fire-sources.test.mjs` and `tests/magical-darkness.test.mjs` (`ls tests | grep -i "fire-source\|magical-dark"`, name them). PASS.
- [x] **Step 6: Commit** `feat(#2115): spell Region data`.

---

### Task 2: Place the Region from both executors

**Files:**
- Modify: `scripts/spell-region.mjs` (`placeSpellRegion`), `scripts/dungeon-combat.mjs` (`castAreaSpellAndApplySaves`, `castTierScalingAreaSpellAndApplySaves`: one call each, right after `castSpellEntry`)
- Test: `tests/spell-region.test.mjs`, `tests/dungeon-combat-spell-region.test.mjs` (new)

**Interfaces:**
- Produces: `placeSpellRegion(scene, combatant, spell, areaCtx, deps = {}) => Promise<{ placed: boolean, reason?: string, regionId?: string }>`: returns `{ placed: false }` when not the active GM, when `qualifiesForSpellRegion` is false, when the shape is null (logs "unplaced"), or when `scene.regions` already holds a Region whose module flag has the same `castKey`; otherwise `scene.createEmbeddedDocuments("Region", [data])`. Never throws; a failure is `console.warn`ed with the ticket number and returns `{ placed: false, reason }`.

- [x] **Step 1: Write the failing tests:** a qualifying cast creates exactly one Region with the built data; the same cast key again creates none; an instant, non-fire and cone cast create none and make no `createEmbeddedDocuments` call; a `createEmbeddedDocuments` that rejects resolves `{ placed: false }`, warns once, and **the executor still returns its outcomes with the damage applied** (executor test with fakes); a non-GM client places nothing; both executors call it once after the cast and before the saves.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement** `placeSpellRegion` and the two one-line calls (the cast key uses the combat's `round` and `turn`).
- [x] **Step 4: Run to verify they pass,** plus the neighbours that test the two executors (`grep -ln "castAreaSpellAndApplySaves\|castTierScalingAreaSpellAndApplySaves" tests`, name them). PASS.
- [x] **Step 5: Commit** `feat(#2115): AI area spells place Regions`.

---

### Task 3: Ending the Region

**Files:**
- Modify: `scripts/spell-region.mjs` (`sweepExpiredSpellRegions`, `removeCombatSpellRegions`, `registerSpellRegionHooks`), `scripts/module.mjs` (`safeRegister`)
- Test: `tests/spell-region.test.mjs`, `tests/fire-sources.test.mjs` (Drench path)

**Interfaces:**
- Produces: `sweepExpiredSpellRegions(scene, worldTime)` removes Regions whose module flag `expiresAtWorldTime <= worldTime`; `removeCombatSpellRegions(scene)` removes those with `endsWithCombat`; `registerSpellRegionHooks(Hooks, isActiveGM)` on `updateCombat`, `updateWorldTime` and `deleteCombat`. Each acts only on Regions with the module flag and logs-and-continues on failure.

- [x] **Step 1: Write the failing tests:** an expired Region is removed and a not-yet-expired one stays; `deleteCombat` removes the 1-minute Region and keeps the 1-hour one; a Region with no module flag (player-placed, prose zone) is never touched by either; the hooks do nothing on a non-GM client; a removal that rejects does not stop the rest; `extinguish(scene, regionSource)` from `scripts/fire-sources.mjs` deletes a Region built by `buildSpellRegionData` by id (the Drench path, using the `region:` source id `spellFireRegionSources` makes).
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `tests/prose-zones.test.mjs` (unchanged). PASS.
- [x] **Step 5: Commit** `feat(#2115): spell Regions expire`.

---

### Task 4: Architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] **Step 1: Run `update-architecture-docs`** (the new file `scripts/spell-region.mjs` with its imports and its import from `dungeon-combat.mjs`) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 2 (skipped, #2386: the assign-version job bumps at merge; no hand bump; full suite is CI's): Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/spell-region.test.mjs tests/dungeon-combat-spell-region.test.mjs`; PASS; one full suite on the branch before the PR.
- [ ] **Step 3: Commit** `feat(#2115): AI spell Regions (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2115, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** a new file and one new import from the combat file; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI NPC casts a lasting fire spell and a darkness spell; the Region appears carrying the origin flags; a Drench counteract finds the fire Region and a success removes it; the darkness Region darkens as a player's does; each ends when its duration passes.
- **Owner-review points:** (1) cones, lines and squares are not placed (no facing in the candidate); (2) "short spell" means 1 minute or less; (3) the Region uses its own module flag and sweep, not the prose-zone flag.
