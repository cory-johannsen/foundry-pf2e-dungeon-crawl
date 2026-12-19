# Physical Dice for Player-Controlled Actors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player who rolls physical dice can enter the results for the module-run rolls of their own characters: the module sends the roll to that player's client, the player resolves it with their own dice configuration, and the evaluated roll comes back to the GM's client unchanged in shape.

**Architecture:** One helper, `rollForActor(actor, roll, options)` in a new `scripts/roll-for-actor.mjs`, replaces `await roll.evaluate()` at the module's roll sites for player-controlled actors. **Approach (chosen, verified by Task 1's live gate; the spec's "evaluated roll built from entered values" is the fallback):** Foundry 14's per-user dice configuration applies on the client that evaluates a roll. The helper therefore sends the *unevaluated* roll (`roll.toJSON()`) to the owning, online, opted-in player over the module socket (the `askPlayer` pattern in `scripts/player-choice.mjs`), that client rebuilds it (`Roll.fromData`), evaluates it with its own configuration (so Foundry's own entry dialog, which validates a value against its die, prompts the player), and returns the evaluated JSON; the GM client rebuilds the same roll class and returns it. No fake random source is needed. AI actors, offline players and players not opted in stay digital. A 60-second table-wide timeout falls back to a digital roll with a chat line; the GM can override a pending prompt on the tracker. A new per-player client setting is the opt-in. Migration is file by file, most used paths first, behind the one helper. `dungeon-combat.mjs` gets only call-through changes (#2388).

**Tech Stack:** Foundry VTT 14 only (no Foundry 13 fallbacks), PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-physical-dice-design.md`. Refs #2863.

## Global Constraints

- **Opt-in:** a client-scope boolean setting `physicalDice` ("Roll my characters' dice by hand", default false) registered in `module.mjs` beside the module's other settings. Nothing is added at table level except the timeout setting below.
- **Who rolls physically:** the actor is player-controlled (an owner user that is not the GM and not the AI user, `AGENT_USER_SETTING`), that user is online (`user.active`), and that user's `physicalDice` setting is on. The setting is read on the player's client and told to the GM at connect and on change over the socket (`physicalDice-state`), because a client setting cannot be read from another client. Rolls with no actor owner, module-internal random choices (ids, shuffles, injectable test rngs) and anything the player rolls from their own sheet are left alone (the sheet uses the built-in setting).
- **Timeout:** a world setting `physicalDiceTimeoutSeconds` (default 60, minimum 10). On timeout, or when the player closes the dialog, the roll is evaluated digitally on the GM's client and one chat line says so ("<player> did not answer; <actor>'s roll was made digitally"). A spec point: the owner-review default is 60 seconds.
- **GM override:** a pending prompt shows on the combat tracker as a small "waiting for <player>'s dice" line with an "Override: roll digitally" button; the GM's click resolves the roll digitally and cancels the prompt.
- **Validation and fairness:** an entered value outside the die's range is refused in the player's entry dialog (Foundry's own dialog does this; Task 1 Step 1 confirms it). The physical result is final; a hand-rolled result is marked in chat ("rolled by hand") through `roll.options.handRolled = true` and a flavor suffix on the card.
- **Digital remains the default and the fallback everywhere.** A failure inside the helper (socket error, bad reply) falls back to a digital evaluation and logs; it never blocks a roll.
- Runtime change: world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2863, stays open until the owner has used it at a table; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| per-user dice configuration | n/a | `game.settings.get("core", "diceConfiguration")` (an object keyed by die denomination, values method ids such as `"manual"`); `CONFIG.Dice.fulfillment.methods` and `defaultMethod`; Task 1 Step 1 prints all three on a client with and without a manual method |
| fulfillment | n/a | `Roll#evaluate({ allowInteractive })` (the option name and default checked live): whether `allowInteractive` is true for a roll evaluated on the player's own client |
| roll serialisation | n/a | `roll.toJSON()` of an unevaluated pf2e `DamageRoll` / `CheckRoll` (class, formula, options, terms) and `Roll.fromData(json)` on the other client; Task 1 Step 1 round-trips one of each and compares `total`, `terms[i].results` and `options` |
| users | n/a | `game.users` documents: `active`, `isGM`, `id`, `name`; an actor's owners are `actor.ownership` (`{ [userId]: level }`, 3 = owner) |
| AI user | n/a | `game.settings.get(MODULE_ID, AGENT_USER_SETTING)` (a user id) |
| socket | n/a | `game.socket.emit("module.pf2e-dungeon-crawl", msg)` and `SOCKET` from `player-choice.mjs`, one channel discriminated by `msg.type` |

Type branches: AI versus player actor; owner online and opted in versus offline versus opted out; a roll that is a plain `Roll` versus a pf2e `DamageRoll`/`CheckRoll` (class must round-trip); reply, timeout, closed dialog, GM override.

## Review Focus

- An AI actor, an offline owner, an owner who has not opted in and an actor with no player owner roll digitally and send nothing over the socket (Task 2).
- A reply returns a roll of the same class with the same formula and the entered results, so degree of success and damage are computed as for any roll (Task 2).
- A timeout, a closed dialog and a GM override fall back to digital exactly once, with the chat line, and a late reply after that is ignored (Task 2).
- An out-of-range entry cannot be sent: the dialog refuses it, and a malformed reply is treated as no answer (Task 2).
- A hand-rolled result is marked in chat (Task 2).
- A migrated call site behaves identically for AI actors (its existing tests stay green) (Tasks 3 and 4).

## Wiring-red and mutation requirement

- **Wiring red:** Task 5's wiring test drives a real migrated entry point (`rollSkillAgainstDc` and `rollSaveWithReactions`) with a player-owned actor whose owner is online and opted in, and with an AI actor; it must **fail** while the helper, the setting or the socket handler is absent, asserting the socket message for the player and none for the AI.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** routing an AI actor to the socket (Task 2); not falling back on timeout (Task 2); falling back twice (Task 2); dropping the `handRolled` mark (Task 2); migrating a site without the helper (Task 3, wiring test).

---

### Task 1: The helper, the settings and the socket channel

**Files:**
- Create: `scripts/roll-for-actor.mjs` (`rollForActor(actor, roll, options = {}, deps = defaultDeps) -> Promise<Roll>`, `physicalRollUserFor(actor, deps) -> User | null`, `registerPhysicalDiceSocket()`, `setPhysicalDiceState(userId, on)`, `pendingPhysicalRolls() -> []`, `overridePendingRoll(id)`)
- Modify: `scripts/module.mjs` (register the two settings and call `registerPhysicalDiceSocket()` beside `registerChoiceSocket()`), `lang/en.json` (the setting names and the chat line), `docs/architecture.md` (via `update-architecture-docs`: the new file and its importers, in Task 5)
- Test: `tests/roll-for-actor.test.mjs` (new)

**Interfaces:**
- Produces: `rollForActor` returns the evaluated roll: the one it was given, evaluated digitally, or a rebuilt roll from the player's reply; `options: { flavor?, timeoutSeconds? }`. `deps`: `{ users(), settingFor(userId), emit(msg), onMessage(handler), now(), setTimeout, clearTimeout, evaluateDigital(roll), rebuild(json), postChat(text) }`, so the logic is testable without Foundry.

- [ ] **Step 1 (live gate, worker, read-only):** on a live client print `game.settings.get("core","diceConfiguration")`, `CONFIG.Dice.fulfillment.methods` and `defaultMethod`; read `Roll#evaluate`'s options (does it accept `allowInteractive`, and does a roll evaluated on a player's client prompt that player's own dialog under a manual method); round-trip an unevaluated pf2e `DamageRoll` and `CheckRoll` through `toJSON`/`fromData` and compare; confirm Foundry's own dialog refuses an out-of-range value. If a player's client cannot prompt itself this way, record it and switch to the spec's fallback (the entered-values dialog and a one-shot `CONFIG.Dice.randomUniform` queue) before Step 3. Record on the ticket.
- [ ] **Step 2: Write the failing tests** (injected deps, compendium-shaped and live-shaped users and rolls): the eligibility cases in Review Focus; a reply returns the rebuilt roll with `options.handRolled`; timeout and closed dialog fall back once with the chat line; a late reply is ignored; a GM override resolves digitally and cancels; a malformed reply is treated as no answer; the pending list shows and clears. Run `npx vitest run tests/roll-for-actor.test.mjs`: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#2863): the roll-for-actor helper`.

---

### Task 2: The player-side handler, the tracker line and the override

**Files:**
- Modify: `scripts/roll-for-actor.mjs` (the player-side `physicalDice-request` handler: rebuild, evaluate with the player's own configuration, reply; the `physicalDice-state` announcement at connect and on setting change), `scripts/ui/ai-action-detail.mjs` or the existing combat-tracker render hook file (`git grep -n renderCombatTracker scripts/`): one added call that renders the pending line and the "Override: roll digitally" button, wired to `overridePendingRoll`
- Test: `tests/roll-for-actor-ui.test.mjs` (new)

- [ ] **Step 1: Write the failing tests:** the request handler on a client that is not the target user does nothing; on the target it evaluates and replies once with the JSON; the state message updates the GM's table; the tracker line renders for a pending roll and the button resolves it digitally; no pending roll renders nothing. Run `npx vitest run tests/roll-for-actor-ui.test.mjs`: FAIL.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run to verify they pass.** PASS.
- [ ] **Step 4: Commit** `feat(#2863): player prompt and GM override`.

---

### Task 3: Migrate the central roll paths

**Files:**
- Modify (replace the module's own `evaluate()` for the actor's roll with `rollForActor(actor, roll)`; each change is a one-line call-through): `scripts/combat-primitives.mjs` (`rollSkillAgainstDc` ~3033 and its 3 other `new Roll`/`evaluate` sites), `scripts/dungeon-combat.mjs` (`rollSaveWithReactions` ~6209 and the other save and check paths; **call-through lines only**, per #2388; the file has 44 `.evaluate(` sites, so the worker migrates only those that roll for an actor and lists the others as "no actor" in the PR), `scripts/combat-leaves.mjs`, `scripts/combat-leaves-2.mjs`, `scripts/combat-leaves-3.mjs`, `scripts/combat-leaves-4.mjs`
- Test: each file's existing test file (run the named tests; `ls tests | grep -i "combat-primitives\|combat-leaves\|save-with-reactions"`), plus `tests/roll-for-actor-migration.test.mjs` (new): a table of the migrated sites asserting each calls `rollForActor` for a player actor and not for an AI actor

- [ ] **Step 1 (live gate, worker, read-only):** list every `.evaluate(` and `new Roll(` site in the six files with the actor (if any) each rolls for; record the list on the ticket as the migration checklist (counts at planning time: `dungeon-combat.mjs` 44 evaluates and 4 `new Roll`; `combat-primitives.mjs` 4 and 4; `combat-leaves.mjs` 4 and 2; `combat-leaves-4.mjs` 4 and 4; `combat-leaves-2.mjs` 2 and 1; `combat-leaves-3.mjs` 0 and 1).
- [ ] **Step 2: Write the failing migration test** for the checklist's sites. Run `npx vitest run tests/roll-for-actor-migration.test.mjs`: FAIL.
- [ ] **Step 3: Migrate** the sites. **Step 4: Run to verify** the migration test and the touched files' existing tests pass (named files only, no full suite). PASS.
- [ ] **Step 5: Commit** `feat(#2863): migrate the central roll paths`.

---

### Task 4: Migrate the remaining files

**Files:**
- Modify: the rest of the 29 files with module-run rolls (`git grep -l "new Roll(\|DamageRoll(\|\.evaluate()" scripts`), most used first: `dungeon-critical-deck.mjs` (3 `new Roll`, 5 evaluates), `strike-equipment-riders.mjs`, `gunslinger-ally-reactions.mjs`, `corpselight-hooks.mjs`, `blindheim-light.mjs`, `unleash-psyche.mjs` (once #2845 lands), then the remainder. Each site is the one-line `rollForActor` call-through.
- Test: each file's existing tests, plus the migration test extended with the new sites

- [ ] **Step 1: Write the failing additions** to `tests/roll-for-actor-migration.test.mjs`. Run it: FAIL.
- [ ] **Step 2: Migrate**, run the named tests for the touched files. PASS.
- [ ] **Step 3: Commit** `feat(#2863): migrate the remaining roll sites`. A file may be split into its own PR if a worker's session runs long; the helper makes each file independent.

---

### Task 5: Wiring check and architecture

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`: `roll-for-actor.mjs`, its importers and the socket channel)
- Test: `tests/roll-for-actor-wiring.test.mjs` (new)

- [ ] **Step 1: Write the failing wiring test** (the wiring-red requirement): `rollSkillAgainstDc` and `rollSaveWithReactions` with a player-owned, opted-in, online owner emit one `physicalDice-request` for that user and none for an AI actor. Run: FAIL before Tasks 1 to 3, PASS after.
- [ ] **Step 2: Refresh the architecture docs**; run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write; needs a second client):** with a player's client opted in and a manual dice method set, a module-run save for that player's character prompts their dialog, the entered value is used and marked "rolled by hand" in chat; after 60 seconds with no answer the roll falls back with the chat line; the tracker override resolves a pending roll. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2863): wiring and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2863, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** one new `scripts/` file (`roll-for-actor.mjs`) imported by about 29 files and one new socket message family on the existing module channel; Task 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/`, `lang/` changes: world reload after the update, no restart, no `ops` ticket. A second connected client is needed to verify.
- **Verification (live, ticket to `verification`):** Task 5 Step 3.
- **Owner-review points:** (1) the 60-second default with a digital fallback (the spec's call); (2) the file-by-file migration, with the central paths first; (3) this plan's mechanism: the roll is evaluated on the player's own client with their own dice configuration and returned, instead of building a roll from entered values (the fallback if Task 1 Step 1 finds the built-in prompt unavailable).
- **Ordering:** touches 29 files including the shared `dungeon-combat.mjs` and `combat-leaves*.mjs` seams, so it conflicts with nearly every other open plan: dispatch it alone on a quiet queue, or per file after the helper lands (Tasks 1 and 2 first). #2448 (rolled durations) picks up this seam if it lands first.

## Changes at execution (#2863)

- **Task 1 live gate, read-only parts (live GM client, Foundry 14.371):** `Roll#evaluate` accepts `allowInteractive` (default true); `CONFIG.Dice.fulfillment.methods` is `mersenne` and `manual` (manual is interactive); `core.diceConfiguration` is `{}` and `defaultMethod` is `""`; unevaluated `CheckRoll`, `DamageRoll` and `Roll` round-trip through `toJSON` and `Roll.fromData` with class and options intact (a `DamageRoll` serialises as `{2d6+3[slashing]}`). Still open and needing a second connected player client: that the roll prompts the player's own dialog under a manual method, and that the dialog refuses an out-of-range entry. Task 2's player-side handler waits for that.
- **Task 1 as built (first PR):** `scripts/roll-for-actor.mjs` carries the helper, the pending list, the override, a reply validator (class, evaluated, finite total, every die result an integer in 1..faces) and the GM-side socket listener; `module.mjs` registers `physicalDice` (client, default false) and `physicalDiceTimeoutSeconds` (world, default 60, minimum 10) and the listener; `lang/en.json` has the strings. The `physicalDice-state` announcement and the player-side request handler stay in Task 2.
- **Task 2 as built:** the player-side `handlePlayerRequest` (rebuild, evaluate with the player's own configuration, reply once; `roll: null` when closed or failed; a `physicalDice-cancel` for the id suppresses the reply), `announcePhysicalDiceState` (at connect, on setting change, and when the GM sends `physicalDice-state-request` at its own ready), the pending listener, and `scripts/ui/physical-dice-tracker.mjs` (the GM's "waiting for <player>'s dice" line and Override button, one `renderCombatTracker` hook registered from `module.mjs`). Both settings are now shown in the settings dialog. A cancelled request cannot close the player's open Foundry dialog (no API for it); its late answer is dropped on both sides. Open until the second-client live gate: whether a manual method prompts the player's own dialog from a rebuilt roll, and whether closing it reaches `roll: null`.
