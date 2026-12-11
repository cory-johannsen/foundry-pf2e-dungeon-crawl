# Grasping Tendrils and Fungal Possession Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Busoborn Akata and Shrewd Busoborn Akata use Grasping Tendrils (a 15-ft cone of ground that is difficult terrain to enemies only, with +2 to their attacks against targets in it), and the Cythnophorian uses Fungal Possession after killing a Medium or smaller target.

**Architecture:** Grasping Tendrils is an entry in the reviewed prose table (`data/npc-prose-abilities.json`, run by `scripts/npc-prose-execute.mjs`) using a new cone zone shape and an enemy-only terrain field on #1762's terrain zones; the +2 is a toggleable roll option on a module effect, switched on by the Strike executor for a target inside the akata's own tendril zone. Fungal Possession is a small reviewed table plus executor (`scripts/npc-fungal-possession.mjs`) offered through `computeNpcSelfEntries`, gated by #1688's `lastActionWas` with `killed` and `targetSize`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-grasping-tendrils-fungal-possession-design.md` (#1702; tracker #1587)

**Depends on:** #1762 (terrain `levels` and `exemptIfSpeed`, `docs/superpowers/plans/2026-12-10-npc-zone-and-area-abilities.md`) and #1688 (event log), both planned and not yet merged; the `grabbedCountAtMost` predicate is added here to the prose requirement set. The worker starts only after both have merged; the dispatcher holds this ticket until then.

## Global Constraints

