# Move-Through Saves Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Twelve movement abilities (18 texts) whose Stride, Fly or Swim forces a save on the creatures it touches (Heavy Stride, Devour All, Choking Swoop, Wailing Dive, Burning Rush, Rainbow Flight, Awful Approach, Captivating Dance, Whilring Slice, Ravenous Void, Keelhaul, Flying Wheel) resolve as the text says, and the AI plans the path to catch the most enemies and no allies.

**Architecture:** One reviewed table (`data/npc-move-save-abilities.json`, pinned by `descriptionHash`) whose entry becomes a parse-shaped move descriptor, the way `shieldWallDescriptor` does for Shoving Shield Wall. The entry names one of four sets of affected creatures (path, adjacent, seen, near); a pure module builds each set from the walked path, and a small executor rolls each creature once with #915's save and degree engine. Two Strike-damage entries and the two Trample entries reuse the shared-damage and Trample bodies. No new movement or save engine.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-move-through-saves-design.md` (#2380); builds on Trample (#986, `scripts/npc-trample.mjs`), path damage (#1037, `affectedCreaturesAlongPath`, `applyPathDamage`), the post-move save (#972, `executePostMoveSave`), `shieldWallDescriptor` (#1864) and `hasLineOfSight` (`combat-leaves.mjs` ~2098).

## Global Constraints

- Entries (pf2e 8.7.2; each hash was computed from the real item with `descriptionHash`; one entry per distinct text, so every DC variant is its own; a changed text, name or number drops its entry):

