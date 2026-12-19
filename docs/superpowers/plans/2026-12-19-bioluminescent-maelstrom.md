# Bioluminescent Maelstrom Aura Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Warden of Oceans and Rivers' Bioluminescent Maelstrom runs in module combats: a creature that newly enters the aura rolls Will DC 45, a success grants 24 hours of immunity, a failure gives Dazzled for 1 round and a "move toward the warden" marker, and a critical failure holds the creature Dazzled while it stays in the aura with a pull marker at each turn start and a new save at the end of its turn.

**Architecture:** A reviewed enter-trigger table (`data/npc-aura-enter-table.json`, one row) and a new `scripts/npc-aura-enter.mjs` (validator, loader, matcher, pure rules, executor taking a deps bag), a sibling of #2145's `npc-aura-save.mjs` that reuses its `creatureAllowed`, `inAura` and `auraOn`. A second file `scripts/npc-aura-enter-hooks.mjs` holds the Foundry wiring: a `preUpdateToken` hook records each token's position before a move, an `updateToken` hook runs the entry check (the pattern of `blindheim-light.mjs` ~371), and a turn-change entry point (called beside `runAuraOwnSaves`, `module.mjs` ~1489) runs the turn-start pull and the end-of-turn re-save. The core-private steps (the save roll, condition application) are passed in through one frozen `AURA_ENTER_CORE` (like `BLINDHEIM_CORE`, `dungeon-combat.mjs` ~14171). `dungeon-combat.mjs` gets that one constant line only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-bioluminescent-maelstrom-design.md`. Refs #2545, #2266, #1574.

## Global Constraints

