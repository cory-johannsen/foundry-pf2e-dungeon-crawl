# Treasure Dive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Distracted Zaluraak and the Fortune Dragons (young, adult, ancient, Fortune Archdragon, spellcaster variants) use Treasure Dive: when adjacent to a Scene Marker Region labelled `hoard` and not yet covered in riches, they Stride through it passing through creatures, every creature in the path makes a Reflex save (failure pushed 10 ft; critical failure pushed 20 ft and Prone), and the dragon regains one expended spontaneous slot and is covered for the rest of the combat.

**Architecture:** Five reviewed rows in `data/npc-carry-abilities.json` with a new `hoardDive` block (the table already holds the `pathDamage` Shoving Shield Wall row, `shieldWallDescriptor` and the pinned-text matching). A descriptor beside `shieldWallDescriptor` yields a land move plan with `passThroughEnemies`-style pass-through of all creatures and a new `plan.hoardDive` rider; the rider runs where `plan.pathDamage` runs in `executeNpcMoveStrike` (`dungeon-combat.mjs` ~20244), reuses `affectedCreaturesAlongPath`, `rollSaveWithReactions` and `pushTokenStraight`, then `regainSpontaneousSlot` and the covered flag. The `hoard` gate is the existing `inMarker` predicate in the row's `requires`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-treasure-dive-design.md`; builds on #1935 (`scripts/scene-marker.mjs`, `inMarker` with `adjacent`), #1864 (`pathDamage` rows, `carryRowGates`) and #1388.

## Global Constraints