| Ability (actions) | Carried by | Hash | Set | Move | Save and outcome |
|---|---|---|---|---|---|
| Heavy Stride (2) | Clay Effigy | `0d3f871c774d6f` | path (Medium or smaller) | Stride, may pass through Medium and smaller spaces | Reflex 29: failure or critical failure Prone |
| Devour All (2) | Vescavor Swarm | `065811d756f270` (DC 21), Damned Vescavor Swarm `07e99fd976c345` (DC 23) | path | Stride | Reflex: failure or critical failure Prone; the difficult-terrain squares are a GM note |
| Choking Swoop (3) | Smoke Creeper | `1f0f67de88f90c` | path (breathing creatures) | Fly up to its Speed through spaces | Fortitude 23: failure or critical failure Immobilized for 1 minute; the coughing save that ends it is a GM note (class F) |
| Wailing Dive (2) | Kongamato `0d209b26a2d71c` (DC 30), Tamikan `127c2c9f4e39be` (DC 37) | | path (flown over) | Fly | Will: failure Frightened 1, critical failure Frightened 2; 1 hour immunity after the saves whatever the result; then an optional beak Strike |
| Burning Rush (2) | Striding Fire | `09d97e556897ae` | adjacent at any point | Stride up to double Speed, straight line, no reactions | basic Reflex 24: only a critical failure matters, Prone; recharge 1d4 rounds |
| Rainbow Flight (2) | Larabay | `03b161fa285405` | adjacent at any point | Fly up to its Fly Speed, no reactions | Will 30: critical success none; success Dazzled 1 round; failure Dazzled 1 round and Slowed 1; critical failure Dazzled 1 minute and Slowed 2; recharge 1d4 rounds |
| Awful Approach (1) | The Disciples (Unrisen) `11c4e9c987dd51` DC 22, Unrisen Slithermaw `1d9129a6f0ed47` DC 37 (both recharge 1d4 rounds), The Mistake `1dc8171909e858` DC 29, Unrisen `1e062d2879040a` DC 28 (both once per 10 minutes) | | seen (living creatures that can see it from any path cell) | Stride twice | Fortitude (mental, visual): failure Sickened 1, critical failure Sickened 2 |
| Captivating Dance (2) | The Dancing Lady `0bf22660066473` (DC 26), Baobhan Sith `1cfe8b5b5cbf65` (DC 25) | | near (within 30 ft at the end, every creature) | Stride up to its Speed | Will (incapacitation, mental, visual): critical success unaffected and immune 24 hours; success Slowed 1 for 1 round and immune 24 hours; failure Fascinated; critical failure Fascinated and a note that it is Paralyzed if it ends adjacent |
| Whilring Slice (2) | Augur | `1534de18fa1b40` | path (a space entered), each once | Fly or Stride | its blade Strike damage, basic Reflex 16 (the spec's reading of "(reflex DC 16 save)") |
| Ravenous Void (3) | Nasurgeth | `0ad9c1e4f5a633` | path (a space entered, Huge or smaller, may pass through) | Swim twice, straight line | its jaws Strike damage, basic Reflex 45; a critical failure is Swallowed Whole as a GM note |
| Keelhaul (3) | Bone Ship | `1d4863517a8ec0` | Trample (Huge or smaller, hull) | Swim up to double its swim Speed | basic Reflex 43; a creature that fails is dragged under, placed by the GM (a GM note) |
| Flying Wheel (2) | Ouroboros | `1e5bcc0adc2cd5` | Trample (Huge or smaller, body) | Fly up to double its Speed | basic Reflex 45; requires Devour Tail, which the module does not track, so it is **not offered to the AI** |

- **The item name for Augur's ability is misspelled in the pf2e 8.7.2 data: `Whilring Slice`.** The entry pins that exact name and hash (a corrected name drops the entry; the validator test pins the misspelling on purpose).
- Each creature is rolled **once per use**. A creature inside an immunity window or immune to the item (`isImmuneTo`) takes no save. One creature's failure never stops the others (#972's rule).
- Saves go through `rollNpcAbilitySave` (with the entry's traits and rollOptions) and outcomes through `applyNpcAbilityDegree` and `setNpcAbilityImmunityUntil` (#915), never a new condition path; a Strike-damage or Trample entry shares one damage roll and rolls the basic Reflex per creature, as Trample does (`rollSaveWithReactions`).
- Frequency and recharge: `system.frequency` (Awful Approach 1 per 10 minutes) and `rechargeFormula` from the text's `[[/gmr 1d4 #Recharge ...]]` through the existing `setAbilityRecharge`, as the move parser already records them.
- Left out: making squares difficult terrain (Devour All), the cough that ends Choking Swoop (class F), the GM's drag placement (Keelhaul), tracking Devour Tail (Flying Wheel). Each is a GM note on the card.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2380, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| token position and size | n/a | `combatant.token` is a TokenDocument: `x`, `y` pixels (top-left), `width`, `height` in cells (`footprintGap`, `npc-move-parse.mjs` ~520); `tokenCell(token, gridSize)` gives `{ gx, gy }`; the walked path is an Array of `{ gx, gy }` including the start cell |
| path walked | n/a | `planned.walk.waypoint.steps` after `[planned.walk.start, ...]`, cut at the token's live cell when `walk.disrupted` (`dungeon-combat.mjs` ~8911); the sets read this, never the planned path |
| size | `system.traits.size.value` | the slug `tiny sm med lg huge grg` (`SIZE_ORDER`, `sizeAtMost`, `npc-trample.mjs`) |
| living, breathing | traits | `isLivingActor(actor)` (`npc-reactions-death.mjs` ~153) for "living"; `!actorDoesNotBreathe(actor)` (`npc-ability-parse.mjs` ~1157) for "breathing" |
| sight | n/a | `hasLineOfSight(combat, mover.token, creature.token)` takes **tokens** and returns a boolean; the mover token is placed at each path cell by a moved copy `{ x, y, width, height }` (the sets pass cell positions) |
| conditions | n/a | `actor.getCondition(slug)?.value`; raised by `applyConditionWithReactions` |
| degrees | n/a | #915's `{ none?, conditions: [{ slug, value, durationSeconds }], immuneSeconds?, effects? }` per outcome; `durationSeconds` a number, `"untilNextTurn"` or `"while:..."` |
| immunity | n/a | `getNpcAbilityImmunityUntil(combat, item.id, target.id)` world-time seconds; `setNpcAbilityImmunityUntil` |
| frequency | `system.frequency` | `{ max, per, value }` on the live item (`PT10M` is 10 minutes) |
| table entry | `data/npc-move-save-abilities.json` | `{ key: "move-save\|<ability>\|<creature>", name, descriptionHash, cost, set, setParams?, move: { modes, speedFactor, repeat, straightLine, suppressReactions, passThroughMaxSize? }, requires?: "living"\|"breathing", save?: { type, dc, traits, rollOptions }, degrees?, strikeDamage?: { limb, save, dc }, trample?: { maxSize, limb, mode }, strike?: { limb, timing: "end" }, immuneSeconds?, gmNotes, aiOffered, reviewer, fixture }` |

Type branches: each of the four sets; a creature that is an ally or an enemy; each save degree; an immune or already-affected creature; a size above the pass-through cap; a disrupted move; breathing or not, living or not.

## Review Focus

- A creature the path never reaches, or a Large creature a Medium-and-smaller ability may not pass, is never rolled (Tasks 1, 2).
- Each creature is rolled once however many path cells reach it (Tasks 1, 2).
- "Adjacent at any point" is any path cell, not only the end (Burning Rush); "near" is only the final position (Captivating Dance); "seen" is any path cell with line of sight (Task 1).
- A disrupted move saves only for the cells actually walked (Task 2).
- Allies are rolled when the text says "each creature" but the AI never plans a path to catch an ally where it can avoid one (Task 4).
- The two reaction-free moves (Burning Rush, Rainbow Flight) walk with reactions suppressed and a straight line where the text says (Task 4).
- Frequency and recharge are enforced, and the Daeodon, Trample and path-damage tests still pass (Tasks 2, 3, 4).

## Planner findings

- **Count: 18 texts, not 19.** The table has always had 18 rows (Awful Approach 4, Captivating Dance 2, Devour All 2, Wailing Dive 2, one each for the other eight); the "19" in the first draft was a miscount. The worker re-scanned every pf2e 8.7.2 NPC item with these names and found exactly these 18, so no text was dropped.
- **Pass-through correction (worker, RAW).** The first draft gave a pass-through size cap to two rows (Heavy Stride Medium and smaller, Ravenous Void Huge or smaller). The pack text grants it to eight: Devour All x2 ("Any creatures they move through"), Choking Swoop ("moving through the spaces of other creatures"), Wailing Dive x2 ("each creature the kongamato flies over") and Whilring Slice ("each creature whose space they enter") say it with no size limit, so those six rows carry `passThroughMaxSize: "grg"` (any size). Awful Approach, Burning Rush, Rainbow Flight and Captivating Dance move normally and pass through nothing.
- **Wailing Dive's end Strike is a GM note.** The beak Strike is optional; a planned Strike would make the planner require a ready beak Strike and a foe in reach, so the dive would be unplannable without one. The row plans as a plain move and the card carries "it can make a beak Strike at the end (optional, free)". Known limit: the AI does not take that free Strike.
- **The Whilring Slice name typo** (above) is in the real data; without pinning it the entry would never match.
- **Devour All has two texts** (DC 21 Vescavor Swarm, DC 23 Damned Vescavor Swarm); the spec lists DC 23 only. Both are entries.
- **Wailing Dive's "optional beak Strike"** reuses the move-plan `strike: { limbs, timing: "end" }` shape; a Strike with no foe in reach is skipped through the existing `strikeSkipped` result, so nothing new is optional.
- **Ravenous Void's critical-failure "automatically Swallowed Whole" is a GM note.** The module's Swallow Whole (`applyNpcSwallowWhole`, `combat-leaves-4.mjs` ~2451) is a grab plus an Athletics check, and Nasurgeth has no row in `data/npc-swallow-whole.json` (checked); an automatic swallow has no entry point. The ticket's "through the swallow handling where it exists" resolves to the note.
- **Pass-through by size** (Heavy Stride, Ravenous Void: Medium and smaller / Huge or smaller) needs a generic cap: `planNpcMove` already routes through enemies for `passThroughEnemies` (Shoving Shield Wall) and `trampleParties(combat, mover, maxSize, gridSize)` (`dungeon-combat.mjs`) builds eligible and blocker footprints by size; Task 2 reuses `trampleParties`, adding no second size filter.
- **Trample at swim and fly speeds:** `trampleBudget` is land-only (`speeds.land`); Task 3 adds `plan.mode` ("land" default) so Keelhaul and Flying Wheel read the swim or fly Speed. The land Trample tests stay as they are.
- **Rainbow Flight's Slowed has no stated duration** ("dazzled for 1 round and Slowed 1"): read as 1 round on a failure and 1 minute on a critical failure, matching the Dazzled it accompanies (owner-review point).
- Ordering: independent of the drain chain and #2379. Task 2 and Task 4 edit `dungeon-combat.mjs` (the move executor ~8880-8960), `combat-leaves-4.mjs` (move options ~3795) and `npc-move-parse.mjs`; run one at a time with #2379's Task 5 (also `npc-move-parse.mjs`) and any other movement ticket.

---

### Task 1: The table, the descriptor and the four sets

**Files:**
- Create: `scripts/npc-move-save.mjs` (`validateMoveSaveTable`, `loadMoveSaveTable`, `getMoveSaveTable`, `setMoveSaveTable`, `moveSaveEntryFor(item, table)`, `moveSaveDescriptor(combatant, item)`, `pathSet(combat, mover, path, opts)`, `adjacentSet(...)`, `seenSet(...)`, `nearSet(...)`, `setFor(entry, combat, mover, path, opts)`), `data/npc-move-save-abilities.json` (18 entries), `data/schema/npc-move-save-abilities.schema.json`
- Modify: `scripts/combat-leaves-4.mjs` (`npcMoveDescriptorFor` ~3226: add `?? moveSaveDescriptor(combatant, item)` after `shieldWallDescriptor`), `scripts/dungeon-combat.mjs` (one `await loadMoveSaveTable()` beside the other table loads)
- Test: `tests/npc-move-save-table.test.mjs`, `tests/npc-move-save-sets.test.mjs` (new)

**Interfaces:**
- Produces: `moveSaveDescriptor(combatant, item)` returns a parse-shaped descriptor `{ cost, frequency, rechargeFormula, mode: "auto", plan: { kind: "move", modes, speedFactor, repeat, straightLine, suppressReactions, strike, passThroughMaxSize, moveSave: { entry }, ...all other plan fields null as in shieldWallDescriptor } }` (a trample entry returns `plan.kind: "trample"` as `parseTrample` does) or null; `setFor(...)` returns the affected creatures as an Array of combatants, each once, the mover and defeated creatures excluded, in path order. Consumes `footprintGap` semantics (cell gap in squares), `hasLineOfSight`, `isLivingActor`, `actorDoesNotBreathe`, `sizeAtMost`.

- [ ] **Step 1 (live gate, worker, read-only):** read the 12 abilities from the world and confirm each name (note `Whilring Slice`), hash and DC in the table above; print `combatant.token` `x, y, width, height` for a Large and a Medium creature and one path from `planNpcMove` to confirm the cell and footprint shapes. Record on the ticket.
- [ ] **Step 2: Write the failing tests.**
  - Table: the 18 entries load with no problems; each matches its real item; a changed text, DC, name (including the corrected `Whirling Slice` spelling) or an unknown field drops it; `aiOffered: false` only on Flying Wheel; the validator rejects a `set` outside `path|adjacent|seen|near`, a `near` entry without `setParams.feet`, a `degrees` entry missing `failure`.
  - Sets, with live-shape fixtures (token `x/y` in pixels, `width/height` in cells) and the compendium-shaped cell paths: `pathSet` returns each creature whose footprint the mover's footprint overlaps at any path cell, once each, in the order first entered; `adjacentSet` returns a creature adjacent at **any** cell (Burning Rush: adjacent at cell 3 only) and not one that is only two squares away; `seenSet` returns a living creature with line of sight from **any** path cell, not one blocked from every cell, and drops an undead one; `nearSet` measures only from the last cell, 30 ft by PF2e RAW diagonals (every second diagonal counts double); `pathSet` with `passThroughMaxSize: "med"` leaves a Large creature out of the set (it blocks); the mover and defeated creatures are never included; an empty or malformed path gives `[]`.
  Run `npx vitest run tests/npc-move-save-table.test.mjs tests/npc-move-save-sets.test.mjs`: FAIL.
- [ ] **Step 3: Implement** the module, schema and data (copy each entry's `reviewer` and `fixture { name, cost, descriptionHash }` as the other tables do; `degrees` in #915's shape; `gmNotes` for the left-out texts).
- [ ] **Step 4: Run to verify they pass:** the two new tests plus `tests/npc-move-parse.test.mjs` and `tests/npc-carry-table.test.mjs` (neighbours). PASS.
- [ ] **Step 5: Commit** `feat(#2380): the move-through-saves table and its four sets`.

---

### Task 2: The engine and the move executor seam

**Files:**
- Create: `scripts/npc-move-save-execute.mjs` (`applyMoveSave(combat, mover, item, entry, path, deps)`)
- Modify: `scripts/dungeon-combat.mjs` (the move executor's rider block next to `plan.pathDamage` ~8911: `if (plan.moveSave && !combatant.isDefeated)`; the walked path is cut at the token's live cell when `walk.disrupted`, exactly as the path-damage block does; pass `deps`)
- Test: `tests/npc-move-save-execute.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's `setFor`; `rollNpcAbilitySave`, `applyNpcAbilityDegree`, `getNpcAbilityImmunityUntil`, `setNpcAbilityImmunityUntil` (injected through `deps`, as `executePostMoveSave` uses them).
- Produces: `applyMoveSave(...)` returns `{ results: [{ targetId, outcome?, text }], lines }` (the shape `executePostMoveSave` returns), which the seam puts on `result.results`, `result.riders` ("<save> save: <name> <text>, ...", or "no creature affected") and `result.gmNote` (the entry's `gmNotes` plus any failed line). It rolls each creature once, skips an immune creature (`isImmuneTo` or the immunity window), applies `degrees[outcome]`, writes `immuneSeconds` for every creature rolled whatever the result (Wailing Dive 1 hour; Captivating Dance on a critical success or success only, 24 hours, from the degree's own `immuneSeconds`), and never throws: a failing creature is a line and the rest go on.

- [ ] **Step 1: Write the failing tests** for the path, adjacent, seen and near entries with the real degrees: Heavy Stride and Devour All (Prone on failure and critical failure, nothing on a success); Choking Swoop (Immobilized `durationSeconds: 60`, only a breathing creature rolls); Wailing Dive (Frightened 1 / 2 and the 1-hour immunity set after every save including a critical success; an immune creature skips the save); Burning Rush (basic save: Prone on a critical failure only); Rainbow Flight (Dazzled 6 s on a success; Dazzled and Slowed 1 on a failure; Dazzled 60 s and Slowed 2 on a critical failure); Awful Approach (Sickened 1 / 2, an undead creature not rolled); Captivating Dance (critical success: nothing and the 24-hour immunity; success: Slowed 1 for 1 round and the immunity; failure and critical failure: Fascinated and the GM notes); a creature rolled once however many cells reach it; a disrupted move rolls only for creatures at the walked cells; a save with no result is a line, others continue. Fixtures use live token shapes and a creature with `actor.saves` as a Map-like object. Run: FAIL.
- [ ] **Step 2: Implement** `applyMoveSave` and the seam block (about 20 lines in `dungeon-combat.mjs`: build `deps`, call, copy the result; no new logic there, per #2388).
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-move-save-execute.test.mjs tests/npc-move-save-sets.test.mjs tests/npc-move-trailing.test.mjs tests/npc-path-damage.test.mjs` (`ls tests | grep -i "path-damage\|post-move"` for the real names). PASS.
- [ ] **Step 4: Commit** `feat(#2380): roll each creature once and apply the outcome`.

---

### Task 3: The Strike-damage and Trample entries

**Files:**
- Modify: `scripts/npc-move-save-execute.mjs` (`applyMoveStrikeDamage(combat, mover, item, entry, path, deps)`: one damage roll of the entry's Strike shared by every creature in the path set, then each creature's basic Reflex; Ravenous Void's critical-failure note), `scripts/npc-trample.mjs` (`trampleBudget(plan, speeds, gridFt)` reads `plan.mode`: `"land"` default, `"swim"` or `"fly"` reads that Speed), `scripts/combat-leaves-4.mjs` (`planNpcTrample` ~3643 passes `plan.mode` through; the `moveSaveDescriptor` trample entries return a `kind: "trample"` plan with `mode`), `scripts/dungeon-combat.mjs` (the seam calls `applyMoveStrikeDamage` for `entry.strikeDamage`; `executeNpcTrample` is unchanged except for the mode and the entry's GM notes)
- Test: `tests/npc-move-save-strike.test.mjs` (new), `tests/npc-trample.test.mjs` (neighbour; extend)

**Interfaces:**
- Produces: `applyMoveStrikeDamage(...)` returns the same `{ results, lines }` with `amount` per result (the scaled share: full on a failure, double on a critical failure, half on a success, none on a critical success, as `trampleMultiplier` already does); `trampleBudget` for `mode: "swim"` returns `{ mode: "swim", squares, feet }` from `speeds.swim`, null with no such Speed.

- [ ] **Step 1: Write the failing tests.** Whilring Slice: every creature whose space the path enters takes the shared blade damage once with its own basic save (full, half, none, double by degree), a creature the path crosses twice once only; Ravenous Void: only Huge-or-smaller creatures are passed through, jaws damage and a critical failure adds the Swallowed Whole GM note; Keelhaul: Trample at Reflex 43 with the swim Speed, each failure adds the "dragged under, placed by the GM" note; Flying Wheel: the same at the fly Speed and `aiOffered: false` means it is never offered (Task 4's test). The land Trample tests are unchanged and pass. Run: FAIL.
- [ ] **Step 2: Implement.** The damage-and-save body mirrors `executeNpcTrample`'s per-victim loop (`rollStrikeDamage`, `rollSaveWithReactions`, `damageRoll.alter(multiplier, 0)`, `applyDamage`, `applyDefeatIfReducedToZero`); it lives in the new file with those functions injected, so `dungeon-combat.mjs` gains only the seam. `executeNpcTrample` is left as it is (not refactored here).
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-move-save-strike.test.mjs tests/npc-trample.test.mjs tests/npc-move-save-execute.test.mjs`. PASS.
- [ ] **Step 4: Commit** `feat(#2380): Whilring Slice, Ravenous Void, Keelhaul and Flying Wheel`.

---

### Task 4: The AI: path scoring, reactions, straight line, frequency

**Files:**
- Modify: `scripts/combat-leaves-4.mjs` (the move-options branch ~3799: `plan.moveSave` is a path-scored move like `plan.pathDamage`: for each posture and target, build the walk with `planNpcMove`, call `setFor` on the planned path, set `option.hits = scorePathHits(set, isEnemy)`; an entry with a zero-enemy set or `aiOffered: false` is not offered), `scripts/combat-leaves.mjs` or `scripts/combat-primitives.mjs` only if the scoring helper lives there (read first), `scripts/agent-candidates.mjs` (the existing path-damage candidate ranking, if it reads `hits` by name; reuse it with allies counted against)
- Test: `tests/npc-move-save-offer.test.mjs` (new), `tests/npc-move-parse.test.mjs` (neighbour)

**Interfaces:**
- Consumes: Task 1's `setFor`, `scorePathHits(affected, isEnemy)`.
- Produces: the move option's `hits: { enemies, allies }` for a move-save plan; a plan whose `suppressReactions` is true walks through `walkNpcMoveSteps(..., { suppressReactions: true })` (existing); `straightLine` plans use the straight-line planner the Burning Rush and Ravenous Void texts need (the parser's existing `straightLine` flag).

- [ ] **Step 1: Write the failing tests.** An entry is offered only when it catches at least one enemy; with two postures one catching two enemies and no ally and one catching one enemy and one ally, the first scores higher; a Flying Wheel is never offered; Burning Rush and Rainbow Flight set `suppressReactions` (no Reactive Strike fires on the walk) and Burning Rush plans a straight line; Awful Approach with `system.frequency` spent (0 of 1 per 10 minutes) or while its recharge has not elapsed is not offered; Wailing Dive is offered as a move with a beak Strike at the end and the Strike is skipped when no foe is in reach; a creature larger than the pass-through cap blocks the planned path. Run: FAIL.
- [ ] **Step 2: Implement** the branch (a few lines beside the `pathDamage` scoring) and the entries' `suppressReactions`/`straightLine` flags in the descriptor.
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-move-save-offer.test.mjs tests/npc-move-parse.test.mjs tests/npc-move-save-execute.test.mjs`. PASS.
- [ ] **Step 4: Commit** `feat(#2380): offer move-through saves to the AI`.

---

### Task 5: Audit, architecture and the live check

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and its coverage test (the 18 texts' rows move to offered, Flying Wheel to "reviewed, not offered"; `grep -n "Heavy Stride\|Devour All\|Choking Swoop\|Wailing Dive\|Burning Rush\|Rainbow Flight\|Awful Approach\|Captivating Dance\|Whilring Slice\|Ravenous Void\|Keelhaul\|Flying Wheel" tests/fixtures/*.json`), `docs/architecture.md` (via `update-architecture-docs`: the two new `scripts/` files and their importers)
- Test: the coverage tests that grep names

- [ ] **Step 1: Update the audit rows and counts**; run the coverage tests the grep names. PASS.
- [ ] **Step 2: Refresh `docs/architecture.md`** with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Striding Fire Burning Rush past two enemies (Prone on a critical failure, no Reactive Strike), a Larabay Rainbow Flight, a Kongamato Wailing Dive over two creatures then a second dive the same hour (no second save), a Clay Effigy Heavy Stride past a Large creature (blocked), an Unrisen Awful Approach (a skeleton not rolled), a Baobhan Sith Captivating Dance (the 24-hour immunity), an Augur Whilring Slice and a Bone Ship Keelhaul. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2380): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2380, stays open").

---

## Gate

- **Architecture impact:** two new `scripts/` files (`npc-move-save.mjs`, `npc-move-save-execute.mjs`) and small edits to existing ones; Task 5 Step 2 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 3.
- **Owner-review points:** (1) reading Whilring Slice's "(reflex DC 16 save)" as a basic save and leaving Flying Wheel un-offered (the spec's calls); (2) the Whilring Slice name typo is pinned as it is in the data; (3) Rainbow Flight's Slowed read as 1 round on a failure and 1 minute on a critical failure; (4) Ravenous Void's swallow and Keelhaul's drag are GM notes, and Devour All's difficult terrain is a GM note.
- **Ordering:** independent of #2367 to #2379 except for shared movement files (Task 2 and Task 4 with #2379's Task 5): one at a time.