- Grasping Tendrils (Busoborn Akata, Shrewd Busoborn Akata; each distinct text its own entry pinned by `descriptionHash`): 2 actions, manipulate trait. A 15-ft cone in front of the akata; until the end of its next turn the area is difficult terrain to enemy creatures and the akata gains a +2 circumstance bonus to attack rolls against targets within the area. Requirement: the akata has no more than one creature grabbed (`grabbedCountAtMost:1`). One tendril zone per akata at a time: using it again removes the earlier zone first.
- Terrain: `levels: { land: 1, climb: 1 }` (ground difficult terrain; flyers, swimmers and burrowers are unaffected) and `enemyOnlyOfTokenId` (below). Enemy means the opposing side of the source token's side by the module's own rule (`sameSideAs`: forces when `readForces(combat)`, else token disposition).
- +2: circumstance bonus to attack rolls (`FlatModifier`, selector `attack-roll`), present only while the target is inside an active tendril zone created by the attacking creature, ends with the zone.
- Fungal Possession (Cythnophorian): 2 actions, concentrate, manipulate, move and possession traits; requirement `lastActionWas { kind: "strike", killed: true, targetSizeAtMost: "med" }`; the creature regains 3d4 HP (the item's `@Damage[3d4[healing]]`) and moves into the killed target's space as a move action. Its abilities and Speeds do not change. The former host's corpse falling is not modeled and the killed target's corpse record is left as it is.
- Left out and listed with reasons, never offered: Restorative Familiar (Suhko 1-2 and 3-4: no familiar tokens or "familiar in my space" state) and Mu Spore's Grasping Tendrils (a different ability: a reaction Improved Grab, belongs to the grab reactions; a pointer comment goes on #1403).
- Foundry 14 only. Deployment impact: none beyond #1762's own. Architecture impact: new `scripts/npc-fungal-possession.mjs`, so the last task runs `update-architecture-docs`. Runtime change: the worker bumps `module.json` (fetch first, never reuse a number).

## Planner findings

- **Plan-time check: #1762's terrain fields cannot restrict difficult terrain to enemies, but one small field can (decided: built).** #1762 adds `levels` and `exemptIfSpeed`; the existing terrain zone parameters are `kind`, `balanceDC`, `appliesToModes`, `excludeSourceTokenId` and `submerged` (`terrain-region-behavior.mjs:20`), and `excludeSourceTokenId` exempts only the source itself, not its allies. The cost function that applies zones, `buildCellCost` (`terrain-modes.mjs:58`), is called only through one wrapper in the module, `buildMoverCellCost(combat, combatant, mode)` (`dungeon-combat.mjs:16086`), which has the combat and so the sides. The plan adds an optional zone parameter `enemyOnlyOfTokenId` (string or null, default null: every existing zone is unchanged), carried through the behavior schema, `buildZoneRegionData` and `terrainAt`'s zone record, and an optional `buildCellCost` option `isEnemyOf(tokenId): boolean` supplied by `buildMoverCellCost` (`sameSideAs` negated against the source token's combatant). A zone with `enemyOnlyOfTokenId` is skipped for a mover that is not an enemy of that token. Where `isEnemyOf` is not supplied the zone applies to everyone (never silently exempting). Scope note: this governs the module's own AI pathing, as every other module terrain zone does; the native Foundry movement cost of a player-dragged token is not changed (the same limit #1762's zones have).
- **There is no cone zone shape today.** `buildZoneRegionData` builds a `circle` shape only (`prose-zones.mjs:34`, `zoneRadiusPx`), and the "cone" in breath and area code is an origin and a shape label for line of effect (`saveAreaFor`, `dungeon-combat.mjs:13663`), not a polygon. The plan adds `conePolygonPx({ origin, facingRad, lengthFeet, gridSize, gridDistance, tokenRadiusPx })` (pure: a 90-degree sector approximated as a polygon with the origin and arc points, in pixels, starting at the token's edge) and a `shape: "cone"` option in `buildZoneRegionData` producing `{ type: "polygon", points, hole: false }`. The facing is chosen by `bestConeFacing(origin, opponentPoints, lengthFeet)`: of the eight compass directions the one whose cone covers the most opponents, ties to the one nearest the closest opponent, then the lowest angle index (deterministic).
- **The +2 reuses a toggleable roll option, the pattern #1046 already runs.** `withMarkedToggles` (the Strike wrapper that sets a PF2e toggleable `RollOption` for one roll and clears it in `finally`, `dungeon-combat.mjs`, grep `markedToggle`) is tied to `TokenMark` effects; the plan adds a sibling `withZoneTargetToggle(combat, combatant, target, run)` at the same call site: when the attacker owns an active module effect `module-grasping-tendrils` (created with the zone, carrying a `RollOption` `{ key: "RollOption", domain: "all", option: "grasping-tendrils:target", toggleable: true, value: false }` and a `FlatModifier` `{ selector: "attack-roll", type: "circumstance", value: 2, predicate: ["grasping-tendrils:target"] }`) and the target's token centre is inside the zone's region (`region.testPoint`, or the pure `pointInPolygon` helper), it toggles the option on via `actor.toggleRollOption("all", option, effectId, true)`, runs the Strike, and always toggles it off. The compendium `Effect: Grasping Tendrils` (`ddfrT7Q9Qe2IzKRB`) has no rules, so it is not used.
- **The effect and the zone share a lifetime.** The effect is created with the zone and removed with it (`removeZone`, which already runs on expiry, source defeat and recast, `prose-zones.mjs`); both end at the end of the akata's next turn through the zone's `expiresAtRoundTurn`.
- **How the prose entry is expressed.** The prose table's `steps` run in order; the entry has the `createZone` step with `shape: "cone"`, `distanceFeet: 15`, `durationUntil: "endOfNextTurn"` and `terrain: { kind: "rubble"-style difficult via levels, enemyOnly: true }` (the worker mirrors the Conductive Downpour entry #1762 adds) and a new `selfEffect` step `{ op: "selfEffect", rules: [...], durationUntil: "endOfNextTurn", slug: "module-grasping-tendrils" }` if the executor has no equivalent (it creates a timed effect through `createTimedEffectFromRules`, `save-outcome-effects.mjs:63`). Requirements in the prose table are strings (`notHasCondition:invisible`); the new `grabbedCountAtMost:1` is parsed by `proseRequirementHolds` (`npc-prose-abilities.mjs`) and counted from the grab records (`currentGrabTarget` and the combat's grab flag; the count is the records whose grabber is this combatant).
- **"Killed" and target size are not in the log.** #1688's Strike event has `outcome`, `targetIds` and `damagedIds` but not that the target died or how big it was. Task 1 adds `killed: boolean` and `targetSize: string` to the Strike event: at the funnel (`recordLastAction`, `dungeon-combat.mjs:~26618`) the target combatant is looked up from the Strike record and `killed` is its `isDefeated` after execution; `targetSize` is read from `actor.system.traits.size.value` (`tiny`, `sm`, `med`, `lg`, `huge`, `grg`). `lastActionWas` gains `killed: true` and `targetSizeAtMost: "med"` (size order tiny < sm < med < lg < huge < grg; an unreadable size fails closed).
- **Moving into the host's space.** The killed target's token stays on the scene (a corpse record is written on it, `writeCorpseRecord`); the Cythnophorian is within reach of it (it killed it with a Strike). The move is a direct token placement with `{ teleport: true }` (the lesson of #141/#87: a plain update would be wall-constrained and animate), centring the creature's footprint on the corpse's cell, and fails (nothing spent) when the corpse token is gone. It is one move action inside the 2-action cost, as the text says; it does not trigger reactions to movement in this module (a placed teleport is not a `move` event).
- **Shrewd Busoborn Akata** shares the ability name; its text is compared by hash and is its own entry only if it differs from the Busoborn Akata's (the slice shows only the Busoborn Akata; Task 2 reads the pack for the second).

## Review Focus

- Grasping Tendrils: offered with 0 or 1 creature grabbed and not with 2; creates one cone zone and one effect, a second use removes the first; the cone covers squares in front of the akata and not behind it; the facing covers the most opponents.
- Terrain: an enemy of the akata pays extra for a land or climbing move through the cone, an ally of the akata pays nothing, a flyer or swimmer pays nothing, the akata itself pays nothing (its own side); existing zones (rubble, Conjure Storm, Conductive Downpour) cost exactly what they did before.
- +2: an akata Strike at a target inside its own zone has +2 circumstance, outside the zone or against an ally's zone none; the toggle is off again afterwards even when the roll throws; the effect and zone are gone at the end of the akata's next turn.
- Fungal Possession: offered after a Strike that killed a Medium or smaller target, not after a Large kill, a hit that did not kill, a miss, or a Stride in between; heals 3d4 (capped at max HP), places the creature on the corpse's cell with `teleport: true`, leaves the corpse record intact, changes no Speed or ability; a missing corpse token spends nothing.
- A changed description disables its entry; Restorative Familiar and Mu Spore's Grasping Tendrils are never offered; an unreviewed variant fails the audit test.

---

### Task 1: Log fields and predicates

**Files:**
- Modify: `scripts/creature-events.mjs` (#1688: Strike events gain `killed` and `targetSize`; `lastActionWas` accepts `killed: true`, `targetSizeAtMost`), `scripts/dungeon-combat.mjs` (the funnel computes the two fields for each Strike record), `scripts/npc-prose-abilities.mjs` (`proseRequirementHolds` gains `grabbedCountAtMost:<n>`)
- Test: `tests/creature-events.test.mjs` (extend), `tests/npc-prose-abilities-requirements.test.mjs` (new or the existing prose requirement test file)

**Interfaces:**
- Produces: `sizeAtMost(size, limit): boolean` (pure, exported from `creature-events.mjs`; unknown size is false); Strike event `{ ..., killed: boolean, targetSize: string | null }`; `grabbedCountOf(combat, combatantId): number` (in `dungeon-combat.mjs`, from the grab records) and the prose requirement `grabbedCountAtMost:<n>` true when that count is at most n.

- [x] **Step 1: Write failing tests:** `sizeAtMost` for every size pair and an unknown size; `lastActionWas` with `killed` and `targetSizeAtMost` for a killing and non-killing Strike and Tiny/Medium/Large targets; the funnel records `killed: true` when the target is defeated after the Strike; `grabbedCountAtMost:1` with 0, 1 and 2 grabbed creatures.
- [x] **Step 2: Run** `npx vitest run tests/creature-events.test.mjs tests/npc-prose-abilities-requirements.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the fields, the helper and the requirement.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `#1702: killed and size history fields, grabbed-count requirement`.

### Task 2: Enemy-only terrain and the cone zone shape

**Files:**
- Modify: `scripts/terrain-region-behavior.mjs` (schema `enemyOnlyOfTokenId`), `scripts/terrain.mjs` (`terrainAt` zone record), `scripts/terrain-modes.mjs` (`buildCellCost` option `isEnemyOf`), `scripts/prose-zones.mjs` (`buildZoneRegionData` `shape: "cone"`, `facingRad`, `enemyOnly`; `conePolygonPx`, `bestConeFacing`, `pointInPolygon`), `scripts/dungeon-combat.mjs` (`buildMoverCellCost` supplies `isEnemyOf`)
- Test: `tests/terrain-modes-enemy-only.test.mjs` (new), `tests/prose-zones-cone.test.mjs` (new); the existing terrain and prose-zone tests stay green

**Interfaces:**
- Produces: `conePolygonPx(...) : { x, y }[]`, `bestConeFacing(origin, opponentPoints, lengthFeet): number` (radians, one of eight), `pointInPolygon(point, points): boolean`; a zone created with `enemyOnly` stores `enemyOnlyOfTokenId: sourceTokenId`; `buildCellCost(ctx, mode, actor, elevation, { tokenId, footprint, isEnemyOf })` skips a zone whose `enemyOnlyOfTokenId` is set when `isEnemyOf` is supplied and returns false for it (and applies it to everyone when `isEnemyOf` is absent).

- [x] **Step 1: Write failing tests:** the Review Focus terrain cases with a stub `isEnemyOf` (enemy pays, ally and source do not, no `isEnemyOf` applies to all, an existing zone without the field unchanged, `levels` ignored for a flyer); a cone's polygon contains points in front within 15 ft and excludes points behind and beyond; `bestConeFacing` picks the direction covering most opponents and breaks ties deterministically; `pointInPolygon` edge cases; `buildZoneRegionData` with `shape: "cone"` yields a polygon shape and the `enemyOnlyOfTokenId` in the terrain flag.
- [x] **Step 2: Run** `npx vitest run tests/terrain-modes-enemy-only.test.mjs tests/prose-zones-cone.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** it.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/terrain*.test.mjs tests/prose-zones*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1702: enemy-only terrain zones and cone zone shape`.

### Task 3: Grasping Tendrils entry, effect and the +2

**Files:**
- Modify: `data/npc-prose-abilities.json` (entries), `scripts/npc-prose-execute.mjs` (`createZone` step passes `shape: "cone"` and the facing from `bestConeFacing`; a `selfEffect` step if none exists; recast removes the earlier zone of the same source and item first), `scripts/dungeon-combat.mjs` (`withZoneTargetToggle` at the Strike wrapper call site)
- Test: `tests/npc-prose-grasping-tendrils.test.mjs` (new), `tests/npc-prose-table.test.mjs` (existing stays green), `tests/fixtures/` slice additions for the two akata items

**Interfaces:**
- Consumes: Tasks 1 and 2; #1762's `levels`.
- Produces: the entries `grasping-tendrils|busoborn-akata` (and `|shrewd-busoborn-akata` if its text differs), `cost: 2`, `requirements: ["grabbedCountAtMost:1"]`, steps `[createZone (cone, 15 ft, until end of next turn, levels { land: 1, climb: 1 }, enemyOnly), selfEffect (module-grasping-tendrils)]`; `withZoneTargetToggle(combat, combatant, target, run): Promise<result>`.

- [x] **Step 1: Write failing tests:** each real akata item matches exactly its entry and a one-word change does not (the table's own audit); offered only at 0 or 1 grabbed; executing creates one cone zone and the effect, a second execution leaves one of each; the `+2` is toggled on exactly for a target inside the zone, off afterwards even when the run throws, and absent for a target outside or in another creature's zone; the zone and effect are removed at the end of the next turn, on the akata's defeat and at combat end.
- [x] **Step 2: Run** `npx vitest run tests/npc-prose-grasping-tendrils.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the entries (read each item text from the installed packs for both creatures), the step support and the wrapper.
- [x] **Step 4: Run** the same command plus `npx vitest run tests/npc-prose*.test.mjs tests/dungeon-combat-npc-strike*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit** `#1702: Grasping Tendrils`.

### Task 4: Fungal Possession

**Files:**
- Create: `scripts/npc-fungal-possession.mjs`, `data/npc-fungal-possession.json`, `data/schema/npc-fungal-possession.schema.json` (shape of `data/schema/npc-swallow-whole.schema.json`), `tests/fixtures/npc-fungal-possession-slice.json`
- Modify: `scripts/dungeon-combat.mjs` (`possessionCandidate(combat, combatant, item)` in `computeNpcSelfEntries` before `parseSelfAbility`; `applyNpcFungalPossession` and the `executeNpcSelfCandidate` branch), `tools/npc-self-audit.mjs` (`PARSERS` gains `fungalPossession`)
- Test: `tests/npc-fungal-possession.test.mjs` (new), `tests/dungeon-combat-fungal-possession.test.mjs` (new)

**Interfaces:**
- Produces: `validatePossessionTable(raw)`, `matchPossessionEntry(entries, item)`, `loadPossessionTable()`, `getPossessionTable()`, `setPossessionTable(entries)` (shape of `scripts/npc-swallow.mjs`); entry `{ key, name, descriptionHash, cost: 2, requirements: [lastActionWas], healFormula: "3d4", reviewer, fixture }`; `possessionCandidate(...) : { entry, corpseTokenId } | null`; `applyNpcFungalPossession(combat, combatant, item, entry, candidate): { performed, healed, text, tone }` (re-resolves the history and the corpse token, heals through `applyNpcSelfHeal` with `{ params: { formula: "3d4" } }`, places the token with `teleport: true` on the corpse's cell, posts the usage card).

- [ ] **Step 1: Write failing tests:** the item matches its entry by hash and a one-word change does not; the heal formula equals the item's `@Damage`; the offer cases from the Review Focus (Medium kill yes, Large kill no, no kill no, not the last action no); execution heals (capped), places the token on the corpse cell with `teleport: true`, leaves the corpse record and the creature's Speeds untouched; a missing corpse token returns `{ performed: false }` with nothing spent.
- [ ] **Step 2: Run** `npx vitest run tests/npc-fungal-possession.test.mjs tests/dungeon-combat-fungal-possession.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the table (read the real Cythnophorian item from the installed pack into the slice), the module and the wiring.
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/dungeon-combat-npc-self-vocabulary.test.mjs tests/dungeon-combat-npc-self-execution.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `#1702: Fungal Possession`.

### Task 5: Audit, architecture and release

**Files:**
- Modify: `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: the three built rows leave #1702; Restorative Familiar (2 rows) and Mu Spore's Grasping Tendrils become `neverOffered` with their reasons), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `docs/architecture.md`, `module.json`
- Test: `tests/npc-self-audit.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

- [ ] **Step 1: Write failing tests:** the built rows classify `handledElsewhere`; the left-out ones keep their reasons.
- [ ] **Step 2: Run** `npx vitest run tests/npc-self-audit.test.mjs tests/npc-self-parse-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the audit edits; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and review the diff (only these rows move). Run the `update-architecture-docs` skill (new `scripts/npc-fungal-possession.mjs` and the new import edges in `prose-zones.mjs`, `terrain-modes.mjs`). Fetch `origin/main` and bump `module.json` past the highest version there. Comment on #1403 pointing at Mu Spore's Grasping Tendrils, and on #1702 listing the left-out abilities.
- [ ] **Step 4: Run** the full suite once: `npx vitest run`. Expected: PASS (later rebases run only the targeted tests above).
- [ ] **Step 5: Commit** `#1702: audit rows, architecture doc and version bump`. Open the PR with "Refs #1702, stays open"; after merge the ticket moves to `verification` for a live playtest of an akata's tendril cone with a party member walking through it.
