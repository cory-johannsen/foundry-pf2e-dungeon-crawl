# Giant Ant Army: Grasping Mandibles and Overwhelm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Giant Ant Army can use Grasping Mandibles (grapple up to its remaining segments of the creatures that failed its Mandible Frenzy save, or extend one held creature's grab to the end of its next turn) and Overwhelm (Restrain a Large or larger Grabbed creature, which then takes 2d6 piercing and Giant Ant Venom exposure at the start of its turns).

**Architecture:** Reviewed rows pinned by name and description hash (`data/npc-carry-abilities.json` for the grab-record abilities, a new `giant-ant-venom` row in `data/npc-afflictions.json`), segment reading from HP against the Troop Defenses text, a shared Mandible-Frenzy-failures turn-state record (contract with #2230), executors in `scripts/dungeon-combat.mjs` built on #1865's list-of-targets store (`recordGrab`, `grabEntriesOf`, `currentGrabTargets`, `releaseGrab`), and an Overwhelm turn-start rider keyed on the grab record, hooked like #979 Erosion Aura (`applyErosionAuraTurnStart`).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-giant-ant-army-grapple-design.md`; builds on #1865 (`docs/superpowers/plans/2026-12-12-multi-target-grab-and-army-haul-away.md`), `scripts/afflictions.mjs`, #979. Pairs with #2230 (Mandible Frenzy).

## Global Constraints

- Source: `packs/battlecry-bestiary/giant-ant-army.json` (one stat block, level 7, Gargantuan troop, HP 120 with `hp.details` "(4 segments); Thresholds 80 (3 segments), 40 (2 segments)"). Description hashes (`descriptionHash` of 8.7.2 text, computed by the planner): Grasping Mandibles `0ce8421f94940e` (1 action), Overwhelm `0eb0377c2fe73f` (2 actions), Troop Defenses `0b86c51adabafa`, Mandible Frenzy `112dcb2de30053`, Haul Away `0399504f47c252`. Costs are read through `system.actions.value` (1 and 2), never hard-coded. A changed text disables its row.
- Segments: read from `troopSegments(actor)` (`scripts/troop-segments.mjs`, #2231's plan `docs/superpowers/plans/2026-12-13-troop-segments.md`), which reads the pf2e system's own derived `system.attributes.hp.thresholds` (4 above 80, 3 at or below 80, 2 at or below 40 for HP 120; the system counts the lower segment at exactly the threshold, matching this text's "at or below") and falls back to the pinned Troop Defenses text parse when the system array is null. `troopSegments` returns null for an unreadable troop: both abilities are then not offered and the audit names the reason. A defeated army (0 HP) does nothing. If #2231 has not landed when this is implemented, Task 1 creates `scripts/troop-segments.mjs` with exactly the `troopSegments`/`troopThresholds`/`parseTroopDefensesText` interface of #2231's Task 1 and #2231 then imports it unchanged.
- Grasping Mandibles requirement: the army's last Mandible Frenzy had at least one creature fail its save (grapple mode), OR the army has at least one creature Grabbed or Restrained in its record (extend mode); neither: not offered. Costs 1 action.
- Mandible Frenzy failures record (**contract with #2230**): a small module `scripts/mandible-frenzy-record.mjs` exporting `recordMandibleFrenzyFailures(combat, combatantId, targetIds)` and `mandibleFrenzyFailures(combat, combatantId) => string[]`, stored as a combat flag `pf2e-dungeon-crawl.mandibleFrenzy` `{ [combatantId]: { round, turn, failedIds } }`; the record is valid only on the same turn as the Frenzy and only while it is the army's last action (`getAgentTurnState(...).lastAction` names Mandible Frenzy). #2230's plan owns the writer: whichever plan lands first creates the module, and the other imports it. Until a writer exists the grapple mode is not offered and the extend mode still is.
- Grapple mode: one Athletics check (`rollSkillAgainstDc(actor, "athletics", dc)` per target; the army's `skills.athletics`) compared to the Fortitude DC (`target.actor.saves.fortitude.dc.value`) of **each** creature that failed the Frenzy save, up to `troopSegments` creatures (the lowest Fortitude DC first, then id, a deterministic order); each success (success or critical success) increases the target's Grabbed (`increaseCondition("grabbed")`, a creature already Grabbed or Restrained keeps it) and `recordGrab(combat, army, target, { limb: null, single: false })`; a critical failure adds nothing extra. The usage card posts first.
- Extend mode: the model picks one creature in `currentGrabTargets(combat, army)`; its entry gets `expiresOnGrabberTurn: true` with `round` set to the current round so `releaseExpiredGrab` (`npc-move-trailing.mjs`, `(e.round ?? 0) < combat.round`) releases it after the army's next turn, via a `recordGrab` re-record with `expiresOnGrabberTurn: true`; no roll. The vocabulary offers one entry per held creature.
- Overwhelm: offered when the army holds a creature that is Grabbed, Large or larger (`sizeRank(actorSizeOf(actor)) >= sizeRank("large")`, `scripts/area-move.mjs`) and not already Restrained by the army; effect: `increaseCondition("restrained")` on it with the Grabbed entry kept, the record marked `overwhelmed: true` with the `round` and the army's turn index, lasting until the start of the army's next turn (cleared when the army's turn starts, restoring Grabbed: `decreaseCondition("restrained")` only if the module applied it) or until it Escapes (`clearGrab` through the existing Escape path). Costs 2.
- Overwhelm sting: at the start of the turn of a creature the army holds `overwhelmed`, the creature automatically takes 2d6 piercing (no save) and is exposed to Giant Ant Venom through the module's affliction path (`afflictionDeps(combat)` / `createMarker`/`rollAfflictionSave` with a new `data/npc-afflictions.json` entry: name "Giant Ant Venom", slug `giant-ant-venom`, traits `["poison"]`, level 7, save Fortitude DC 24, maximum duration 6 rounds, stage 1 2d8 poison and Enfeebled 1, stage 2 3d6 poison and Enfeebled 2, stage 3 2d10 poison and Enfeebled 3, each stage 1 round; the entry copies the unit conventions of the existing "Jungle Drake Venom" row and is pinned by the Giant Ant Venom item hash computed by the worker). Once per creature per turn start (a combat flag stamp `${round}:${turn}:${creatureId}`), GM client only, never throwing; hooked from the same place as `applyErosionAuraTurnStart`.
- Cleanup: Escape, defeat of the army or the creature, and release clear the entries through `clearGrab`/`releaseGrab`/`settleCarry`; Haul Away is unchanged.
- Left out: troop segment loss visuals and the other troop rules.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2229, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's #1865 readers. Task 3 Step 1 is the worker's read-only live confirmation.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the army's HP | `system.attributes.hp {value, max, details}` | derived Numbers on the prepared NPC; `details` a String; troop segments are text only |
| the items | `type: "action"`, `actionType.value: "action"`, `actions.value` 1 and 2; Troop Defenses passive | prepared action items in `actor.itemTypes.action`; `descriptionHash(item.system.description.value)` pins them |
| grab record | n/a | combat flag, per grabber `{ targets: [ { targetId, targetActorUuid, limb, round, escapeDc?, expiresOnGrabberTurn?, carry?, overwhelmed? } ] }` (an **Array** under `targets`); the old flat form reads as one target; read through `grabEntriesOf`/`currentGrabTargets` |
| Fortitude DC | n/a | `target.actor.saves.fortitude.dc.value` Number (derived) |
| creature size | `system.traits.size.value` string (`"lrg"`) | `actorSizeOf(actor)` and `sizeRank` from `area-move.mjs` |
| Mandible Frenzy failures | n/a | the new combat flag above; `lastAction` on `getAgentTurnState` (`{ slug/name, ... }`, to be confirmed live) |
| the affliction table | `data/npc-afflictions.json` an **Array** of entries `{ name, slug, traits, level, save, maxDuration, stages: [{ conditions, damage, duration, text }] }` | loaded by `loadAfflictionTableCached`; a marker on the target found by `findAfflictions(actor)` |
| conditions | n/a | condition items; `actor.increaseCondition`/`decreaseCondition` |

Type branches: segments 4/3/2 at the three HP bands and unreadable text; grapple mode vs extend mode vs neither; Large vs Medium vs Gargantuan captive; Grabbed vs Restrained vs unheld; the list-form record and the old flat form; a success, failure and critical failure Athletics check. Each is in the tests, with the list-form and the flat-form record side by side.

## Review Focus

- With no Mandible Frenzy failure and no held creature the ability is not offered (Task 2).
- The grapple count never exceeds remaining segments, and each creature is checked against its own Fortitude DC (Task 2).
- Extend mode rolls nothing and the entry is released after the army's next turn, not this one (Task 2).
- A Medium Grabbed creature is never Overwhelmed; a Large one is Restrained until the army's next turn start (Task 3).
- The sting and venom apply once per turn start, stop on Escape, release or defeat, and never double with Erosion Aura's stamp (Task 3).

## Planner findings

- **The module has no Mandible Frenzy handling today** (no match in `scripts/` or `data/`): #2230 builds it, so the failures record is a shared contract and #2229's grapple mode is not offered until it exists. The dispatcher should serialize #2230 before #2229 (or let one create `mandible-frenzy-record.mjs`).
- **`releaseExpiredGrab` already handles `expiresOnGrabberTurn` entries** ("`(e.round ?? 0) < (combat.round ?? 0)`", per-entry in #1865), so Extend mode is a re-record with the flag, no new expiry code.
- **No affliction row for Giant Ant Venom exists** (the file holds three entries); Task 3 adds it with the Jungle Drake Venom row as the unit reference.
- **Mandible Frenzy's template is `@Check[reflex|dc:22|basic|options:area-effect]`**, so "failed their save" means failure or critical failure on that Reflex save; #2230 records exactly those.
- **The pack Grasping Mandibles text says "If used after Grasping Mandibles"** (a typo for Mandible Frenzy in the 8.7.2 text); the gate follows the Requirements sentence ("last action was a Mandible Frenzy") and the plan pins the drifted-text hash, so a fixed upstream text disables the row until re-reviewed.

---

### Task 1: Segments and the failures record

**Files:**
- Create: `scripts/mandible-frenzy-record.mjs` (unless #2230 created it), `scripts/troop-segments.mjs` (only if #2231 has not landed)
- Modify: `data/npc-carry-abilities.json` (rows)
- Test: `tests/troop-segments.test.mjs` (only with that module), `tests/mandible-frenzy-record.test.mjs` (new), `tests/npc-carry.test.mjs`

**Interfaces:**
- Produces: `troopSegments` is consumed from #2231's module (created here only if it has not landed); `recordMandibleFrenzyFailures`/`mandibleFrenzyFailures` as above; rows for Grasping Mandibles and Overwhelm (shape per Task 2/3) that validate in `validateCarryTable`.

- [x] **Step 1: Write the failing tests:** `parseTroopThresholds` reads the pinned text to `{ segments: 4, thresholds: [{ hp: 80, segments: 3 }, { hp: 40, segments: 2 }] }`; unreadable or hash-drifted text gives null; `troopSegments` is 4 at 120 and 81, 3 at 80 and 41, 2 at 40 and 1, null when unreadable; the failures record round-trips, is empty on another turn and another combatant, ignores malformed flag data, and is not valid unless the last action was a Mandible Frenzy; the table validates with the two rows and a drifted hash disables them.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/troop-segments.test.mjs tests/mandible-frenzy-record.test.mjs tests/npc-carry.test.mjs` FAIL.
- [x] **Step 3: Implement.** If #2230's plan has already created `mandible-frenzy-record.mjs`, import it instead of creating it.
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2229): troop segments and the Mandible Frenzy failures record`.

---

### Task 2: Grasping Mandibles

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`grapplingMandiblesEntries`, `executeGraspingMandibles`, the vocabulary and the executor dispatch), `scripts/agent-candidates.mjs` (vocabulary kind)
- Test: `tests/dungeon-combat-giant-ant-army.test.mjs` (new)

**Interfaces:**
- Produces: `graspingMandiblesOptions(combat, combatant, item) => [{ mode: "grapple" | "extend", targetIds, ... }]`; `executeGraspingMandibles(combat, combatant, item, candidate) => Promise<{ performed, attacks: 0, results, gmNote }>`.

- [x] **Step 1: Write the failing tests:** not offered with no failures record and no held creature, or with unreadable segments; grapple mode offered after a recorded Frenzy failure; the check count is `min(failed creatures, segments)` (4 failing at 3 segments rolls 3, the lowest Fortitude DC first), each against its own `saves.fortitude.dc.value`; a success adds a Grabbed condition and a record entry (list form, `single: false`); a failure adds nothing; a creature already Grabbed keeps one condition; extend mode offers one entry per held creature, rolls nothing, sets `expiresOnGrabberTurn` with the current round and the entry is released by `releaseExpiredGrab` on the army's following turn; the usage card posts first; cost from `system.actions.value`. Fixtures: list-form and flat-form records, a live-shaped combatant (derived DC, TokenDocument).
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2229): Grasping Mandibles`.

---

### Task 3: Overwhelm, the sting, venom, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`overwhelmOptions`, `executeOverwhelm`, `applyOverwhelmTurnStart` hooked beside `applyErosionAuraTurnStart`), `data/npc-afflictions.json` (Giant Ant Venom), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-giant-ant-army.test.mjs`, `tests/afflictions.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `executeOverwhelm(combat, combatant, item, candidate)`; `applyOverwhelmTurnStart(combat)` (GM only, once per creature per turn start by stamp, never throws); the `giant-ant-venom` affliction entry.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print the Giant Ant Army's `system.attributes.hp.details`, one army's `getAgentTurnState(...).lastAction` after a Mandible Frenzy (when #2230 is live), the existing Jungle Drake Venom row's duration units, and a Large creature's `actorSizeOf`. Record on the ticket.
- [x] **Step 2: Write the failing tests:** Overwhelm is offered only for a Grabbed Large-or-larger held creature (Medium excluded, an already Restrained one excluded), costs 2, and Restrains it with the record marked `overwhelmed`; at the army's next turn start the Restrained condition the module applied is removed and Grabbed stays; at the start of the held creature's turn it takes 2d6 piercing once (a second call with the same stamp does nothing) and is exposed to Giant Ant Venom (the marker exists with the table row's save DC 24); Escape, release and defeat of either side end the sting; a non-GM client does nothing; one failing victim does not stop others; the affliction row validates against `tests/afflictions.test.mjs`'s schema checks and the hash pin disables it on drift. Fixtures carry the live shapes above.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement,** then run `update-architecture-docs` (a new file `mandible-frenzy-record.mjs` (and `troop-segments.mjs` if created here) are new import edges; record them in `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-carry.test.mjs tests/troop-segments.test.mjs tests/mandible-frenzy-record.test.mjs tests/dungeon-combat-giant-ant-army.test.mjs tests/afflictions.test.mjs` plus the #1865 grab-store tests (name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2229): Overwhelm and Giant Ant Venom (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2229, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one or two new modules (`mandible-frenzy-record.mjs`, possibly `troop-segments.mjs`) and their import edges; Task 3 updates `docs/architecture.md` through `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** after a Mandible Frenzy that a creature failed, the army uses Grasping Mandibles and grapples up to its remaining segments; the cap follows HP (3 segments at or below 80 HP, 2 at or below 40); Extend keeps a grab through the army's next turn; Overwhelm Restrains a Large creature and it takes 2d6 and the venom at the start of its turn until it Escapes.
- **Owner-review points:** (1) thresholds come from stat-block text, so another troop needs its own row; (2) the Mandible Frenzy failures record is new turn state and is written by #2230, so Grasping Mandibles' grapple mode waits for it; (3) the 8.7.2 Grasping Mandibles text says "after Grasping Mandibles" (a typo), and the gate follows its Requirements sentence.

## Amendment (#2231's findings)

- pf2e 8.7.2 already derives `system.attributes.hp.thresholds` for troops and spawns segment tokens; this plan's own text parse is now the fallback inside `troopSegments`, not the primary reader. The segment bands are unchanged (4, 3, 2).
- The system's comparison counts the lower segment at exactly the threshold (80 HP gives 3 segments), so "at or below" is the live behaviour.

## Amendment (implementation, #2229)

- **Not performed:** Task 3 Step 1 (the live read-only gate) and Step 5 (version bump, full suite; versions are assigned at merge by the assign-version job, #2386, and CI runs the full suite). Step 6's PR was left to the dispatcher.
- **Task 1 reshaped:** `troop-segments.mjs` (#2231) and `mandible-frenzy-record.mjs` (#2230) had already merged, so Task 1 became the reviewed table: `data/npc-army-grab-abilities.json` (+ schema, `scripts/npc-army-grab-table.mjs`), not rows in `npc-carry-abilities.json` (a row there would make the creature carry its captive on a move). The failures-record tests are #2230's.
- **New code is not in `dungeon-combat.mjs`** (#2388): `scripts/giant-ant-army.mjs` holds the offer, the executors and the turn-start hook behind a deps bag; the core only gets the import, two dispatch lines, `armyDeps()` and `applyOverwhelmTurnStart` (called from `module.mjs` beside Erosion Aura's hook).
- **One Athletics check, not one per target:** RAW "attempt an Athletics check ... comparing the result to the Fortitude DC of each creature", with the Grapple's multiple attack penalty; the Grapple degrees apply per creature (critical success Restrained, success Grabbed, failure ends a hold the army already had).
- **"Last action was a Mandible Frenzy"** is read from the creature event log (`lastActionWas`, name Mandible Frenzy), not from `getAgentTurnState().lastAction` (which holds only an action type).
- **Extend mode is OFF** (owner decision needed): the module's grabs have no end-of-next-turn timer, so there is nothing to extend, and the plan's mechanism (`expiresOnGrabberTurn` with the current round) would instead release the grab at the START of the army's next turn.
- **The Overwhelm pin** is its own combat flag `antArmyOverwhelm` (`{ [armyId]: { [targetId]: { round, turn, conditionId } } }`), not a field of the grab record, so the grab store is unchanged; the stamp flag is `antArmyOverwhelmLast`.

