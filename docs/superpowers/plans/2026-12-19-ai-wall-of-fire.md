# AI Wall of Fire Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI caster with Wall of Fire casts the straight-line wall: a compass-aligned line chosen to separate the caster from the most enemies and burn the fewest allies, a Region that fire-source detection (#1594) and Drench see, 4d6 fire (+1d6 per rank above 4) to a creature that starts its turn in the wall or crosses it, and removal when the spell ends.

**Architecture:** A reviewed row (`data/npc-wall-of-fire-table.json`) and a new `scripts/wall-of-fire.mjs` (pure geometry and rules: validator, loader, matcher, `bestWallLine`, `wallPolygon`, `crossesWall`, `inWall`, damage formula) plus `scripts/wall-of-fire-execute.mjs` (the vocabulary entries, the cast-and-place executor, the turn-start and crossing damage), the pattern of the Tor Linnorm smoke (#2418: `smoke-cone.mjs`, `smoke-cone-execute.mjs`), which also builds its own Region because `spellRegionShape` handles only a burst, cylinder or emanation and `placeSpellRegion` needs `system.area`. The Region carries pf2e's `flags.pf2e.origin` (from `spell.getOriginData()`, as `buildSpellRegionData` does, `spell-region.mjs` ~89) and the module's existing `spellRegion` flag (`castKey`, `expiresAtWorldTime`, `endsWithCombat`), so `sweepExpiredSpellRegions` and `removeCombatSpellRegions` end it with no new sweep and `spellFireRegionSources` (`fire-sources.mjs` ~196) reads it unchanged. The candidate rides the feat vocabulary (kind `wallOfFire`, like `clearAsAir`). `dungeon-combat.mjs` gets call-through lines and one frozen core constant only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-ai-wall-of-fire-design.md`. Refs #1991, #1594, #1590, #1574, #2115.

## Global Constraints

- **Pack text (Wall of Fire, rank 4, `spells/spells/rank-4/wall-of-fire.json`, 8.7.2; traits concentrate, fire, manipulate; range 120 feet; duration 1 minute, not sustained; cast time 3 actions; no `area`, no `target`, `defense` null), quoted:** "You raise a blazing wall that burns creatures passing through it. You create either a 5-foot-thick wall of flame in a straight line up to 60 feet long and 10 feet high, or a 5-foot-thick, 10-foot-radius ring of flame with the same height. The wall stands vertically in either form; if you wish, the wall can be of a shorter length or height. Everything on each side of the wall is Concealed from creatures on the opposite side. Any creature that crosses the wall or is occupying the wall's area at the start of its turn takes 4d6 fire damage. **Heightened (+1)** The fire damage increases by 1d6."
- **No save (spec deviation, needs the dispatcher):** the text gives no saving throw and `system.defense` is null, so the damage is **flat 4d6 fire with no save**. The spec's "basic Reflex save at the caster's DC" is not in the text; per the rules-lookup rule the plan follows the text. The damage is applied through the existing basic-save damage path with the fixed outcome `"failure"` (full damage, no halving, no doubling), so resistances and weaknesses follow the system and nothing is rolled for a save. If the owner wants a save as a house rule, it needs their explicit approval recorded on the ticket.
- **The row (`data/npc-wall-of-fire-table.json`, `{ version, note, entries }`):** `{ key: "wall-of-fire", name: "Wall of Fire", slug: "wall-of-fire", descriptionHash, lineFeet: 60, thicknessFeet: 5, heightFeet: 10, rangeFeet: 120, cost: 3, durationSeconds: 60, damage: { formula: "4d6", type: "fire", perRankAbove: 4, perRank: "1d6" }, save: null, reviewer, approvedBy, fixture { name, descriptionHash } }`. Matched by spell `slug` and the `descriptionHash` of `system.description.value` (a changed text disables the row; duplicate slug+hash refused; validated like the other reviewed tables). The planner prints the hash from the pack; the worker re-prints it from the world.
- **Scope (spec 1):** only the straight line; the ring is left out (a reporter follow-up if wanted). The line is always the full 60 ft (the text allows shorter; the module does not, owner-review).
- **Placement (spec 3):** eight compass directions (index k is k x 45 degrees, 0 east, y down, like `bestConeFacing`). The start square is within `rangeFeet` (120 ft) of the caster, and in line of sight of the caster (`hasLineOfSight`). To keep the search small the candidate starts are the squares within 2 squares of any enemy token, plus the squares adjacent to the caster; the line runs 60 ft from the start in the chosen direction, its footprint a 5 ft thick rectangle. **Score** = `enemiesSeparated + enemiesInWall - 2 * alliesInWall`, where an enemy is *separated* when the caster and the enemy are on opposite sides of the line's centre-line (cross product signs differ) and the enemy's projection falls within the line's length; *in the wall* means its centre is inside the footprint polygon. A placement is **rejected** when `enemiesSeparated + enemiesInWall === 0`, or when it catches allies (in the wall) and no enemy (in the wall); the caster itself counts as an ally when inside. Ties: the line whose midpoint is nearest the closest enemy, then the lowest direction index, then the lowest start square (a stable rule, tested).
- **Elevation (spec 7):** the wall is `heightFeet` (10) high from the caster's token elevation; a creature whose token elevation is `>= baseElevation + 10` is caught by neither trigger.
- **Region (spec 4):** one polygon shape (the footprint rectangle, `points` flat array), `visibility` ALWAYS, `highlightMode: "coverage"`; flags: `pf2e.origin = { name, slug, traits, ...spell.getOriginData() }` and `pf2e.areaShape: "line"`, and the module flags `spellRegion { castKey, expiresAtWorldTime: now + 60, endsWithCombat: true }` (60 s is within `SPELL_REGION_ENDS_WITH_COMBAT_MAX_SECONDS`) plus `wallOfFire { casterId, casterTokenId, itemId, rank, damage, a, b, thicknessFeet, heightFeet, baseElevation, hits: {} }` (`a`, `b` the centre-line end points in pixels; `hits` the per-creature stamps). A Region failure is logged and never blocks the cast. It ends on duration end, combat end and a Drench counteract (the existing readers and #2115's rule; nothing new).
- **Damage (spec 5):** (a) **start of turn:** at the start of a combatant's turn (the combatant whose turn began), every wall it is inside takes the damage once (stamp `<round>:<turn>:<castKey>`); (b) **crossing:** an `updateToken` position change whose pre-move and post-move centres, joined as a segment, intersect the wall's footprint and are not both inside it counts as crossing: once per crossing, once per move per wall. A creature that crosses and returns within one move is not caught (the spec's owner-review point; the test pins it). **Reading (b), dispatcher ruling:** the text is "crosses the wall or is occupying the wall's area at the start of its turn", so a move that ENTERS the footprint (outside to inside) or passes THROUGH it (outside to outside, the segment meets the footprint) counts; a plain EXIT (inside to outside) is not a crossing (the creature never passes through the wall, and it was already hit at turn start), and inside to inside is not either. The "not both inside" wording above is superseded. A teleport (`teleport: true` options) is not a crossing. The caster, allies and enemies all take it. Damage roll: `4d6` plus `(castRank - 4)d6` as a `DamageRoll` formula `(<dice>)[fire]`; the cast rank is the spell's `rank` when cast, stored on the wall record.
- **Concealed (spec 6):** a card note only: "Everything on each side of the wall is Concealed from creatures on the opposite side: adjudicate by hand." No concealment model.
- **GM client only,** module combats only, never throws; a failure for one creature is logged and the rest run.
- **Live shapes needed (Task 1 Step 1):** see the table. `dungeon-combat.mjs` gets only: the vocabulary-entries line, the dispatch line, the `WALL_OF_FIRE_CORE` constant. Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #1991, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| spell `system.range.value`, `system.duration`, `system.time.value`, `system.area`, `system.defense` | `"120 feet"`, `{ value: "1 minute", sustained: false }`, `"3"`, absent, null | `parseSpellDurationSeconds(spell.system.duration)` reads the string shape (`spell-region.mjs` ~33); `system.time.value` a string; Step 1 prints all of them from a live caster's Wall of Fire |
| `spell.rank`, `spell.slug` | n/a | `SpellPF2e#rank` the cast rank; `spell.slug` a string; read from the live spell object in the caster's entry (`entry.spells.contents`) |
| `spell.getOriginData()` | n/a | a plain object with `type: "spell"`, `actor`, `item`, `rank`, `dc` fields; `qualifiesForSpellRegion` is **not** used (it needs `system.area`), `getOriginData` is |
| Region `shapes` | `{ type: "polygon", points: [x0, y0, ...], hole: false }` | `scene.regions` documents; `region.testPoint({ x, y, elevation })` reads it live; Step 1 creates and deletes a scratch polygon Region to confirm `testPoint` and the fire-source reader accept it |
| token position | `x`, `y`, `width`, `height` | top-left pixels with size in squares; `positionCentre` (`combat-primitives.mjs` ~867) gives the centre; elevation `token.elevation` (feet, number) |
| `preUpdateToken` / `updateToken` | n/a | `updateToken(tokenDoc, changes, options, userId)`; the pre-move position is taken from `preUpdateToken` into a Map (the document is already updated in `updateToken`); `options.teleport` for a teleport |
| combat turn | n/a | `combat.round`, `combat.turn`, `combat.combatant` as `runAuraOwnSaves` reads them |
| `entry.cast(spell, opts)` | n/a | resolves void; `castSpellEntry` (`dungeon-combat.mjs` ~6151) wraps it and emits `ownSpellCast`; the slot is spent by the cast |

Type branches: caster NPC versus character; heightened versus base rank; creature inside at turn start versus crossing; a flyer above 10 ft; a diagonal versus an axis-aligned wall; teleport versus walk.

## Review Focus

- A placement that would catch only allies (or no enemy at all) is never cast (Task 1).
- A creature whose move enters and leaves the wall in one move takes no crossing damage; one that crosses takes it once (Task 3).
- A creature starting its turn inside takes the damage once per turn, not once per hook call (Task 3).
- A creature above 10 ft is unhurt by both triggers (Task 3).
- A Region failure still lets the cast resolve; the wall record and Region disappear with the spell (Tasks 2 and 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test builds a live-shaped caster and enemies, calls `buildFeatVocabulary` with the real `wallOfFireEntries` output, runs the real dispatch seam to cast (a fake `castSpellEntry`), then fires `preUpdateToken` + `updateToken` and the turn-change entry; it must **fail** while the vocabulary kind, the dispatch line or the hook registration is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** dropping the ally-only rejection (Task 1); counting only the post-move position as a crossing (Task 3); applying damage twice at turn start (Task 3); ignoring elevation (Task 3); rolling a save for the damage (Task 3); changing the row's hash (Task 1).

---

### Task 1: The row, the geometry and the placement

**Files:**
- Create: `scripts/wall-of-fire.mjs`, `data/npc-wall-of-fire-table.json`
- Test: `tests/wall-of-fire.test.mjs`, `tests/wall-of-fire-shipped.test.mjs`

**Interfaces:**
- Consumes: `descriptionHash` (`npc-prose-table.mjs`), `pointInPolygon` (`prose-zones.mjs` ~33).
- Produces: `validateWallTable(raw) -> { entries, problems }`, `loadWallTable()`, `getWallTable()`, `setWallTable(entries)`, `wallEntryFor(spell, table?) -> entry | null`; `wallPolygon(a, b, thicknessPx) -> Array<{x,y}>` (4 points); `directionVector(k) -> { dx, dy }`; `bestWallLine({ caster, enemies, allies, startSquares, entry, gridSize, gridDistance }) -> { start, dir, a, b, polygon, score, enemiesSeparated, enemiesInWall, alliesInWall } | null`; `inWall(point, wall, elevation) -> boolean`; `crossesWall(pre, post, wall, { elevation }) -> boolean`; `wallDamageFormula(entry, rank) -> string` (`"(4d6)[fire]"`, rank 5 `"(5d6)[fire]"`).

- [x] **Step 1 (live gate, worker, read-only except one scratch Region the worker creates and deletes on a scratch scene, confirmed with the owner first because it is a live-world write; skip it and note the gap if not confirmed):** print a live caster's Wall of Fire (`slug`, `rank`, `system.time.value`, `system.range`, `system.duration`, `system.area`, `system.defense`, `getOriginData()`); with the scratch Region confirm `region.testPoint` works for a polygon and that `spellFireRegionSources(scene)` lists it when `flags.pf2e.origin` is copied from `getOriginData()`. Paste on #1991. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** the table validator and matcher (a valid row loads; bad hash, duplicate, `save` not null, unknown field problems dropped; `wallEntryFor` matches by slug+hash, null for a changed text); `wallPolygon` a 4-point rectangle of the given length and thickness along an axis and along a diagonal; `bestWallLine` on fixtures: picks the direction that puts two enemies on the far side of the caster, rejects a layout whose only caught creatures are allies, rejects a layout with no enemy caught, counts an ally in the wall as `-2`, breaks a tie by the nearest-enemy midpoint then direction index then start square, never picks a start beyond 120 ft or without line of sight (injected `hasLineOfSight`), returns null with no enemies; `inWall` true inside, false outside and false for elevation `>= baseElevation + 10`; `crossesWall` true for a segment that goes through, true for one that enters and ends inside, false for both ends inside, false for a segment that touches nothing, false when the move enters and leaves back on the same side without passing through the footprint, and false for a teleport flag; `wallDamageFormula` rank 4 and rank 6. In the shipped test: the shipped table validates with no problems, has one entry whose `fixture` equals its own, and its hash equals `descriptionHash` of the pack spell (skipped when `~/pf2e-data` is absent). `npx vitest run tests/wall-of-fire.test.mjs tests/wall-of-fire-shipped.test.mjs`: FAIL.
- [x] **Step 3: Implement** (pure, no Foundry globals; the loader fetches `modules/pf2e-dungeon-crawl/data/npc-wall-of-fire-table.json`). The row is an **owner-approval point:** the plan lists it; the dispatcher has the owner see it before the worker merges.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** (`#1991: Wall of Fire row and geometry`).

### Task 2: The vocabulary entry and the cast with its Region

**Files:**
- Create: `scripts/wall-of-fire-execute.mjs` (`wallOfFireEntries`, `executeWallOfFire`, `buildWallRegionData`)
- Modify: `scripts/agent-candidates.mjs` (`buildFeatVocabulary` ~1417: a `wallOfFireEntries = []` parameter and a loop, kind `wallOfFire`, carrying `{ spellId, entryId, start, dir, castKey }`), `scripts/form-state.mjs` (~292: `wallOfFire: "other"`)
- Test: `tests/wall-of-fire-execute.test.mjs`, `tests/agent-candidates-wall.test.mjs`

**Interfaces:**
- Consumes: Task 1; `hasSpellUsesRemaining`, `hasSpellSlotRemaining` (`agent-candidates.mjs` ~735, ~775); `castKeyOf`, `moduleFlagOf`, `listOf`, `SPELL_REGION_FLAG` (`spell-region.mjs`); `deps = core`.
- Produces: `wallOfFireEntries(combat, combatant, opponents, allies, turnState, core) -> Array<{ itemId, entryId, spellId, slug: "wall-of-fire", name, cost, targetId: null, traits, start, dir, castKey, effectSummary }>` (one best entry per Wall of Fire spell the caster can cast now, `actionsRemaining >= cost`, uses and slot left, row matched; never throws); `buildWallRegionData({ spell, wall, rank, castKey, worldTime, casterToken, itemId }) -> RegionData | null`; `executeWallOfFire(combat, combatant, candidate, core) -> { performed, attacks: 0, text, tone }` where `core = { castSpellEntry(combatant, entry, spell, opts), isActiveGm(), isModuleCombat(combat), hasLineOfSight(combat, a, b), gmCard(html), worldTime() }`.

- [x] **Step 1: Write the failing tests:** (a) entries: one entry for a caster with the spell, the row and the actions, none without the row/uses/slot/actions, none for a text change, none when no placement is acceptable, none for a non-module combat; the candidate carries the placement and a stable `castKey`; (b) `buildWallRegionData`: a polygon shape of 4 points, `flags.pf2e.origin` copied from `getOriginData()` with `type: "spell"` and the fire trait, `areaShape: "line"`, the `spellRegion` flag with `expiresAtWorldTime = now + 60` and `endsWithCombat: true`, the `wallOfFire` record; null when `getOriginData` throws; (c) the executor re-derives the placement from the live scene and refuses a stale one, casts through `core.castSpellEntry`, creates the Region, posts the card with the Concealed note and the line's direction, returns `performed: true`; a thrown Region creation still returns `performed: true` with a GM line; a thrown cast returns `performed: false` and creates no Region; a second call with the same `castKey` places no second Region; (d) the Region is picked up by `sweepExpiredSpellRegions` at `expiresAtWorldTime` and by `removeCombatSpellRegions` (the real functions on a fake scene). FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run to verify they pass,** neighbours `tests/spell-region.test.mjs tests/agent-candidates.test.mjs` unchanged (`ls tests | grep -i "spell-region\|agent-candidates"`): PASS.
- [x] **Step 4: Commit** (`#1991: cast Wall of Fire and place its Region`).

### Task 3: Turn-start and crossing damage

**Files:**
- Modify: `scripts/wall-of-fire-execute.mjs` (add `runWallTurnStart`, `runWallCrossing`, `registerWallOfFireHooks`)
- Test: `tests/wall-of-fire-damage.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2; `core.rollDamage(formula) -> roll`, `core.applyBasicSaveDamage(roll, "failure", creature, caster)` (full damage), `core.chatLine(html)`.
- Produces: `runWallTurnStart(combat, combatant, core)`; `runWallCrossing(combat, tokenDoc, pre, core)` where `pre = { x, y, elevation }` from `preUpdateToken`; `registerWallOfFireHooks(Hooks, core)` (`preUpdateToken` stashes the pre-move position, `updateToken` runs `runWallCrossing`; both active-GM-only).

- [x] **Step 1: Write the failing tests** (live-shaped tokens, Region flags and the compendium-shaped spell): (a) turn start: a creature inside takes `4d6` fire once for that turn and a second call in the same turn does nothing; outside takes none; elevation 10 takes none, elevation 5 takes it; the caster takes it when inside; a defeated creature is skipped; the formula is `5d6` for a rank-5 wall; (b) crossing: a move through the wall takes the damage once, a move that enters and ends inside takes it once (a later turn start inside is a separate hit with its own stamp); a move that ends where it began or never reaches the footprint takes none; a teleport takes none; a flyer above 10 ft takes none; two walls each hit once; (c) no save is rolled: the saving-throw function is never called and `applyBasicSaveDamage` is called with `"failure"`; (d) the card names the creature, the wall and the damage; (e) a non-GM client, non-module combat, expired Region or missing record does nothing; a throwing damage call is caught and the next creature still runs. FAIL.
- [x] **Step 2: Implement.** Wall records come from the scene's Regions carrying the `wallOfFire` flag and not past `expiresAtWorldTime`.
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** (`#1991: Wall of Fire damage`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (**call-through only**, #2388: `wallOfFireEntries: wallOfFireEntries(combat, combatant, featTargetOpponents, featAllies, turnState, WALL_OF_FIRE_CORE),` beside `clearAsAirEntries` ~7358 (use whichever ally list the neighbouring vocabulary lines already pass); `if (candidate.kind === "wallOfFire") return executeWallOfFire(combat, combatant, candidate, WALL_OF_FIRE_CORE); // #1991` beside ~15307; `export const WALL_OF_FIRE_CORE = Object.freeze({ castSpellEntry, isActiveGm: isActiveGmClient, isModuleCombat, hasLineOfSight, gmCard: whisperGmContent, worldTime: () => globalThis.game?.time?.worldTime ?? 0, rollDamage, applyBasicSaveDamage, chatLine: postPublicChat });` and the imports), `scripts/module.mjs` (`safeRegister("registerWallOfFireHooks", () => registerWallOfFireHooks(Hooks, WALL_OF_FIRE_CORE))` beside `registerBlindheimLightHook` ~1577 and `await runWallTurnStart(combat, combat.combatant, WALL_OF_FIRE_CORE)` beside `runAuraOwnSaves` ~1489, guarded like its neighbours), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/wall-of-fire-wiring.test.mjs`

- [x] **Step 1: Write the failing wiring test** (see Wiring-red): vocabulary, dispatch, hooks and turn change with a live-shaped scene. FAIL while any wiring is absent.
- [x] **Step 2: Add the wiring.** `rollDamage` is `(formula) => { const R = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll"); const r = new R(formula); await r.evaluate(); return r; }` as `auraSaveDeps` builds it (`dungeon-combat.mjs` ~3112).
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/wall-of-fire-wiring.test.mjs tests/wall-of-fire-damage.test.mjs tests/wall-of-fire-execute.test.mjs tests/wall-of-fire.test.mjs tests/wall-of-fire-shipped.test.mjs tests/agent-candidates-wall.test.mjs` and the neighbours `tests/spell-region.test.mjs tests/fire-sources.test.mjs` (unchanged). PASS.
- [x] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [x] **Step 5: Architecture:** run `update-architecture-docs` (two new `scripts/` files and imports); `docs/architecture.md` changes in this PR.
- [x] **Step 6 (live, verification):** an NPC caster with Wall of Fire in a fight: the AI casts it, a polygon Region appears in a compass direction with enemies on the far side, an enemy starting its turn inside takes 4d6 fire with no save, a creature walking through takes it once, a flyer above 10 ft does not, the fire-source reader lists the Region (a Drench would see it), and the Region is gone after a minute or at combat end. Note results on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 7: Commit** (`#1991: wire Wall of Fire`).

---

## Gate

- **Architecture impact:** two new `scripts/` files and one data table, imports from `dungeon-combat.mjs`, `agent-candidates.mjs` and `module.mjs`; Task 4 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points:** (1) **the table row (Task 1)** is the owner's to approve at plan time (umbrella rule); the dispatcher has the owner see it before the worker merges; (2) **no save:** the pack text has none and `defense` is null, so the plan applies flat 4d6 fire (the spec said a basic Reflex save); the dispatcher and specifier should correct the spec note and confirm; (3) the compass-aligned, always-60-ft line (the rules allow any straight line and a shorter wall); (4) the crossing test compares pre- and post-move positions as a segment, so a creature that crosses and returns within one move is not caught; (5) the planner's scoring (`separated + in wall - 2 x allies`) and its candidate-start restriction (squares within 2 of an enemy or adjacent to the caster, within 120 ft and in sight) are the planner's choices; (6) Concealed is a card note only (the spec).
- **Ordering:** Task 1 first; Task 2 after it; Task 3 after Task 2; Task 4 last. `dungeon-combat.mjs`, `agent-candidates.mjs` and `module.mjs` seams overlap other open plans: run one at a time. Independent of #2494 and #2545. The ring and other wall spells are not in this ticket.
