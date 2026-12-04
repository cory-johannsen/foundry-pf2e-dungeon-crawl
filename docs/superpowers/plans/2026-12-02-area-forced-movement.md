# Area Forced Movement and Mixed Zone-Plus-Save Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make two remaining save-ability shapes automatic: **Hurricane Blast** (Jaathoom, Djinni -- move every non-air creature in the aura 20 ft directly away, clockwise or counterclockwise, Fortitude DC 21 to avoid; critical failure also Prone for the djinni) and **Solidify Mist** (Mist Stalker -- aura becomes difficult terrain until the source's next turn, plus one Medium-or-smaller creature saves Reflex DC 20 or is Immobilized until it Escapes or leaves the cloud).

**Architecture:** A pure `scripts/area-move.mjs` (aura-affected-set filter, `orbitPath` ring geometry, `scoreAreaMove`/`chooseAreaMove` direction scoring) plus Foundry-side executors in the same file (`orbitToken`, `executeAreaMove`, `executeSolidifyMist`, fall/hazard resolution) built on `pushTokenAway`'s own pieces; a reviewed table `scripts/npc-area-move-abilities.mjs` (the #935 override-table pattern) supplies `choice`/`rider`/`singleTargetSave` descriptors; Solidify Mist's terrain reuses #984's `createZone` and its Immobilized ending hooks token movement and the AI Escape candidate.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 (regions, token movement), PF2e 8.5, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-area-forced-movement-design.md`

## Global Constraints

