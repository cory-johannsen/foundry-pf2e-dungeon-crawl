# Entangling Rune Trigger Zone Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Entangling Rune (the four Rune Dragon rows) becomes `auto`: the dragon places a 1-minute trap Region in a 10-ft burst within 60 ft; the first creature other than the dragon that enters it or ends its turn in it rolls Reflex at the dragon's DC; success removes the rune, failure Immobilizes the creature for 1 minute or until it Escapes while the rune holds only that creature; a successful Escape, a success against the rune, expiry, or an adjacent creature's Interact removes the rune.

**Architecture:** A pure state machine `scripts/trigger-rune.mjs` (`decideTrigger`, `runeAdjacent`, state shape). A new Region behavior type `pf2e-dungeon-crawl.trigger` in `scripts/trigger-region-behavior.mjs` (registered beside `registerTerrainRegionBehavior` at init) that forwards Foundry's native `tokenEnter` and `tokenTurnEnd` events to an injected handler (no import of `dungeon-combat.mjs`). `scripts/prose-zones.mjs` (`createZone`, `buildZoneRegionData`) gains the trigger-behavior variant and a `persistsWithoutSource` flag that skips source-defeat/deletion removal. The save, hold, Escape and card live in `scripts/trigger-rune.mjs`'s executor half and are wired from `dungeon-combat.mjs`; Immobilized+Escape reuse #1104 (`scripts/area-move.mjs`: marker-based Escape).

**Tech Stack:** Node ESM, vitest, Foundry v14 Regions / pf2e 8.5.

**Spec:** `docs/superpowers/specs/2026-12-04-entangling-rune-trigger-zone-design.md`

## Global Constraints