- **The text (Warden of Oceans and Rivers, level 22, howl-of-the-wild-bestiary, passive action, traits `aura, primal, visual, water`; `descriptionHash` `17db4207ea02c2`, printed by the planner with `descriptionHash`; the worker re-prints it from the world):** "30 feet. @Check[will|dc:45|options:area-effect,inflicts:dazzled] The warden's wrath conjures a dazzling storm around them that makes the area difficult terrain. Creatures that enter the storm must attempt a Will save. A creature that succeeds at this save is temporarily immune to the luring visuals for 24 hours. **Success** The creature is unaffected. **Failure** The creature is Dazzled for 1 round, and for the first action on its next turn, the creature must use a single action to move as close to the warden as possible. **Critical Failure** The creature is dazzled for as long as it remains in the aura. Whenever the creature begins its turn within the aura, the creature must use the first action of its turn to move as close to the warden as possible. It can attempt a new save at the end of its turn, ending this effect on a success."
- **The row (`data/npc-aura-enter-table.json`, `{ version, note, entries }`):** `{ key: "bioluminescent-maelstrom|warden-oceans-rivers", name: "Bioluminescent Maelstrom", descriptionHash: "17db4207ea02c2", radiusFeet: 30, radiusFlag: "bioluminescentMaelstrom.radius", save: { stat: "will", dc: 45 }, creatureFilter: null, immunitySeconds: 86400, degrees: { failure: { conditions: [{ slug: "dazzled", value: null, until: "endOfNextTurn", sourceFamily: "bioluminescent-maelstrom" }], pull: "nextTurnFirstAction" }, criticalFailure: { conditions: [{ slug: "dazzled", value: null, whileInAura: true, sourceFamily: "bioluminescent-maelstrom" }], pull: "eachTurnStartInAura", resave: "endOfTurn" } }, difficultTerrainNote: true, reviewer, approvedBy, fixture { name, descriptionHash } }`. Failure "for 1 round" is modelled as the existing `until: endOfNextTurn` the sibling table uses (the creature's next turn ends within about a round); the owner can say otherwise.
- **Validation:** like `validateAuraSaveTable` (a malformed or duplicate name+hash row is dropped with a problem and the rest load; a changed text drops the row at match time). **Extra text check at match time (spec 1):** `matchAuraEnterEntry(entries, item)` also parses the item's own text (`dc:(\d+)` and `(\d+) feet`) and returns null with a console error when the DC or the radius disagrees with the row.
- **Radius (spec 2):** `radiusFeet` plus the live value the system writes for the aura. **Live gate (Task 1 Step 1):** print `actor.flags.system.bioluminescentMaelstrom.radius` and `actor.flags.pf2e.bioluminescentMaelstrom.radius` on a live warden with and without an `Effect: All Are One` (the #2266 plan, merged; the effect adds +10 per stack through `ActiveEffectLike` on `flags.system.bioluminescentMaelstrom.radius`); the module reads the one that exists. Effective radius = that number when present (it already includes the base 30), else the row's `radiusFeet`; the 0 bonus case is the row's 30.
- **Enters (owner-review, spec):** a creature **newly** inside the radius after a move: it was outside (or the warden was away) judged by the token's position before the move, and is inside after it. A token moving inside the aura does not roll again; one that crosses the aura mid-move without ending inside is not caught. A creature already inside when the aura starts (combat start) does not roll until it leaves and re-enters. Either token may be the mover (the warden moving onto a creature counts).
- **One save per entry:** a per-creature, per-bearer "inside" record on the combat (`flags.pf2e-dungeon-crawl.auraEnterInside`: Array of `"<bearerId>:<creatureId>"`) is set on entry and cleared when the creature is found outside; the entry rolls only on the outside-to-inside change. A creature immune (see below) is still recorded as inside (so leaving and re-entering inside the window still skips).
- **Immunity (spec 4):** a success or critical success writes a 24-hour window with `withImmunityEntry(existing, sourceKey, "bioluminescent-maelstrom", worldTime + 86400, worldTime)` on the creature's actor flag `npcAbilityImmunity`, `sourceKey = immunitySourceKey(bearer.actor, bearer.token)` (the warden's token UUID), and the sheet effect through `mirrorImmunity` (`immunity-effect.mjs`, display only, failures never undo the window), both as `unsettling-movement-hooks.mjs` ~33 does. An immune creature (read through `readActorImmunity(actor, sourceKey, slug)` > now) skips the aura at entry, at turn start and at the end-of-turn re-save.
- **Failure (spec 5):** Dazzled through `core.applyConditionWithReactions` (it flags `sourceFamily` and `sourceActorId`, #1784) and timed `until: endOfNextTurn` through the existing `scheduleConditionRemoval`; a **marker** (a combat flag `auraEnterPull`: `{ "<creatureId>": { bearerId, name, round, turn, kind: "next" | "eachTurn" } }`) and a card line: "<creature> must use its first action on its next turn to move as close to <warden> as possible". The module does not force the move. The marker is cleared when that creature's next turn ends (failure) or the aura effect ends (critical failure).
- **Critical failure (spec 6):** Dazzled with no timer, held by a record in the combat flag `auraEnterHeld` (Array of `{ creatureId, bearerId, entryKey }`). It is removed (through `removeTrackedCondition`-style removal of the `dazzled` condition flagged `sourceFamily: "bioluminescent-maelstrom"`, so another source's Dazzled stays) **when the creature leaves the radius** (found outside by the `updateToken` check, for either token's move), **when the new save succeeds**, **when the warden is defeated or removed**, and when the combat ends (`deleteCombat`). At the start of the held creature's turn, if it is still inside, the pull marker and card line are posted again ("must use the first action of its turn to move as close to the warden as possible"). At the end of its turn, if it is still held and not immune, it attempts the save again: success ends the effect (removing Dazzled and the record) and grants the 24-hour window; failure or critical failure keeps it held.
- **Difficult terrain (spec 7):** a card note only ("the aura is difficult terrain: movement cost is the system's"), appended to the entry card. No terrain layer.
- **Who runs it:** the active GM client only, module combats only (`isModuleCombat`), never the bearer's own token, never a defeated bearer or creature, never outside a started combat. Never throws: one bearer's failure is logged and the rest run.
- **Every condition is attributed** (`sourceFamily`; `sourceActorId` by the applier, #1784).
- New code goes outside `scripts/dungeon-combat.mjs` (#2388): one `AURA_ENTER_CORE` line. Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2545, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| the item's `system.description.value` | HTML with `@Check[...]` | string; matched by `descriptionHash` (`17db4207ea02c2`) and parsed for DC and radius |
| aura radius flag | rule `ActiveEffectLike` writing `flags.system.bioluminescentMaelstrom.radius` (30, override) | a number on the live actor, +10 per All Are One stack; Step 1 prints it and the `flags.pf2e` alias |
| `actor.traits` (creature filter) | `system.traits.value` Array | live `Set` (`actor.traits`); `creatureAllowed` reads both (existing) |
| token position | `x`, `y`, `width`, `height` on the token document | `tokenDoc.x/y` after `updateToken`; before-move value from `preUpdateToken` (the document's pre-change `x`,`y`); measured with `pf2eDistanceFeet(center, token, gridSize, gridDistanceFt)` |
| the aura centre | n/a | `auraCenterOf(bearer)` (the bearer's token, or its displaced halo point, #1078) |
| `npcAbilityImmunity` flag | n/a | object keyed by the encoded source key with `{ slug: worldTimeExpiry }`; read through `readActorImmunity` |
| `combat.previous.combatantId`, `combat.round`, `combat.turn` | n/a | as `runAuraOwnSaves` reads them |
| condition items | n/a | `actor.conditions` (a `Collection`/Array of condition items with `slug`), with the module's `flags[MODULE].sourceFamily`; Step 1 prints one applied Dazzled |

Type branches: the mover is the creature versus the warden; creature newly inside versus already inside versus outside; immune versus not; the four degrees; held versus not held at turn start and turn end; PC versus NPC creature (both save through `rollNpcAbilitySave`); module versus non-module combat.

## Review Focus

- A creature that stays inside the aura rolls once, not on every move (Task 3).
- The warden moving onto a creature triggers the entry for that creature, and the warden's own token never rolls (Task 3).
- A creature immune for 24 hours skips the entry, the turn-start pull and the re-save (Tasks 3 and 4).
- A critical-failure hold is lifted when the creature leaves, when it passes the end-of-turn save, when the warden is defeated and at combat end, and never removes another source's Dazzled (Task 4).
- A bearer without the row's text (a different DC, a changed hash), a non-module combat, a defeated bearer or a non-GM client run nothing (Tasks 1 and 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's wiring test loads `module.mjs` the way `module-load-safety` does, fires `preUpdateToken` then `updateToken` for a creature stepping into a live-shaped warden's aura, then `updateCombat` for the turn events; it must **fail** while the table, the hook registration or the turn-change call is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** rolling on every move inside (Task 3); judging "newly inside" by the after-move position only (Task 3); not writing the immunity (Task 3); skipping the immune check at turn start (Task 4); removing every Dazzled on leaving instead of the aura's own (Task 4); changing the row's hash (Task 2).

---

### Task 1: The table module and the live gate

**Files:**
- Create: `scripts/npc-aura-enter.mjs` (this task: `validateAuraEnterTable`, `loadAuraEnterTable`, `getAuraEnterTable`, `setAuraEnterTable`, `matchAuraEnterEntry`, `effectiveRadiusFeet`), `data/npc-aura-enter-table.json` (empty `entries` until Task 2)
- Test: `tests/npc-aura-enter-table.test.mjs`

**Interfaces:**
- Consumes: `descriptionHash` (`npc-prose-table.mjs`), `KNOWN_CONDITION_SLUGS` (`npc-ability-parse.mjs`).
- Produces: the five table functions (same shapes as `npc-aura-save.mjs` ~60-120); `matchAuraEnterEntry(entries, item) -> entry | null` (name, hash, and the text's DC and radius must agree); `effectiveRadiusFeet(entry, bearerActor) -> number` (the live flag when a positive number, else `entry.radiusFeet`).

- [x] **Step 1 (live gate, worker, read-only):** on a live Warden of Oceans and Rivers print the Maelstrom item's `system.description.value` hash, the radius flag under `flags.system` and `flags.pf2e` with and without `Effect: All Are One` (one stack, two stacks), and `actor.itemTypes.action` names containing "Bioluminescent Maelstrom". Paste on #2545; if the hash differs from `17db4207ea02c2`, stop and tell the dispatcher.
- [x] **Step 2: Write the failing tests** (compendium-shaped text and a live-shaped item): a valid row loads; a row with a bad hash, a missing key, a duplicate name+hash, an unknown condition slug or a non-boolean `whileInAura` is dropped with a problem and the rest load; `matchAuraEnterEntry` matches the name and hash, returns null for a changed text, for a DC of 44 in the item text and for "40 feet" in it; `effectiveRadiusFeet` returns 30 with no flag, 50 with a flag of 50 (two stacks), and the row's value for a non-number flag. `npx vitest run tests/npc-aura-enter-table.test.mjs`: FAIL.
- [x] **Step 3: Implement** (the sibling's structure; the loader fetches `modules/pf2e-dungeon-crawl/data/npc-aura-enter-table.json`).
- [x] **Step 4: Run to verify they pass,** neighbour `tests/npc-aura-save.test.mjs` unchanged: PASS.
- [x] **Step 5: Commit** (`#2545: aura enter table module`).

### Task 2: The reviewed row

**Files:**
- Modify: `data/npc-aura-enter-table.json` (the row above, with `reviewer` quoting the pack text and the live gate's findings, and `approvedBy`)
- Test: `tests/npc-aura-enter-table.test.mjs` (add), `tests/npc-aura-enter-shipped.test.mjs` (new)

- [x] **Step 1: Write the failing tests:** the shipped table validates with no problems and has exactly one entry whose `fixture` equals its own name and hash; its hash equals `descriptionHash` of the Maelstrom item read from the pack (`~/pf2e-data/packs/pf2e/howl-of-the-wild-bestiary/warden-of-oceans-and-rivers.json`, skipped when the pack is absent, as the neighbouring shipped-table tests do); changing a pack word makes `matchAuraEnterEntry` return null. FAIL.
- [x] **Step 2: Add the row.** The row is an **owner-approval point (umbrella #1613 / this ticket):** the plan lists it; the dispatcher has the owner see the row before the worker merges it.
- [x] **Step 3: Run to verify they pass.** PASS.
- [x] **Step 4: Commit** (`#2545: Bioluminescent Maelstrom row`).

### Task 3: The entry check

**Files:**
- Modify: `scripts/npc-aura-enter.mjs` (add `runAuraEntry`, the pure rules `newlyInside`, `insideKey`, the immunity helpers)
- Test: `tests/npc-aura-enter-entry.test.mjs`

**Interfaces:**
- Consumes: `creatureAllowed`, `inAura`, `auraOn` (`npc-aura-save.mjs`); `readActorImmunity`, `withImmunityEntry`, `immunitySourceKey` (`npc-ability-immunity-record.mjs`).
- Produces: `newlyInside({ before, after }) -> boolean` (outside then inside); `runAuraEntry(combat, movedTokenDoc, before, deps) -> Promise<void>` where `before` is `{ x, y }` of the mover before the move, and `deps = { isActiveGm(), isModuleCombat(combat), auraCenterOf(combatant), distanceFeet(centerOrToken, token), rollNpcAbilitySave(bearer, creature, item, descriptor) -> outcome | null, applyCondition(combat, creature, condition, { source }) -> result, scheduleRemoval(combat, creature, slug, { until, source }), readImmunity(actor, sourceKey, slug) -> expiry, writeImmunity(creature, bearer, seconds, item), now(), chatLine(data), whisperGm(html), table? }`.

- [x] **Step 1: Write the failing tests** (live-shaped combatants/tokens and the compendium-shaped item): (a) a creature stepping from outside to inside rolls one Will DC 45 save, a second move inside rolls nothing; leaving and re-entering rolls again; (b) the warden moving so that a creature is newly inside it rolls for that creature; the warden never rolls for itself; two creatures newly inside each roll once; (c) a success and a critical success write the 24-hour window (`now + 86400`, keyed by the warden's token UUID) and apply nothing; (d) a failure applies Dazzled (`sourceFamily: "bioluminescent-maelstrom"`) timed `endOfNextTurn`, posts the pull marker `{ kind: "next" }` and the card line; (e) a critical failure applies untimed Dazzled, records the hold and posts `{ kind: "eachTurn" }`; (f) an immune creature does not roll but is recorded inside; (g) the radius includes the live flag (a creature 45 ft away is caught with two stacks, not without); (h) a changed item text, a non-module combat, a non-GM client, a defeated bearer or creature, no combat: nothing runs; (i) a throwing deps call is caught and the next bearer still runs; (j) the entry card ends with the difficult-terrain note. FAIL.
- [x] **Step 2: Implement** `runAuraEntry` with the inside record (`auraEnterInside`) read and written on the combat flag.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-aura-enter-entry.test.mjs tests/npc-aura-enter-table.test.mjs tests/npc-aura-save.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#2545: aura entry saves`).

### Task 4: Turn start, end-of-turn re-save and the hold

**Files:**
- Modify: `scripts/npc-aura-enter.mjs` (add `runAuraTurnStart`, `runAuraTurnEnd`, `releaseHeld`, `clearPullMarkers`)
- Test: `tests/npc-aura-enter-held.test.mjs`

**Interfaces:**
- Consumes: Task 3's deps and records; `deps.removeCondition(creature, slug, { sourceFamily }) -> Promise<boolean>` (removes only the module's flagged `dazzled`).
- Produces: `runAuraTurnStart(combat, combatant, deps)` (a held creature still inside gets the marker and card line; a held creature found outside is released); `runAuraTurnEnd(combat, combatant, deps)` (a held, non-immune creature rolls the save; success releases and writes the window; any other result keeps the hold; the failure-case `next` marker of the creature that just finished its turn is cleared); `releaseHeld(combat, filter, deps)` (`filter` = `{ creatureId } | { bearerId } | { all: true }`; removes the module's Dazzled and the records).

- [ ] **Step 1: Write the failing tests:** (a) held and inside at turn start: the `eachTurn` marker and a card line, no save; (b) held, immune: nothing at turn start and release at turn end without a roll; (c) turn end: success releases (Dazzled removed, record gone, window written), failure keeps the hold, critical failure keeps it; (d) release removes the module's `dazzled` but leaves a second `dazzled` from another `sourceFamily` untouched; (e) `releaseHeld({ bearerId })` when the warden is defeated lifts every hold on it; (f) `releaseHeld({ all: true })` at combat end; (g) a creature found outside the radius at turn start is released; (h) a non-module combat, non-GM client and unreadable records run nothing. FAIL.
- [ ] **Step 2: Implement.** The `updateToken` entry check (Task 3) also calls `releaseHeld` for a held creature found outside after a move of either token.
- [ ] **Step 3: Run to verify they pass.** PASS.
- [ ] **Step 4: Commit** (`#2545: the critical-failure hold`).

### Task 5: Wiring and live check

**Files:**
- Create: `scripts/npc-aura-enter-hooks.mjs` (`registerAuraEnterHooks(hooks, core)`: `preUpdateToken` stores `{ x, y }` per token id in a Map for the one following `updateToken`, `updateToken` calls `runAuraEntry` and the held-release check, `deleteCombat` calls `releaseHeld({ all: true })`, `defeated` bearers via `updateCombatant`/the existing defeat seam call `releaseHeld({ bearerId })`; and `runAuraEnterTurnEvents(combat, changes, core)` which runs `runAuraTurnEnd` for the combatant whose turn ended and `runAuraTurnStart` for the one whose turn began)
- Modify: `scripts/module.mjs` (the import, `safeRegister("registerAuraEnterHooks", ...)` beside ~1577, and `await runAuraEnterTurnEvents(combat, changes, AURA_ENTER_CORE)` beside ~1489), `scripts/dungeon-combat.mjs` (**one line only:** `export const AURA_ENTER_CORE = Object.freeze({ rollNpcAbilitySave, applyConditionWithReactions, scheduleConditionRemoval, recordNpcAbilityExpiry, removeTrackedCondition, pf2eDistanceFeet, auraCenterOf, isModuleCombat, isActiveGmClient, whisperGmContent });`), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/npc-aura-enter-wiring.test.mjs`

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red): module load, the two hooks in order, a turn change; expects the entry save, the marker and the end-of-turn re-save. FAIL while any wiring is absent.
- [ ] **Step 2: Add the hooks file and the three one-line edits.**
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-aura-enter-wiring.test.mjs tests/npc-aura-enter-held.test.mjs tests/npc-aura-enter-entry.test.mjs tests/npc-aura-enter-table.test.mjs tests/npc-aura-enter-shipped.test.mjs` and the neighbours `tests/npc-aura-save.test.mjs tests/dungeon-combat-aura-own-save.test.mjs` (unchanged). PASS.
- [ ] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [ ] **Step 5: Architecture:** run `update-architecture-docs` (two new `scripts/` files, new imports); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a Warden of Oceans and Rivers in a fight, a PC walking into the aura: one Will DC 45 save on entry; a failure leaves Dazzled and the pull line; a critical failure keeps Dazzled while inside, repeats the pull line at the creature's turn start, and a passed end-of-turn save lifts it; a success blocks a second roll for 24 hours of world time; with an `Effect: All Are One` the aura reaches 10 feet further. Note results on the ticket.
- [ ] **Step 7: Commit** (`#2545: wire the Maelstrom aura`).

---

## Gate

- **Architecture impact:** two new `scripts/` files and one data table, imports from `module.mjs`; Task 5 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 5 Step 6.
- **Owner-review points:** (1) **the table row (Task 2)** is the owner's to approve at plan time under #1613's rule; the dispatcher has the owner see it before a worker merges it; (2) the pull is a marker and card line, not a forced move (spec); (3) "enters" is judged by the position after each move against the position before, so a creature crossing the aura mid-move without ending inside is not caught, and a creature already inside at combat start does not roll until it re-enters (spec; the second half is the planner's reading); (4) the failure's "for 1 round" is modelled as until the end of the creature's next turn, the sibling table's convention. Pull text is silent on "basic"; nothing here is a basic save.
- **Ordering:** Tasks 1 and 2 can run any time (the new files only); Task 3 follows Task 1, Task 4 follows Task 3, Task 5 last. #2266 (All Are One) is merged and its effect is read through the actor's radius flag, so no ordering with it. `module.mjs` and `dungeon-combat.mjs` seams overlap other open plans: run one at a time.