- **Existing facts (verified):** `pushTokenAway(combat, attacker, target, distanceSquares)` (`dungeon-combat.mjs` ~line 7780) is wall- and occupancy-aware: it pre-snaps, builds a `posturePath(start, awayFrom, "retreat", ...)`, then `walkPath` against `otherCombatantFootprints` and moves via `walkTokenThroughSteps(token, steps, gridSize)`; `pullTokenToward` (~7845) is the sibling; `tokenCell(token, gridSize)` (~6978), `footprint`, `movementBlockedEdges`, `sceneBounds` are its helpers; `executeForcedMoveOutcome(combat, combatant, target, effect)` (~7924, #987) reports distance moved; `createZone`/`removeZonesOfSource` come from `scripts/prose-zones.mjs` (#984: emanation shape, difficult-terrain `terrain: { kind: "difficult", appliesToModes, excludeSource }`, `followsSource`, lifetime on the game clock) and are driven by `scripts/npc-prose-execute.mjs` (`createZone` op ~line 62); the override-table pattern is `scripts/npc-ability-overrides.mjs` (name + `verifiedText` matching, consumed in `npc-ability-parse.mjs` ~line 1042); the fixture rows are in `tests/fixtures/npc-save-ability-slice.json` (Hurricane Blast ~1464 and ~7094, Solidify Mist ~4584).
- **Reviewed entries (read each real text first; `verifiedText` = a distinctive sentence per degree; `reviewer` comment names the book):**
  - *Hurricane Blast, Jaathoom* (1 action; once per round): `targeting: { excludeTraits: ["air"], includeAllies: true }`; aura = "turbulent skies" (read the radius from the creature's aura item/`@Template` in the text; **discover** it and record); `choice: ["push", "orbit-cw", "orbit-ccw"]`, 20 ft; save Fortitude DC 21 (from the item); success = no move; failure = move; critical failure = move (no rider -- the Jaathoom's wording has none).
  - *Hurricane Blast, Djinni*: same, plus critical failure `rider: { condition: "prone" }`; text says creatures with the air trait are immune (the same `excludeTraits`).
  - *Solidify Mist, Mist Stalker* (1 action): steps `createZone { shape: "emanation", distanceFeet: <aura radius>, terrain: { kind: "difficult" }, durationUntil: "sourceNextTurnStart", followsSource: true }` and `singleTargetSave { save: "reflex", dc: 20, maxSize: "medium", target: "executorPicks" }` whose failure applies Immobilized with `endsWhen: ["leavesZone", "escape"]` and `escapeDC: "saveDC"` (20; the text states none).
  - A near-miss text stays `reportOnly`; a drifted `verifiedText` disables an entry (the #935 rule).
- **Aura-affected set:** `affectedSetInAura(combat, source, { radiusFeet, excludeTraits, maxSize, includeAllies = true }) -> combatant[]`: non-defeated combatants other than the source within the emanation (edge to edge via `pf2eDistanceFeet`, like `resolveAreaHealRecipients` -- #1057), excluding creatures with any of `excludeTraits`, and creatures larger than `maxSize` when set; unreadable size/traits **skip the target with a note** (never guess). Allies are included (rules as written).
- **`orbit` operation:** `orbitPath({ center, start, feet, direction, gridSize, gridFeet }) -> cells[]` (pure): the target's polar position around the source, rotated by the arc length of `feet` at its current radius (radius clamped to >= 1 cell), discretized to the ring's grid cells **in order**, direction `clockwise`/`counterclockwise` as seen on the map with y increasing downward (state the convention in a comment and test it); `orbitToken(combat, source, target, feet, direction) -> Promise<{ moved, requested, stoppedBy }>` walks the cells one at a time with the same wall/occupancy checks as `pushTokenAway` (reuse `movementBlockedEdges`, `otherCombatantFootprints`, `walkTokenThroughSteps`; stops at the last legal cell, reports `stoppedBy: "wall" | "occupied" | null`); a target sharing the source's cell does not move. Add `op: "orbit"` (with `direction`) to #987's `forcedMove` kind: grammar docs, `describeOutcomeEffect`, and `executeForcedMoveOutcome` (dispatch `push` / `pull` / `orbit`).
- **AI direction choice:** `chooseAreaMove({ source, set, options, deps }) -> { option, score, moved: { enemies, allies } } | null`: simulate each option for every member with a **non-mutating planner** (the same path functions without `walkTokenThroughSteps`; extract `planPush`/`planOrbit` returning the destination cell) and score: `+3` per enemy moved out of melee reach of the source's allies or out of the source's aura or into a hazard (trap footprint/hazardous region), `+1` per enemy moved at all while the source is a ranged attacker, `-3` per ally moved the same way, `-1` per ally moved at all; weights are constants with a comment (planning decision; the spec leaves the exact numbers open); the best score must be **> 0** else the candidate is **not offered** this turn; the candidate `summary` names the choice and counts ("Hurricane Blast: orbit clockwise, moves 3 enemies, 1 ally").
- **Executing Hurricane Blast (`executeAreaMove`):** spends cost and the once-per-round frequency (`frequency: { per: "round", uses: 1 }` through the existing frequency store #915, reset at the source's turn start -- **discover** that store's API next to `spendFrequency`-style helpers around line 16454 and extend it with a per-round window only if absent); for each target in the set (independently; one failure never stops the others): roll its save through the existing NPC-save helper (`rollNpcAbilitySave`) -- player characters get the system's save through the existing prompt path used by other area abilities -- then apply the degree: success none, failure move, critical failure move + rider via #935's `applyTimedCondition`; report each result (`moved 0 of 20 ft (wall)` is not an error).
- **Hazards and falls after any forced move (spec):** `resolveForcedMoveHazards(combat, target, path) -> notes[]`: a trap footprint (#753; **discover** the trap token/footprint representation and the existing trigger path -- `grep -n "trap" scripts/dungeon-combat.mjs` -- and call it as the movement trigger does), a hazardous terrain region (apply its behavior via the #984/#973 terrain behavior if present), and a drop-off (only if the scene defines descents -- **discover** whether any scene data marks them; if none exists, implement the fall as a pure `fallDamage(feet) -> { formula, prone: true }` (bludgeoning, half the distance fallen) behind a `scene.flags.pf2e-dungeon-crawl.dropOffs` cell list and note that generators do not emit it yet). Where none apply the move is plain movement. Failures here are logged and never undo the move.
- **Solidify Mist (`executeSolidifyMist`):** (1) `createZone` through `npc-prose-execute`'s op or `prose-zones.mjs` directly (emanation, difficult terrain, `followsSource: true`, expires at the source's next turn start); **a failed zone creation leaves the action unspent and reports to the GM** (spec) -- run the zone first; (2) pick the single target: enemy within the zone, Medium or smaller, not already Immobilized by this ability, nearest to the source (deterministic tie by id); roll Reflex against the DC; on failure apply the system's Immobilized condition tagged `flags.pf2e-dungeon-crawl.endsWhen = ["leavesZone","escape"]`, `zoneRegionId`, `escapeDC`.
- **Immobilized ending:** (a) a `leavesZone` check on token movement (`updateToken` on x/y changes, GM client): for a token with an effect/condition carrying `endsWhen` including `leavesZone`, if its center is no longer inside the zone's region (`region.testPoint`/the shape circle; **discover** the v14 call, and reuse any helper `prose-zones.mjs` has for membership) remove the Immobilized; Immobilized also ends when the zone expires/is removed (hook `removeZonesOfSource`'s deletion path or the zone-expiry sweep); (b) an AI **Escape** candidate (`{ id: "escapeMist", type: "escapeMist", cost: 1 }`, offered to an AI-controlled target carrying the marker): roll Acrobatics or Athletics (the better modifier) against `escapeDC` through the system; success removes Immobilized; players use the system's Escape action and the system's own condition removal ends it (no detection needed).
- **Audit/ratchet:** the Hurricane Blast (x2) and Solidify Mist rows move to `auto` in the slice fixture; counts and ratchet constants move up (monotonic).
- **Never throw into combat; per-target failures are logged and reported.**
- **Out of scope:** sustained effects (#1102), afflictions (#1103), random spell outcomes (#1105), enforcing difficult terrain on player movement.
- **Architecture impact:** new `scripts/area-move.mjs` and `scripts/npc-area-move-abilities.mjs`, imported by `npc-ability-parse.mjs`/`dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.29 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A blast aura that contains **allies** moves them too, and a direction that would push more allies than enemies is never chosen; when every direction scores <= 0 the ability is not offered (Task 3 tests).
- A creature with the air trait, or one whose size/traits cannot be read, is never moved (Task 1 test).
- An orbit that is blocked by a wall or an occupied cell stops at the last legal cell and reports it; one blocked target never stops the others (Task 2 test).
- A failed zone creation leaves Solidify Mist's action unspent and the target unsaved; an Immobilized creature that walks out of the cloud, escapes, or whose cloud expires is freed (Task 5 tests).
- A second Hurricane Blast in the same round is refused and the frequency resets at the source's next turn (Task 4 test).

---

### Task 1: Aura-affected set and the reviewed table

**Files:**
- Create: `scripts/area-move.mjs`, `scripts/npc-area-move-abilities.mjs`
- Modify: `scripts/npc-ability-parse.mjs` (consult `findAreaMoveAbility(item, plainText, saveType)` beside the #935 override lookup ~line 1042; **if #1097's or #1102's reviewed-table loader has merged, route all through one `findReviewedDescriptor` helper instead of a third copy**)
- Test: `tests/area-move-set.test.mjs` (new), `tests/npc-area-move-abilities.test.mjs` (new), the slice-fixture audit test (`grep -ln npc-save-ability-slice tests`)

**Interfaces:**
- `affectedSetInAura(...)`, `AREA_MOVE_ABILITIES` (frozen), `findAreaMoveAbility(item, plainText, saveType) -> descriptor | null` (fresh clone, same contract as `findNpcAbilityOverride`).

- [x] **Step 1: Write failing tests**: set membership by radius, source excluded, air trait excluded, `maxSize: "medium"`, allies included, unreadable size/trait skipped with a note; each real fixture item matches its entry and yields the descriptor fields; a drifted `verifiedText` disables it; a near-miss stays `reportOnly`; the three fixture rows' expectation becomes `auto`.
- [x] **Step 2: Run** `npx vitest run tests/area-move-set.test.mjs tests/npc-area-move-abilities.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (hand-write the entries from the fixture texts).
- [x] **Step 4: Run** `npx vitest run tests/area-move*.test.mjs tests/npc-ability*.test.mjs tests/npc-save*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1104: aura-affected-set helper and the reviewed area-move table"
```

---

### Task 2: The `orbit` forced-move operation

**Files:**
- Modify: `scripts/area-move.mjs` (`orbitPath`, `orbitToken`), `scripts/dungeon-combat.mjs` (`executeForcedMoveOutcome` dispatch), `scripts/npc-save-outcome-parse.mjs` (header comment, `describeOutcomeEffect` for `orbit`)
- Test: `tests/area-move-orbit.test.mjs` (new)

**Interfaces:**
- `orbitPath(...) -> cells[]`, `orbitToken(combat, source, target, feet, direction) -> Promise<{ moved, requested, stoppedBy }>`; `forcedMove { op: "orbit", direction, feet }` accepted by `executeForcedMoveOutcome`.

- [x] **Step 1: Write failing tests**: clockwise vs counterclockwise cell sequences around a source for radii 1, 2 and 3 cells (known coordinates, y-down convention), arc length for 20 ft at a 2-cell radius, a wall edge stop, an occupied-cell stop, radius clamp for an adjacent target, a same-cell target not moving; `executeForcedMoveOutcome` dispatches orbit and reports "moved N of 20 ft"; **regression**: push/pull outputs unchanged.
- [x] **Step 2: Run** `npx vitest run tests/area-move-orbit.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (extract the non-mutating path planner pieces needed by Task 3 as `planOrbit`).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1104: orbit forced movement around the source"
```

---

### Task 3: AI direction choice

**Files:**
- Modify: `scripts/area-move.mjs` (`planPush`, `scoreAreaMove`, `chooseAreaMove`), `scripts/dungeon-combat.mjs` (candidate builder offers the ability with the chosen option and summary)
- Test: `tests/area-move-choice.test.mjs` (new)

**Interfaces:**
- `planPush(...)`/`planOrbit(...) -> destination cell` (non-mutating), `scoreAreaMove({ moves, source, combat }) -> number`, `chooseAreaMove(...)`, and the candidate `{ id, type: "areaMove", cost: 1, descriptorKey, option, summary }`.

- [x] **Step 1: Write failing tests**: a layout where "away" wins, one where orbit wins, one where every option scores <= 0 (candidate absent), allies penalized (an option that moves 2 allies into trouble loses), a hazard destination scores positive for enemies, the summary text and counts, no mutation of tokens during planning.
- [x] **Step 2: Run** `npx vitest run tests/area-move-choice.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (weights as constants with the spec-open note).
- [x] **Step 4: Run** `npx vitest run tests/area-move*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1104: choose the Hurricane Blast direction by enemy and ally displacement"
```

---

### Task 4: Executing Hurricane Blast, riders, hazards and the per-round limit

**Files:**
- Modify: `scripts/area-move.mjs` (`executeAreaMove`, `resolveForcedMoveHazards`, `fallDamage`), `scripts/dungeon-combat.mjs` (execute branch; frequency window; usage line)
- Test: `tests/area-move-execute.test.mjs` (new)

**Interfaces:**
- `executeAreaMove(combat, combatant, candidate, deps) -> Promise<{ performed, text, results }>`, `resolveForcedMoveHazards(...) -> notes[]`, `fallDamage(feet) -> { formula, prone }`.

- [ ] **Step 1: Write failing tests**: success no move; failure move; critical failure move plus Prone (Djinni) and no Prone (Jaathoom); a throwing save on one token does not stop the others; each result reported (including "0 of 20 ft (wall)"); trap footprint triggers, hazardous region applies, drop-off applies half-distance bludgeoning and Prone, plain cell does nothing, a hazard error is logged and the move stands; once-per-round refusal, reset at the source's turn start; **regression**: other area abilities unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/area-move-execute.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (run the trap/frequency discoveries from Global Constraints).
- [ ] **Step 4: Run** `npx vitest run tests/area-move*.test.mjs tests/dungeon-combat*.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1104: run Hurricane Blast with riders, hazard resolution and a per-round limit"
```

---

### Task 5: Solidify Mist

**Files:**
- Modify: `scripts/area-move.mjs` (`executeSolidifyMist`, `escapeMistCandidates`, `executeEscapeMist`, `freeIfLeftZone`), `scripts/dungeon-combat.mjs` (candidate and execute branches), `scripts/module.mjs` (the `updateToken` leaves-zone listener, GM client only; zone-expiry cleanup hook)
- Test: `tests/area-move-solidify.test.mjs` (new)

**Interfaces:**
- `executeSolidifyMist(combat, combatant, candidate, deps) -> Promise<{ performed, text }>`, `freeIfLeftZone(tokenDoc, changes, deps) -> Promise<boolean>`, `escapeMistCandidates(combatant) -> candidate[]`, `executeEscapeMist(combatant, candidate, deps)`.

- [ ] **Step 1: Write failing tests**: zone created with `followsSource` and difficult terrain expiring at the source's next turn start; zone failure -> action unspent, GM told, no save rolled; target picked among Medium-or-smaller enemies in the zone (a Large one is skipped; none -> zone only); failure applies Immobilized with the markers; success does nothing extra; leaving the zone frees it, staying does not, a non-marked token is never touched; zone expiry frees it; AI Escape candidate offered only with the marker, rolls the better of Acrobatics/Athletics vs DC 20 (injected rng), success removes it; players untouched.
- [ ] **Step 2: Run** `npx vitest run tests/area-move-solidify.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (run the zone-membership discovery).
- [ ] **Step 4: Run** `npx vitest run tests/area-move*.test.mjs tests/prose*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1104: Solidify Mist terrain, single-target Immobilized and its endings"
```

---

### Task 6: Audit counts, docs and version

**Files:**
- Modify: the save-ability audit test/ratchet constants, `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Raise the audit counts/ratchet constants for the three new `auto` rows.
- [ ] **Step 2:** Run the `update-architecture-docs` skill (new modules and importers); add one sentence on area forced movement to the save-ability paragraph.
- [ ] **Step 3:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add docs/architecture.md module.json tests
git commit -m "#1104: audit counts, docs and version for area forced movement"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A Jaathoom/Djinni Hurricane Blast moves AI and player tokens around the aura without crossing walls and never when no direction is net-positive; a Djinni critical failure also knocks the creature Prone; a second blast in the same round is refused; a mist stalker's cloud immobilizes one creature that then escapes or walks out; a push into a trap footprint triggers it.

## Self-review

- Spec coverage: aura-affected set with targeting fields (Task 1); `orbit` op (Task 2); AI direction scoring and not-offered rule (Task 3); Hurricane Blast saves, riders, once-per-round, hazard/fall resolution (Task 4); Solidify Mist zone + single-target save + leaves-zone/Escape/expiry endings (Task 5); table entries, audit, ratchet (Tasks 1, 6); error handling in every task.
- Deviations (planning-time): scoring weights are fixed constants (spec left them open); drop-offs are read from a scene flag cell list that no generator emits yet (spec: "when the scene defines one"); the reviewed table follows the #935 override-table pattern and is intended to share one loader helper with #1097/#1102 if they have merged.
- Names consistent: `area-move.mjs`, `affectedSetInAura`, `orbitPath`, `orbitToken`, `planPush`, `planOrbit`, `scoreAreaMove`, `chooseAreaMove`, `executeAreaMove`, `resolveForcedMoveHazards`, `fallDamage`, `npc-area-move-abilities.mjs`, `AREA_MOVE_ABILITIES`, `findAreaMoveAbility`, `executeSolidifyMist`, `freeIfLeftZone`, `escapeMistCandidates`, `executeEscapeMist`, `endsWhen`, `escapeDC`.