- Entry: `name: "Entangling Rune"`, `save: "reflex"`; DC from each item (34 or 41). **Read the real item text of all four rows** (`tests/fixtures/npc-save-ability-slice.json` ~line 5085+) and copy `verifiedText` verbatim (trapping rune, "enters a trapped area or ends their turn", Immobilized "for 1 minute or until it Escapes", "single creature at a time", the vanish conditions, the Interact removal). One entry if the texts share the strings. The text has `@Template[type:burst|distance:10]` and "within 60 feet", so the parser already yields `shape: { areaType: "burst", distanceFeet: 10, rangeFeet: 60 }`; the reviewed descriptor adds `family`-level data (below) and switches the use to the rune executor. Place the entry in the #1104 area-move table (`scripts/npc-area-move-abilities.mjs` or wherever `findAreaMoveAbility` reads; **discover**) as a new `areaMove.kind: "entanglingRune"`, since Solidify Mist is the zone-plus-save precedent and dispatch by `descriptor.family === "areaMove"` already exists; if that table cannot carry it cleanly, use a new `family: "triggerRune"` and say so in the PR.
- Zone: `createZone` with a circle of radius 10 ft (burst = radius 10 ft), `durationSeconds: 60` on the game clock, `persistsWithoutSource: true`, behavior type `pf2e-dungeon-crawl.trigger` (NOT the terrain behavior), zone flag `terrain`-free; rune state in the zone flag `rune: { state: "armed" | "holding", holdingTokenId: string | null, dc: number, sourceTokenId: string, insideAtCreation: string[] }`. `insideAtCreation` = ids of tokens already inside when created (computed at creation).
- Triggering (pure `decideTrigger({ rune, event: "enter" | "turnEnd", tokenId }) -> "ignore" | "trigger"`): ignore when `state === "holding"`; ignore when `tokenId === rune.sourceTokenId` (the dragon never triggers it); a token in `insideAtCreation` is ignored on `enter` and triggers on `turnEnd` (and once it has left and re-entered, `enter` triggers: remove it from `insideAtCreation` when it triggers or when an `exit` is seen, or simply when it first triggers; pick one and test it); everything else triggers on both events. Only the active GM client reacts (`game.users?.activeGM?.isSelf`). Guard re-entrancy: a second event arriving while a save is rolling is ignored (in-flight flag per rune).
- On trigger: roll the creature's Reflex save at `rune.dc` through the existing `rollNpcAbilitySave(sourceCombatant, target, item, descriptor)` path. Success or critical success: remove the rune (`removeZone`). Failure or critical failure (critical failure = failure): apply Immobilized `durationSeconds: 60` through `applyNpcAbilityDegree`, mark the creature with a `runeHold` token flag `{ zoneRegionId, escapeDC: rune.dc, sourceId }` (the #1104 marker pattern, `SOLIDIFY_MARKER` neighbor) and set `rune.state = "holding"`, `holdingTokenId` (write the zone flag). A token that cannot be resolved to a combatant/actor is skipped with a console warning. A save with no result is reported to the GM and leaves the rune armed.
- Escape: extend #1104's `escapeMistCandidates`/`executeEscapeMist`/`freeIfLeftZone` wiring so a creature with a `runeHold` marker gets the same Escape candidate (best of Athletics/Acrobatics vs the DC = the save DC, as the spec says) and a success removes the Immobilized condition AND the rune. Moving out of the rune does NOT free a held creature (Immobilized cannot move; do not register `freeIfLeftZone` for rune holds). **Discover** how #1104 lets a PLAYER Escape (the system's Escape action vs AI-only); mirror it, and if players escape only through the GM, the card/whisper says so and the GM's Remove is the fallback. Record the finding in the PR.
- Expiry: the sweep (`sweepExpiredZones`) removes the Region after 60 s; when a rune Region is removed for any reason, free every token it held (a `deleteRegion` hook, GM only, like #1104's cloud-removal hook: remove Immobilized and the `runeHold` marker, tolerating a missing condition). The Immobilized condition's own 60 s expiry ends with it.
- Interact removal: the rune's chat card (posted at placement) carries a "Remove rune (Interact)" button, GM and players can click. The handler (GM client, via the existing card-button relay pattern used by `bindCurseCard`/`postCurseCard` in `scripts/curse.mjs`; **discover** and reuse) finds the clicking user's controlled/owned token, checks it is adjacent to the rune (`runeAdjacent({ tokenCenter, tokenSizePx, runeCenter, runeRadiusPx, gridSizePx })`: pure; true when the token's nearest edge is within one square (5 ft) of the circle's edge), and on success removes the Region and any held creature's Immobilized; otherwise whispers "not adjacent". The card says the user spends the Interact action by hand. No automatic action spending.
- The rune survives the dragon's death or deletion: `removeZonesOfDefeatedSource` and `removeZonesOfDeletedToken` skip zones with `persistsWithoutSource`. Combat-end cleanup (`removeAllZones`) still removes it (existing behavior; keep).
- AI: offered as a placed-area candidate aimed at a point likely to catch enemies, like Solidify Mist's zone (reuse the placed-burst candidate builder; **discover**); the frequency (none; one action) comes from the item.
- Non-goals: a general trap system; auto-spent Interact actions. Existing #984 zone and #1104 Solidify Mist tests pass unchanged.
- #935 audit: the four Entangling Rune rows (`unparsedInline` -> `auto`/`areaMove` or the new family) and the summary entry move; **regenerate** `tests/fixtures/npc-save-ability-audit.json` the way #1097/#1607 did (find the generator in the audit test), review that only these rows and counters move, and move the ratchet constants.
- Patch bump `module.json` above `origin/main`'s at merge time. Architecture impact: new files `scripts/trigger-rune.mjs` and `scripts/trigger-region-behavior.mjs` imported from `module.mjs`/`dungeon-combat.mjs`: run `update-architecture-docs` in the same PR (Task 3). Deployment impact: none (`scripts/`, `lang/`, tests only).

## Review Focus

- The dragon never triggers its own rune; a second creature is ignored while the rune holds one (Task 1 tests).
- A creature already inside at creation is not triggered by creation, only by ending a turn (Task 1 test).
- A success removes the rune; a failure holds exactly one creature; Escape and expiry both free it and remove the rune (Tasks 1, 3 tests).
- The rune survives the dragon's defeat and deletion but not combat end (Task 2 tests).
- Remove (Interact) works only for an adjacent token and frees a held creature (Tasks 1, 3 tests).

---

### Task 1: Pure rune logic

**Files:**
- Create: `scripts/trigger-rune.mjs` (pure half)
- Test: `tests/trigger-rune.test.mjs` (new)

**Interfaces:**
- Produces: `decideTrigger({ rune, event, tokenId }) -> "ignore" | "trigger"`; `runeAdjacent({ tokenCenter, tokenSizePx, runeCenter, runeRadiusPx, gridSizePx }) -> boolean`; `armedRune({ dc, sourceTokenId, insideAtCreation }) -> rune`; `holdRune(rune, tokenId) -> rune` (pure, never mutates).

- [x] **Step 1: Write failing tests**: `decideTrigger`: armed + other token + `enter`/`turnEnd` -> trigger; source token -> ignore; holding -> ignore; inside-at-creation token: `enter` ignore, `turnEnd` trigger; malformed rune -> ignore; `holdRune` records the token and flips state without mutating; `runeAdjacent` true at one square outside the circle edge, false two squares out, true inside, handles a Large token's size, non-finite input false.
- [x] **Step 2: Run** `npx vitest run tests/trigger-rune.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the pure functions.
- [x] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts/trigger-rune.mjs tests/trigger-rune.test.mjs && git commit -m "#1611: pure trigger-rune state logic"`

### Task 2: Region behavior and zone support

**Files:**
- Create: `scripts/trigger-region-behavior.mjs`
- Modify: `scripts/prose-zones.mjs` (`buildZoneRegionData`/`createZone` accept `behavior: "trigger"` and `rune`, `persistsWithoutSource`; the two source-removal functions skip persistent zones), `scripts/module.mjs` (register the behavior at init beside `registerTerrainRegionBehavior`; the handler wiring in Task 3)
- Test: `tests/trigger-region-behavior.test.mjs` (new), `tests/prose-zones.test.mjs` (extend)

**Interfaces:**
- Produces: `TRIGGER_BEHAVIOR_TYPE = "pf2e-dungeon-crawl.trigger"`; `buildTriggerRegionBehaviorType() -> class` extending the RegionBehaviorType base with `static events` mapping `CONST.REGION_EVENTS.TOKEN_ENTER` and `TOKEN_TURN_END` (use the real constant names from the installed Foundry; **discover** them) to a handler that calls `setTriggerHandler`'s registered function with `{ event: "enter" | "turnEnd", region, tokenDocument }`; `registerTriggerRegionBehavior(config)`; `setTriggerHandler(fn)`. The behavior class never throws and never imports combat code.

- [x] **Step 1: Write failing tests**: the behavior class registers under `TRIGGER_BEHAVIOR_TYPE` with a label and icon; an enter and a turn-end event reach the registered handler with the right `event` and token; no handler registered -> no throw; `createZone` with `behavior: "trigger"` builds a Region whose behavior type is the trigger type and whose zone flag carries `rune` and `persistsWithoutSource`; `removeZonesOfDefeatedSource` and `removeZonesOfDeletedToken` leave a `persistsWithoutSource` zone and still remove others; `removeAllZones` and the expiry sweep still remove it; the terrain behavior path is byte-for-byte unchanged (existing #984 tests).
- [x] **Step 2: Run** `npx vitest run tests/trigger-region-behavior.test.mjs tests/prose-zones.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (follow `scripts/terrain-region-behavior.mjs` for the schema/registration pattern).
- [x] **Step 4: Run** the same command plus `npx vitest run tests/terrain*.test.mjs tests/area-move*.test.mjs` — Expected: PASS.
- [x] **Step 5: Commit** `git add scripts tests && git commit -m "#1611: trigger Region behavior and persistent zones"`

### Task 3: Entry, executor, hold/escape/remove, docs and audit

**Files:**
- Modify: `scripts/npc-area-move-abilities.mjs` (or the table `findAreaMoveAbility` reads; **discover**) for the entry, `scripts/trigger-rune.mjs` (executor half: `executeEntanglingRune`, `onRuneEvent`, `removeRune`, `freeRuneHeld`), `scripts/area-move.mjs` (Escape candidate for `runeHold`), `scripts/dungeon-combat.mjs` (dispatch, deps wiring, card button), `scripts/module.mjs` (`setTriggerHandler`, `deleteRegion` hook, card-button hook), `lang/en.json`, `tests/fixtures/npc-save-ability-audit.json` (regenerated), `tests/fixtures/npc-save-ability-slice.json`, `docs/architecture.md`, `module.json`
- Test: `tests/trigger-rune-executor.test.mjs` (new), `tests/dungeon-combat-area-move.test.mjs` (extend), the audit test

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `executeEntanglingRune(combat, combatant, candidate, deps) -> Promise<{ performed, results, gmNote }>` (same dep-injected shape as `executeSolidifyMist`: `findItem`, `parse`, `createZone`, `insideTokens`, `rollSave`, `applyDegree`, `markTarget`, `spendUse`, `postCard`, `whisper`); `onRuneEvent(event, deps)` (the handler passed to `setTriggerHandler`); `removeRune(scene, regionId, deps)`; `freeRuneHeld(scene, regionId, deps)`.

- [ ] **Step 1: Write failing tests**: all four rows (real texts) resolve to `mode: "auto"` with their own DCs and the entry; placing the rune creates the Region (circle radius 10 ft, 60 s, trigger behavior, `insideAtCreation` filled, `persistsWithoutSource`), spends the use and posts a card with the Remove button; an `enter` by an enemy rolls Reflex at the DC: success removes the rune, failure Immobilizes for 60 s, marks `runeHold` and sets holding; a second creature entering while holding is ignored; the dragon entering is ignored; Escape success frees the creature and removes the rune; the Region being deleted (expiry or Remove) frees the held creature; Remove by an adjacent token succeeds and by a non-adjacent token whispers and does nothing; a failed Region creation does not spend the action (as Solidify Mist); a no-result save leaves it armed and tells the GM; non-GM clients do nothing; the rune survives the dragon's defeat; Solidify Mist and other area-move tests unchanged; audit fixture changes only for these rows and counters.
- [ ] **Step 2: Run** `npx vitest run tests/trigger-rune-executor.test.mjs tests/dungeon-combat-area-move.test.mjs` plus the audit test — Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints (run the player-Escape, card-button relay and placed-burst-candidate discoveries first and record them in the PR); regenerate the audit fixture; run the `update-architecture-docs` skill (new files, new import edges) and add one sentence on trigger runes; bump `module.json` (patch) after re-reading `origin/main`'s.
- [ ] **Step 4: Run** `npx vitest run tests/trigger-rune*.test.mjs tests/trigger-region-behavior.test.mjs tests/prose-zones.test.mjs tests/area-move*.test.mjs tests/npc-ability*.test.mjs tests/dungeon-combat-npc*.test.mjs` and the audit test, then the full `npx vitest run` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts lang tests docs module.json && git commit -m "#1611: Entangling Rune trigger zone"`

### Planner decisions (spec was silent)

- The behavior class forwards events to an injected handler (no combat imports), keeping the import graph acyclic like the other dialog/behavior files.
- Rune state lives in the zone flag with `insideAtCreation`, so "creatures already inside" is decided without relying on whether Foundry fires `tokenEnter` for tokens inside a newly created Region.
- Adjacency means within one square (5 ft) of the burst's edge; Interact is never auto-spent.
- A critical failure is a failure; Escape DC = the save DC; the rune survives the source but not combat end.
- The worker sends the ticket to `verification` after merge: a live check needs a Rune Dragon placing the rune, a PC walking into it (fail and succeed), a second PC entering while held, Escape, Remove while adjacent, the 1-minute expiry, and the dragon dying with the rune up. Serialize with #1607/#1608/#1609/#1610/#1103 (audit fixture) and with anything editing `scripts/prose-zones.mjs` or `scripts/area-move.mjs`.
