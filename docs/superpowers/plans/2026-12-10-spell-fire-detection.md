# Spell Fire Detection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drench's magical-fire path works end to end: a fire-trait spell area Region on the scene is a magical fire source that Drench can counteract and remove.

**Architecture:** `scripts/fire-sources.mjs` `fireSourcesOnScene` also reads scene Regions whose `flags.pf2e.origin` is a fire-trait spell (as `scripts/magical-darkness.mjs` does for darkness), producing one `spellFire` source per Region with `regionId`, rank, DC and the grid cells the Region covers. `fireSourcesInEmanation` tests those cells. `extinguish` deletes the Region on a successful counteract. No spell executor is built.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-spell-fire-detection-design.md` (#1594)

## Global Constraints

- A Region is a fire when `flags.pf2e.origin.type === "spell"` (an absent `type` is not accepted here, unlike darkness) and `origin.traits` contains `"fire"`.
- Rank: `origin.castRank`, then the `origin:item:rank:N` roll option, then the spell's level (`originRank` in `scripts/light-adapter.mjs`, already used by `magical-darkness.mjs`). DC: the caster's spellcasting statistic via `origin.actor` and `origin.uuid`. An unresolved step gives `null`, and the counteract falls back to its existing "by hand" note (`counteractFireSource`).
- Detection is read-only and never throws; an unreadable Region is skipped with a `console.warn`.
- Existing registry behavior (tagged tokens/tiles, `registerSpellFire`, torch-like lights) and the existing fire-sources tests pass unchanged.
- Foundry 14 only. Deployment impact: none. Architecture impact: `fire-sources.mjs` gains an import of the shared origin helper (a new edge to `magical-darkness.mjs` or `light-adapter.mjs`), so the last task runs `update-architecture-docs`.
- Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings (verified in the pf2e 8.7.2 system source and packs)

- **Only a placed area makes a Region.** `placeRegionFromItem` (`/srv/foundry/data/Data/systems/pf2e/pf2e.mjs:3291`) runs from the chat card's "place area" button and from `SpellPF2e.placeTemplate`. The module's AI casts deliberately bypass it (`dungeon-combat.mjs:19374`: it resolves targets itself), so **an AI NPC's fire spell leaves no Region and is not detected**. The spec's "whoever casts it (a player, the GM or an AI NPC)" is true only for a placed area. Detection therefore serves GM- and player-placed fire spells; AI-cast lasting fire stays on `registerSpellFire`. The plan records this in the code comment and on the ticket; whether to make AI casts place a Region is a separate scope decision for the owner (reported to the specifier, not built here).
- **Spells that can leave a lasting fire Region** (fire trait, an `area`, a duration, in the local 8.7.2 packs at `/home/cjohannsen/pf2e-data/packs/pf2e/spells`): Earth's Bile (burst 10, 1 min), Incendiary Aura (emanation 10, 1 min), Pyroclastic Truth (burst 100, 1 min), Shroud of Flame (emanation 10, 3rd rank, 1 min), Wildfire (burst 10, 1 min). Wall of Fire and Fireball were not found by that scan (no `area` or not in that pack path); the worker re-runs the scan against the system's own pack in `/srv/foundry/data/Data/systems/pf2e/packs` and records the final list, with any spell whose area shape `shapeDataFromEffectArea` cannot place, in the note in Task 3.
- **Region shape.** A placed area has one shape (`circle` for burst and emanation; cone and line shapes as `shapeDataFromEffectArea` returns them). `fireSourcesInEmanation` takes `{ position, width, height }`; a Region needs an extent, so the source carries `cells`: the grid cells whose center `region.testPoint` contains, found within the bounding box of the Region's shapes (capped at 400 cells; over the cap the bounding box is used whole).
- `extinguish` (`fire-sources.mjs`) already deletes a `spell:` source's Region; a detected source needs its own branch because it has no registration to drop.
- #1592's `fireSquaresNear`/`fireSourcesInSquare` (single-square Drench) read a source's footprint. If #1592 is on `origin/main` when the worker starts, they use `cells` too (Task 1); if not, Task 1 covers the emanation only and says so on the PR.

## Review Focus

- A non-fire spell Region (darkness) and a fire-trait Region whose `origin.type` is not `spell`: ignored.
- A Region whose actor was deleted: source exists with `casterDc: null`; counteract reports "by hand", nothing breaks.
- A hand-tagged fire registered through `registerSpellFire` with a `regionId`, and the same Region detected: counted once.
- A Region at the edge of the Drench emanation: in range if any covered cell is within range, out if none is.
- A failed counteract leaves the Region; a successful one deletes it, and a second Drench finds nothing.
- A scene with hundreds of Regions or a huge burst (Pyroclastic Truth, 100 ft): detection stays bounded (cell cap) and does not throw.

---

### Task 1: Detect fire spell Regions

**Files:**
- Modify: `scripts/fire-sources.mjs` (`fireSourcesOnScene`, `fireSourcesInEmanation`; plus `fireSquaresNear` and `fireSourcesInSquare` if present), `scripts/magical-darkness.mjs` (export the origin resolution helper)
- Test: `tests/fire-sources-spell-regions.test.mjs` (new; existing `tests/fire-sources*.test.mjs` untouched)

**Interfaces:**
- Produces in `magical-darkness.mjs`: `resolveSpellOrigin(region): { name: string, rank: number | null, dc: number | null } | null`, the rank/DC logic `findMagicalDarknessAreasAt` already runs, extracted (darkness behavior unchanged; its tests stay green).
- Produces in `fire-sources.mjs`: `spellFireRegionSources(scene, { gridSize = 100 } = {}): Source[]` where each source is `{ id: "region:<regionId>", kind: "spellFire", sceneId, regionId, position: { x, y } (top-left pixel of the bounding cell), width, height (cells), cells: Array<{ gx, gy }>, magical: true, spellRank?, casterDc?, lit: true }`; `fireSourcesOnScene` appends them and drops one whose `regionId` equals a registered spell fire's `regionId`.
- `fireSourcesInEmanation` treats a source with `cells` as in range when any cell is within range by the existing square-gap rule; sources without `cells` behave as before.

- [x] **Step 1: Write failing tests:** a fire-trait spell Region with castRank 3 and a stubbed caster (`fromUuidSync` stub returning an item whose `spellcasting.statistic.dc.value` is 28) becomes one source with `spellRank: 3`, `casterDc: 28`, `magical: true`, `lit: true`; darkness Region and non-spell fire Region ignored; unresolved actor gives no `casterDc` key; the cells of a 10-ft burst Region on a 5-ft grid (stub `testPoint`) are the 4x4 block the circle contains; in range at the edge and out one cell further; a registered fire with the same `regionId` counts once; a throwing Region is skipped and the rest are read; the cell cap falls back to the bounding box.
- [x] **Step 2: Run** `npx vitest run tests/fire-sources-spell-regions.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** `resolveSpellOrigin` (and make `findMagicalDarknessAreasAt` use it), `spellFireRegionSources`, and the `cells` test in `fireSourcesInEmanation`. Add a comment at the Region scan stating the AI-cast limit from the findings.
- [x] **Step 4: Run** the new test plus `npx vitest run tests/fire-sources*.test.mjs tests/magical-darkness*.test.mjs tests/npc-prose-execute-fire.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1594: detect fire spell Regions as fire sources`.