- Five reviewed rows (name `Treasure Dive`, `kind: "action"`, `mode: "stride"`, `speedFraction: 1`), pinned by the `descriptionHash` of the 8.7.2 text; the Reflex DC is read from each row, copied from the pack text (`@Check[reflex|dc:N]`). The nine stat blocks share these texts: Distracted Zaluraak `135e2c536c9600`; Young and Young Spellcaster `19ab46efe817bf`; Adult and Adult Spellcaster `051b342e047560`; Ancient and Ancient Spellcaster `1920ee5359d0dd`; Fortune Archdragon and Spellcaster `0884d17751964d`. The DCs (24, 27, 33, 38, 43 per the spec) are read from the pack by the worker when writing the rows (the planner confirmed Zaluraak's is 24 and that the pack stores them as `@Check[reflex|dc:N]`; no row may carry a DC that differs from its own text). `heldBy` lists each row's exact stat-block names. A changed text disables the row.
- **Cost:** every item is `actionType.value: "action"`, `actions.value: 2`; the descriptor reads `Number(item.system?.actions?.value) || 2`, as `shieldWallDescriptor` does.
- Row shape: `"requires": [{ "type": "inMarker", "slug": "hoard", "adjacent": true }]` (the covered gate is the module flag below, read by the new descriptor, not an `npc-own-state` predicate; see Planner findings), and `"hoardDive": { "save": "reflex", "dc": N, "pushFeet": 10, "criticalPushFeet": 20 }`. `validateCarryTable` accepts `hoardDive` only on `kind: "action"` rows, requires `save` in `RIDER_SAVES`, positive integer `dc`, `pushFeet` and `criticalPushFeet`, rejects it together with `pathDamage` or `impale`.
- The hoard gate is `inMarker` with `slug: "hoard"` and `adjacent: true` (inside the Region also holds; `tokenInMarker` with `adjacent` includes the footprint). No `hoard` Region on the scene: not offered (the predicate fails closed and notes a missing marker via `noteMissingMarker`).
- Covered in riches: a combatant flag `pf2e-dungeon-crawl.coveredInRiches` (`true`) on the dragon's combatant (set through `combatant.setFlag`), set when the dive completes (not when it is disrupted before moving) and gone when the combat is deleted (it lives on the combatant). A covered dragon is not offered the row. One dive per dragon per combat.
- The move: a Stride using the dragon's land Speed, the full Speed (`speedFraction: 1`), passing through creatures' squares (allies and enemies alike; the text says "other creatures"); the save affects every creature whose square the path crosses (`affectedCreaturesAlongPath` with `feet: 0`, all creatures, not `enemiesOnly`). **Burrow** uses the same land Speed and the same path, so a Burrow variant plans and saves identically; the descriptor offers one Stride-shaped option and the card says "Strides or Burrows" (Planner findings; the owner-review point).
- Save: a basic degree read with the existing roller `rollSaveWithReactions(combat, mover, victim, "reflex", dc)`; success and critical success: nothing; failure: `pushTokenStraight(combat, dragon, victim, 10)` away from the dragon's path direction; critical failure: `pushTokenStraight(..., 20)` and `increaseCondition("prone")`. Pushes stop at walls and the map edge (`pushTokenStraight` returns `stoppedBy`).
- Slot: `regainSpontaneousSlot(actor)` once on completion; `false` (none expended) is a note on the card, not an error. The flag is set either way.
- Card: names the hoard (the Region's name or "hoard"), each creature pushed (with feet and Prone) and the slot result.
- Left out: a hoard concept beyond the labelled Region, a Burrow tunnel display, and any end to "covered" before combat ends (the spec's reading).
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2217, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (nine NPC JSONs, one `Treasure Dive` item each: action, 2 actions); module sources show the live shapes. Task 3 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the item | `actionType.value: "action"`, `actions.value: 2`, description with `@Check[reflex|dc:N]` | prepared action item; `descriptionHash(item.system.description.value)` pins the row |
| Region | n/a | a `RegionDocument` in `scene.regions` (a collection with `.contents`); `markerSlugsOf(region)` reads enabled behaviors of type `pf2e-dungeon-crawl.sceneMarker` with `system.slug` a string; `tokenInMarker` uses `region.testPoint({x, y, elevation})` |
| token footprint | n/a | `token.x`, `token.y`, `token.width`, `token.height` (grid units, Number) on the TokenDocument |
| spell slots | `system.slots.slotN.{value, max}` | derived on spellcasting entries: `entry.system.prepared.value === "spontaneous"`, `actor.spellcasting.contents` (a Collection), as `regainSpontaneousSlot` reads |
| covered flag | n/a | `combatant.getFlag(MODULE_ID, "coveredInRiches")` Boolean; the combatant document dies with the combat |
| Reflex DC | n/a | read from the row, not from the actor |
| victims | n/a | `combat.combatants` documents with `actor`, `token`, `isDefeated`; prone through `actor.increaseCondition("prone")` |

Type branches: inside the Region vs adjacent vs two squares away vs no Region; covered vs not; the five hashes; victims on a Stride path with or without walls; spell slots expended vs full vs none spontaneous; push blocked by a wall vs free. Each is in the tests.

## Review Focus

- A scene without a `hoard` Region never offers the ability, and a covered dragon is not offered it (Task 2).
- A save success leaves the creature where it was, a failure pushes it 10 ft, a critical failure pushes it 20 ft and knocks it Prone, and a push into a wall stops short (Task 3).
- The dragon with no expended spontaneous slot completes the dive, notes "none expended" and is still covered (Task 3).
- A disrupted Stride (no movement) neither saves nor sets the flag (Task 3).
- A malformed `hoardDive` row is rejected and a changed text disables the row (Task 1).

## Planner findings

- **The shape is Shoving Shield Wall's** (a carry-table row with a rider block and its own descriptor, `shieldWallEntry`/`shieldWallDescriptor`, spliced into the movement-ability chain at `dungeon-combat.mjs:18506`), so the new code follows it: a `hoardDiveEntry`, a `hoardDiveDescriptor` and a `plan.hoardDive` branch beside `plan.pathDamage` at ~20244. `carryActionDescriptor` must exclude `hoardDive` rows (as it excludes `pathDamage`, line ~18315).
- **"Covered in riches" is not an `inMarker`-style predicate** and the own-state predicate list does not carry a flag test, so the gate is a combatant flag read by the new descriptor itself; `carryRowGates` keeps handling `requires` (the `inMarker` clause).
- **Burrow and Stride are geometrically the same** here (same land Speed, same path cells; "above it" is the same squares), so the plan offers one option. A Burrow variant would only add a display of the tunnel, which the spec leaves out.
- **Pass-through:** `passThroughEnemies` only passes enemies; the text says "other creatures", so the descriptor needs an all-creatures pass-through (`passThroughCreatures`) added next to it in the walk planner (`planPostureWalk` option at ~19347), enabled only for this plan.
- **Per-dragon DCs live in the row**, so a stat block whose text differs gets no row until reviewed.

---

### Task 1: The rows and validation

**Files:**
- Modify: `scripts/npc-carry.mjs` (`hoardDive` validation), `data/npc-carry-abilities.json` (five rows)
- Test: `tests/npc-carry.test.mjs`

**Interfaces:**
- Produces: validated `entry.hoardDive = { save, dc, pushFeet, criticalPushFeet }` and `entry.requires` containing the `inMarker` hoard clause.

- [x] **Step 1: Write the failing tests:** the shipped table validates with five Treasure Dive rows whose hashes are the five above, whose `heldBy` names cover all nine stat blocks, each with `requires` holding `{ type: "inMarker", slug: "hoard", adjacent: true }`; a `hoardDive` on a passive row is rejected; a `hoardDive` with a missing or non-integer `dc`, `pushFeet` or `criticalPushFeet`, or a save outside reflex/fortitude/will, is rejected; a row with both `hoardDive` and `pathDamage` is rejected; existing rows still validate. A test reads each pack item's DC from `@Check[reflex|dc:N]` (skipped when `~/pf2e-data` is absent) and asserts it equals its row's `hoardDive.dc`.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-carry.test.mjs` FAIL.
- [x] **Step 3: Implement** the validation and the five rows (compute the hashes with `descriptionHash`; read each DC from the pack text).
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2217): Treasure Dive rows and hoardDive validation`.

---

### Task 2: The descriptor and the gate

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`hoardDiveEntry`, `hoardDiveDescriptor`, the chain at ~18506, `carryActionDescriptor` exclusion, the all-creatures pass-through option)
- Test: `tests/dungeon-combat-treasure-dive.test.mjs` (new)

**Interfaces:**
- Produces: `hoardDiveEntry(combatant, item)`, `hoardDiveDescriptor(combat, combatant, item)` (null for a non-action item, a drifted text, a covered dragon, or a failed `requires`); the plan `{ kind: "move", modes: ["land"], speedFactor: 1, ..., hoardDive: {...}, passThroughCreatures: true }`.

- [x] **Step 1: Write the failing tests:** offered with a `hoard` Region the token is inside, adjacent to, or standing in; not offered two squares away, with no Region on the scene, with a Region labelled otherwise, or when covered (flag true); cost comes from `system.actions.value` (2); a drifted text is not offered; the descriptor's plan has `modes: ["land"]`, `hoardDive` set and passes through allies and enemies; `carryActionDescriptor` does not also claim the row. Fixtures: a Region with `behaviors` as a Collection-shaped `{ contents }` and as an Array, `region.testPoint` stub, a token with `width`/`height` 1 and 2, the covered flag via `getFlag`.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement** beside `shieldWallDescriptor`; thread `passThroughCreatures` through the walk planning the way `passThroughEnemies` is.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2217): Treasure Dive descriptor and hoard gate`.

---

### Task 3: The saves, pushes, slot and flag; architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyHoardDive(combat, mover, plan, path)`, the branch beside `plan.pathDamage` in `executeNpcMoveStrike`), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-treasure-dive.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `applyHoardDive(combat, mover, plan, path) => Promise<{ results: [{ targetId, outcome, text }], lines: string[], pushed: string[], slot: boolean }>` (never throws; a failure is a `lines` entry).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world confirm (a) one Fortune Dragon's `system.attributes.speed` (land Speed, any burrow entry), (b) a drawn `hoard` Region's `behaviors` shape and that `inMarkerHolds` returns true adjacent to it, (c) `pushTokenStraight`'s `{ movedFeet, steps, stoppedBy }` on a real token, (d) `actor.spellcasting.contents` entries with `system.prepared.value === "spontaneous"` and `system.slots.slotN`. Record on the ticket.
- [x] **Step 2: Write the failing tests:** each creature on the path (allies included) rolls Reflex at the row's DC; success: unmoved; failure: `pushTokenStraight` 10 ft; critical failure: 20 ft and Prone; a wall stops the push (`stoppedBy`), reported on the card; no creature on the path: "no creature along the path" and still a slot and the flag; a spent slot is regained once (the highest short rank), none expended notes "no slot expended" and still sets the flag; a disrupted Stride before moving does neither; the flag survives for the combat (second offer is refused) and a new combat's combatant is unflagged; `rollSaveWithReactions` returning null becomes a "resolve by hand" line; a throwing push is isolated and logged.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement,** then run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [x] (skipped: versions are assigned at merge) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-carry.test.mjs tests/dungeon-combat-treasure-dive.test.mjs` and the Shoving Shield Wall tests (name the real file); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2217): Treasure Dive (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2217, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files and table rows); Task 3 confirms.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** draw a Region labelled `hoard` on a test scene; a Fortune Dragon next to it dives; creatures on the path save, failures are pushed, a critical failure is also Prone; the dragon regains a slot and does not dive again that combat; with no Region, the ability is not offered.
- **Owner-review points:** (1) "covered in riches" lasting until combat ends is a reading; (2) the GM must draw and label the `hoard` Region; (3) Burrow is planned as the same Stride path.
