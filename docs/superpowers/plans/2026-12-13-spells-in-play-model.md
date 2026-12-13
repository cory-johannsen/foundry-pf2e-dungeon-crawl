# A Model of Spells in Play and Who Controls Them Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One scene-held record per spell in play (who controls it, whether it is sustained, how long it may last), a single `transferControl` entry point, and a per-turn Sustain for an AI controller so a spell it does not sustain ends.

**Architecture:** A new store module `scripts/spells-in-play.mjs` (pure over a scene flag `spellsInPlay`, no import of `fire-sources.mjs`) holds the record and `transferControl`; `fire-sources.mjs` imports it and `fireControllerOf`/`setFireController`/`clearFireController` keep their signatures and read the record. A second module `scripts/spells-in-play-turn.mjs` (imports `fire-sources.mjs`, `sustained-effects.mjs`) offers the AI's Sustain and lapses unsustained spells. The sweep runs from the same `updateCombat` hook as `sweepSustainedEffects` (`scripts/module.mjs` ~1392).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-spells-in-play-model-design.md` (#2346); builds on #1978 (`docs/superpowers/plans/2026-12-12-manipulate-flames.md`), #1102 and #1078.

## Global Constraints

- The record, keyed by source id (`region:<id>` or `spell:<id>`, the ids `fireSourcesOnScene` already uses), on the scene flag `flags.pf2e-dungeon-crawl.spellsInPlay`: `{ sourceId, regionId | null, name, rank | null, controllerTokenId, controllerActorUuid, sustained: boolean, maxRounds: number | null, beganRound, sustainedRound, until: { round, turn } | null, takenFromEnemy: boolean, since }`. Created lazily: on `transferControl` and on `recordForRegion` (a lookup of a spell Region), never for every Region up front.
- `sustained` and `maxRounds` come from the spell item's `system.duration` (resolved through the Region origin's `uuid`, as `resolveSpellOrigin` does), never typed: `parseSpellDuration(duration) => { sustained: boolean, maxRounds: number | null }` reads `duration.sustained` (boolean) and the `duration.value` text ("1 minute", "sustained up to 1 minute", "10 minutes", "1 round"); 1 round = 6 s, 1 minute = 10 rounds, 1 hour = 600 rounds, other text (e.g. "until the next daily preparations") = `maxRounds: null`.
- `transferControl(scene, sourceId, newController: { tokenId, actorUuid }, { round, until, takenFromEnemy }) => Promise<record>`: the original caster loses control (the record's controller is replaced), the record is marked sustained for the current round (`sustainedRound = round`) and `until = until` (the end of the new controller's next turn, `endOfTargetsNextTurn(combat, controllerCombatantId)`).
- `fireControllerOf(scene, sourceId)` still returns `{ controllerTokenId, controllerActorUuid, since }` or `null`; `setFireController(scene, sourceId, record)` and `clearFireController(scene, sourceId)` keep their signatures. Existing worlds' `fireControllers` flag is read as a fallback until a record exists (no migration write).
- Each turn: an AI controller (`combatant.getFlag(MODULE_ID, "agentControlled") === true`) of a record with `sustained: true` is offered one 1-action Sustain candidate `{ type: "sustain", id: "sustain:spell:<sourceId>", cost: 1, spellSourceId, abilitySlug: "spell:<sourceId>", ... }` through `withSustainCandidates`, only when the spell is worth keeping (an opponent of the controller is in its area or within 1 square of it, or `takenFromEnemy`). Taking it sets `sustainedRound` and moves `until` to `endOfTargetsNextTurn`. Reaching `until` unsustained ends the spell: `extinguish(scene, source)` for a fire source, `scene.deleteEmbeddedDocuments("Region", [regionId])` for another Region. A controller that is dead (`sustainedAlive` false) or gone ends it at once (`lapseReason` `"sourceLost"`).
- A record whose controller is a player character (`agentControlled` false) never lapses automatically. A spell that is not `sustained` is untouched. A record whose `maxRounds` is reached ends.
- Left out: moving or reshaping a controlled spell, and any per-spell use of control.
- Foundry 14 only. `scripts/` change: world reload, no restart. Agents do not bump `module.json` (#2386's `assign-version` job runs at merge). This plan PR is docs-only. "Refs #2346, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| spell duration | `system.duration { value: "...", sustained: boolean }` (the system's own migration builds exactly this, `pf2e.mjs` ~10159: `sustained` from `i.sustained.value` or `duration.value` containing "sustained") | the same object on the prepared spell item; `duration.value` is a string, `duration.sustained` a boolean; Task 1 Step 1 prints a Region's resolved spell |
| Region origin | n/a | `region.flags.pf2e.origin = { type: "spell", actor: <uuid>, uuid: <item uuid>, name, traits: [...], castRank, rollOptions: [...] }` (a plain Array of traits, read by `spellFireRegionSources`); `resolveSpellOrigin(region)` returns `{ name, rank, dc }` |
| scene flag | n/a | `scene.getFlag(MODULE_ID, "spellsInPlay")` a plain object keyed by source id; written with `scene.update({ "flags.<module>.spellsInPlay.<id>": record })` and removed with the `-=` path (a merge cannot delete a key; `clearFireController` is the model) |
| combatants | n/a | `combat.combatants` Collection (`Array.from`), `combatant.token.id`, `combatant.actor.uuid`, `combatant.getFlag(MODULE_ID, "agentControlled")` boolean; `combat.turns` Array, `combat.round`/`combat.turn` numbers |
| fire sources | n/a | `fireSourcesOnScene(scene)` plain objects with `id`, `kind`, `regionId?`, `cells?`, `lit`, `position`, `width`, `height` |

Type branches: Region vs registered spell fire vs a non-fire spell Region; sustained vs unsustained spell; AI vs player controller; controller dead, gone, or in play; duration texts ("1 minute", "sustained up to 1 minute", "1 round", daily); Collection vs Array combatants. Each is in the tests, with the live shapes beside plain ones.

## Review Focus

- A player-controlled record never lapses (Task 3), and an unsustained spell is never touched.
- An AI controller that Sustains keeps the spell; one that cannot be offered Sustain (no enemy near, not taken from one) lets it lapse at turn end (Task 3).
- A dead or removed controller ends the spell at once, once (Task 3).
- `fireControllerOf` returns the same shape from a record, from the legacy `fireControllers` flag and as `null` (Task 1).
- A Region that is gone or a controller token deleted does not throw (Task 3).

## Planner findings

- **The module has two clocks for "who is alive".** `sustainedAlive` (`combat-leaves-3.mjs`) is the existing test; the record reuses it and the existing `lapseReason({ until })` clock instead of a new one.
- **Fire sources only cover the fire trait.** `spellFireRegionSources` filters to `traits.includes("fire")`; the record covers any spell Region (the spec's "a spell Region PF2e places"), reading its extent from `region.testPoint` over the Region's bounds the way `spellFireRegionSources` does. A non-fire spell needs no counteract numbers, so only the fire half is wired to Manipulate Flames; the model is general.
- **No import cycle.** `fire-sources.mjs` imports the store (`spells-in-play.mjs`) which imports nothing from it; the turn module imports both `fire-sources.mjs` and `sustained-effects.mjs`.
- **Sustain is a `type: "sustain"` candidate** already dispatched at `dungeon-combat.mjs` ~16180 (`executeSustain`), which reads `readSustaining(actor)`; the spell Sustain adds one branch there keyed by `candidate.spellSourceId` (one call into the new module, nothing more in `dungeon-combat.mjs`, per CLAUDE.md).
- The spell-Region and fire-source live shapes were read from the module source, not queried live; Task 1 Step 1 is the worker's read-only live check.

---

### Task 1: The record and the controller functions

**Files:**
- Create: `scripts/spells-in-play.mjs` (`parseSpellDuration`, `readRecords`, `recordOf`, `recordFromRegion(scene, region)`, `writeRecord`, `dropRecord`, `transferControl`)
- Modify: `scripts/fire-sources.mjs` (`fireControllerOf`/`setFireController`/`clearFireController` read and write through the store, legacy flag fallback)
- Test: `tests/spells-in-play.test.mjs` (new), `tests/fire-sources.test.mjs` (neighbour; `ls tests | grep -i fire-source`)

**Interfaces:**
- Produces: the functions above (`recordFromRegion` returns the existing record or creates one from the Region's origin and the resolved spell item, with the caster as first controller, and writes it); `transferControl(scene, sourceId, newController, opts)` as in Global Constraints; `dropRecord(scene, sourceId)` via the `-=` path.

- [ ] **Step 1 (live gate, worker, read-only):** with a placed spell Region on a scratch scene print `region.flags.pf2e.origin`, the resolved spell item's `system.duration`, and `scene.getFlag("pf2e-dungeon-crawl", "spellsInPlay")`; record on the ticket.
- [ ] **Step 2: Write the failing tests.** `parseSpellDuration`: `{ value: "1 minute", sustained: false }` -> not sustained, 10 rounds; `{ value: "sustained up to 1 minute", sustained: true }` -> sustained, 10; "1 round" -> 1; "10 minutes" -> 100; "until the next daily preparations" and an empty string -> `maxRounds: null`; `recordFromRegion` builds the record from a plain origin and a Region-shaped one (`testPoint`, Collection `regions`), with the caster as controller and no write for a non-spell Region; `transferControl` replaces the controller, sets `sustainedRound` and `until`, keeps `beganRound`, and records `takenFromEnemy`; `dropRecord` removes only that key; `fireControllerOf` reads a record, the legacy flag and `null`; `setFireController`/`clearFireController` keep working with their old arguments. Run `npx vitest run tests/spells-in-play.test.mjs`: FAIL.
- [ ] **Step 3: Implement** the store and the three facades (the `-=` path as `clearFireController` does; every write best-effort and never throws into the caller).
- [ ] **Step 4: Run to verify they pass:** `npx vitest run tests/spells-in-play.test.mjs` and the fire-sources and Manipulate Flames neighbours (`ls tests | grep -i "fire-source\|manipulate\|counteract-fire"`). PASS.
- [ ] **Step 5: Commit** `feat(#2346): the spell-in-play record and the controller functions`.

---

### Task 2: Taking control

**Files:**
- Modify: `scripts/npc-prose-execute.mjs` (the `counteractFire` control path, ~236-250: call the record's `transferControl` through a dep instead of writing the flag directly), `scripts/combat-leaves-4.mjs` (~4706 deps: `transferControl` bound to `endOfTargetsNextTurn`)
- Test: `tests/npc-prose-manipulate-flames.test.mjs` (the #1978 tests, extend; `ls tests | grep -i manipulate`)

**Interfaces:**
- Consumes: Task 1 (`transferControl`, `recordFromRegion`).
- Produces: `deps.transferControl(combat, source, combatant, { takenFromEnemy })` (the dependency the prose op calls); the legacy `setFireController` dep stays so older tests keep passing.

- [ ] **Step 1: Write the failing tests:** taking control of a fire Region writes a record (controller token and actor uuid, `sustainedRound = combat.round`, `until` the end of the controller's next turn, `takenFromEnemy` true when the previous controller was an opponent); the original caster is no longer the controller; the GM whisper still names the dragon; a fire nobody owned records `takenFromEnemy: false`; a failed write yields the existing "note it by hand" path. Run: FAIL.
- [ ] **Step 2: Implement** the dependency and the call.
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-prose-manipulate-flames.test.mjs tests/spells-in-play.test.mjs`. PASS.
- [ ] **Step 4: Commit** `feat(#2346): Manipulate Flames takes control through the record`.

---

### Task 3: The per-turn Sustain, the lapse, architecture and the audit

**Files:**
- Create: `scripts/spells-in-play-turn.mjs` (`spellWorthKeeping(record, combat, controller)`, `withSpellSustainCandidates(list, combat, combatant, actionsRemaining)`, `executeSpellSustain(combat, combatant, candidate)`, `sweepSpellsInPlay(combat)`)
- Modify: `scripts/combat-leaves-3.mjs` (`withSustainCandidates`: append the spell candidates), `scripts/dungeon-combat.mjs` (the `sustain` branch ~16180: one call for a `spellSourceId` candidate), `scripts/module.mjs` (~1392: call `sweepSpellsInPlay(combat)` after `sweepSustainedEffects`), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/spells-in-play-turn.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1-2, `lapseReason`, `sustainedAlive`, `endOfTargetsNextTurn`, `extinguish`.
- Produces: `withSpellSustainCandidates(list, combat, combatant, actionsRemaining) => list` (inserts before `endTurn`, never throws); `executeSpellSustain(...) => { performed, text, tone }`; `sweepSpellsInPlay(combat) => Promise<void>` (active GM only, never throws: ends the unsustained spells of an AI controller whose `until` passed, ends those of a dead or gone controller at once, ends a spell past `maxRounds`, and leaves player-controlled and unsustained records alone; posts a GM note naming the spell, the controller and why).

- [ ] **Step 1: Write the failing tests.** The candidate is offered to an AI controller of a sustained record with an opponent in the area (and one within 1 square), or with `takenFromEnemy`, and not otherwise, not with 0 actions left, not to a player-controlled record, not for an unsustained spell; executing it sets `sustainedRound` and moves `until`; the sweep: at `until` unsustained the fire Region is removed through `extinguish` (and a non-fire Region through `deleteEmbeddedDocuments`), sustained again it is kept, a dead controller ends it at once and only once, a player-controlled record is never ended, a record past `maxRounds` ends, a missing Region or token does not throw, and the GM note says which. Fixtures carry the live Region origin and spell duration shapes and Collection combatants beside plain ones. Run `npx vitest run tests/spells-in-play-turn.test.mjs`: FAIL.
- [ ] **Step 2: Implement** the module and the three one-line wirings.
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/spells-in-play-turn.test.mjs tests/spells-in-play.test.mjs tests/npc-prose-manipulate-flames.test.mjs` plus the sustain neighbours (`ls tests | grep -i "sustain"`). PASS; one full run of the touched files before the PR.
- [ ] **Step 4: Refresh `docs/architecture.md`** (two new `scripts/` files and the new imports) with `update-architecture-docs`. Do not hand-bump `module.json`.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** a Red Dragon takes control of a fire Region with Manipulate Flames; on its next turn it is offered Sustain with an enemy near; not sustaining ends the fire at its turn end; a player-controlled record is untouched; record on the ticket.
- [ ] **Step 6: Commit** `feat(#2346): sustain or lose a controlled spell`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2346, stays open").

---

## Gate

- **Architecture impact:** two new `scripts/` files and the `fire-sources.mjs` import of the store; Task 3 Step 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** take control of a fire with a Red Dragon: the record shows the dragon as controller, the original caster loses it; the dragon's AI turn offers Sustain when an enemy is near; skipping it ends the fire at turn end; a player-controlled spell is never ended; the controller dying ends the spell.
- **Owner-review points:** (1) a player-controlled record is never ended automatically (the spec's call, the module cannot see a player's Sustain); (2) the AI's "worth keeping" rule (an enemy in the area or within 1 square, or a fire taken from an enemy); (3) the record is general (any spell Region) while only Manipulate Flames takes control today.