### Task 2: Put a detected fire out

**Files:**
- Modify: `scripts/fire-sources.mjs` (`extinguish`, the `registerSpellFire` doc comment)
- Test: `tests/fire-sources-spell-regions.test.mjs` (extend), `tests/npc-prose-execute-fire.test.mjs` (extend)

**Interfaces:**
- Consumes: the `region:` source from Task 1.
- Produces: `extinguish(scene, source)` for an id starting `region:` deletes `scene.regions.get(source.regionId)` (through `scene.deleteEmbeddedDocuments("Region", [id])`, as the spell branch does) and returns `{ extinguished: true }`; a missing Region returns `{ extinguished: false, note: "the fire's Region is gone" }`; it never throws.

- [x] **Step 1: Write failing tests:** a successful counteract path in the `extinguishFires` executor (rng stubbed to succeed, `counteractFireSource` unchanged) deletes the Region; a failed counteract (rng fails) leaves it and notes the result; an unresolved DC gives the existing "by hand" note and deletes nothing; a missing Region gives the note; the `registerSpellFire` doc comment now reads "for fires a GM tags by hand".
- [x] **Step 2: Run** `npx vitest run tests/fire-sources-spell-regions.test.mjs tests/npc-prose-execute-fire.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the branch before the generic token/tile path and the comment change.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/counteract.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1594: Drench removes a counteracted fire spell Region`.

### Task 3: Spell list note, architecture, release

**Files:**
- Create: `docs/superpowers/notes/2026-12-10-lasting-fire-spell-regions.md`
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Re-run the fire-spell scan against `/srv/foundry/data/Data/systems/pf2e/packs` (fire trait, an `area`, a non-instant duration) and write the note: the final list, which area shapes `shapeDataFromEffectArea` can place, the AI-cast limit from the findings, and what the verifier must place by hand.
- [ ] **Step 2: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 3:** Run the `update-architecture-docs` skill for the new import edge; fetch `origin/main`; bump `module.json` (patch); commit `#1594: lasting fire spell detection (vX.Y.Z)`.

### Gate

- `npx vitest run` green.
- Merge with `Refs #1594`, no closing keyword. The verifier checks live (the one step CI cannot do): place a Wildfire or Incendiary Aura area from its chat card, confirm it appears as a fire source for a water mephit's Drench, that a successful counteract deletes the Region, and that the caster's spell DC resolves on a real spellcaster (the same unverified hop #1422 recorded). Record the outcome on #1594.
