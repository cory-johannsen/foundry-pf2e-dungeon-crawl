# Physical Dice for Player-Controlled Actors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A player who rolls physical dice can enter the results for the module-run rolls of their own characters: the module sends the roll to that player's client, the player resolves it with their own dice configuration, and the evaluated roll comes back to the GM's client unchanged in shape.

**Architecture:** One helper, `rollForActor(actor, roll, options)` in a new `scripts/roll-for-actor.mjs`, replaces `await roll.evaluate()` at the module's roll sites for player-controlled actors. **Approach (chosen, verified by Task 1's live gate; the spec's "evaluated roll built from entered values" is the fallback):** Foundry 14's per-user dice configuration applies on the client that evaluates a roll. The helper therefore sends the *unevaluated* roll (`roll.toJSON()`) to the owning, online, opted-in player over the module socket (the `askPlayer` pattern in `scripts/player-choice.mjs`), that client rebuilds it (`Roll.fromData`), evaluates it with its own configuration (so Foundry's own entry dialog, which validates a value against its die, prompts the player), and returns the evaluated JSON; the GM client rebuilds the same roll class and returns it. No fake random source is needed. AI actors, offline players and players not opted in stay digital. A 60-second table-wide timeout falls back to a digital roll with a chat line; the GM can override a pending prompt on the tracker. A new per-player client setting is the opt-in. Migration is file by file, most used paths first, behind the one helper. `dungeon-combat.mjs` gets only call-through changes (#2388).

**Tech Stack:** Foundry VTT 14 only (no Foundry 13 fallbacks), PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-physical-dice-design.md`, amended by `docs/superpowers/specs/2026-12-29-physical-dice-statistic-roll-relay-design.md` (owner option 2, 2026-12-29). Refs #2863.

## Amendment (2026-12-29): saves, skill checks and flat checks relay the whole system roll

Tasks 1 and 2 and slices 1-2 of Task 3 (flat checks, caster damage dice) are built and merged (see "Changes at execution"). They cover rolls the **module builds** and stay as they are. The original Task 3 also listed `rollSkillAgainstDc` and `rollSaveWithReactions`, but those do not call `.evaluate()`: they call `statistic.roll()`, where pf2e builds the roll inside `Check.roll` on whichever client calls it (8.7.2 `pf2e.mjs` ~19354, `allowInteractive = messageMode !== "blind"`), so a player's Manual configuration never prompts on the GM's client. The amendment adds ONE helper, `rollStatisticForActor(actor, statisticSlug, args, deps)` in a new leaf `scripts/roll-statistic-for-actor.mjs` (imports only `roll-for-actor.mjs`, nothing from the combat files), that relays the whole `statistic.roll()` to the owning player's client for **saves, skill checks (and perception) of player-owned actors**. **Attack and damage rolls stay digital** until the helper is proven on a second live client; a later slice adds them (not in this plan). Tasks 3 and 4 below keep only module-built rolls; Tasks 5-7 are new (old Task 5 became Task 7).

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

- **Wiring red:** Task 7's wiring test drives a real migrated entry point (`rollSkillAgainstDc` and `rollSaveWithReactions`) with a player-owned actor whose owner is online and opted in, and with an AI actor; it must **fail** while the helper, the setting or the socket handler is absent, asserting the `statisticRollRequest` for the player and none for the AI.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** routing an AI actor to the socket (Task 2); not falling back on timeout (Task 2); falling back twice (Task 2); dropping the `handRolled` mark (Task 2); migrating a site without the helper (Task 7, wiring test); relaying an AI actor (Task 5); not falling back on a non-serialisable argument (Task 5); reading the card as "the last message" instead of by `messageId` (Task 5); dropping an argument instead of falling back (Task 5).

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

### Task 3: Migrate the central module-built roll paths (slices 1-2 merged)

Slice 1 (the player flat checks) and slice 2 (caster damage dice) are merged. This task now covers only the remaining sites where the **module** builds the roll (`new Roll`, `DamageRoll`, then `.evaluate()`). `rollSkillAgainstDc` and `rollSaveWithReactions` are **not** in this task: they move to Tasks 5-6.

**Files:**
- Modify (one-line `rollForActor(actor, roll)` call-throughs): `scripts/combat-primitives.mjs` (its own `new Roll`/`evaluate` sites other than `rollSkillAgainstDc`), `scripts/dungeon-combat.mjs` (**call-through lines only**, #2388; of its 44 `.evaluate(` sites migrate only those that roll for an actor and list the rest as "no actor" in the PR), `scripts/combat-leaves.mjs`, `scripts/combat-leaves-2.mjs`, `scripts/combat-leaves-3.mjs`, `scripts/combat-leaves-4.mjs`
- Test: each file's existing test file (`ls tests | grep -i "combat-primitives\|combat-leaves"`), `tests/roll-for-actor-migration.test.mjs` and `tests/roll-for-actor-migration-damage.test.mjs` (extend them)

- [ ] **Step 1 (read, worker):** list every remaining `.evaluate(` and `new Roll(` site in the six files with the actor (if any) it rolls for, minus the sites already on `rollForActor` (`grep -rn rollForActor scripts/`) and minus attack and damage rolls of **strikes and spells that pf2e evaluates itself**; record the list on the ticket as the checklist.
- [ ] **Step 2: Write the failing migration tests** for the checklist's sites (a player actor emits `physicalDice-request`, an AI actor does not). Run `npx vitest run tests/roll-for-actor-migration.test.mjs tests/roll-for-actor-migration-damage.test.mjs`: FAIL.
- [ ] **Step 3: Migrate** the sites, then run those tests and the touched files' existing tests (named files only). PASS.
- [ ] **Step 4: Commit** `feat(#2863): migrate the remaining module-built roll paths`.

---

### Task 4: Migrate the remaining files with module-built rolls

Unchanged in intent: the rest of the files with module-run rolls (`git grep -l "new Roll(\|DamageRoll(\|\.evaluate()" scripts`), most used first (`dungeon-critical-deck.mjs`, `strike-equipment-riders.mjs`, `gunslinger-ally-reactions.mjs`, `corpselight-hooks.mjs`, `blindheim-light.mjs`, `unleash-psyche.mjs`, then the remainder), each site a one-line `rollForActor` call-through; skip anything already migrated. Tests: each file's existing tests plus the migration tests extended.

- [ ] **Step 1: Write the failing additions** to `tests/roll-for-actor-migration.test.mjs`. FAIL.
- [ ] **Step 2: Migrate**, run the named tests. PASS.
- [ ] **Step 3: Commit** `feat(#2863): migrate the remaining module-built roll sites`. A file may go in its own PR.

---

### Task 5: The relay leaf `scripts/roll-statistic-for-actor.mjs` and the player-side handler

**Files:**
- Create: `scripts/roll-statistic-for-actor.mjs`, `tests/roll-statistic-for-actor.test.mjs`
- Modify: `scripts/roll-for-actor.mjs` only to **export** what the leaf needs (`physicalRollUserFor`, the pending/cancel machinery, the socket constant); `scripts/module.mjs` (register the player-side handler beside `registerPhysicalDiceSocket()` via `safeRegister`, no `game` read at load); `lang/en.json` if a new string is needed.

**Interfaces:**
- Produces: `rollStatisticForActor(actor, statisticSlug, args, deps = defaultDeps): Promise<Roll>` where `statisticSlug` is `"skill:<slug>"`, `"save:<slug>"` or `"perception"` and `args` is the object the call site passes to `statistic.roll`. It returns what `statistic.roll(args)` returns on every path: the local digital roll (AI actor, offline or opted-out owner, no player owner, blind or secret roll, a non-serialisable argument, timeout, closed dialog, Override, malformed reply), or, for a relayed roll, an object the callers can read (Step 1 fixes its shape).
- Request on the module socket, new type `statisticRollRequest`: `{ id, actorUuid, statistic, dc /* number */, targetUuid?, originUuid?, itemUuid?, extraRollOptions[], modifiers[] /* each modifier.toObject() */, rollMode, skipDialog: true }`. Only UUIDs and plain data. Reply: `{ id, degreeOfSuccess, total, natural, messageId }`.
- The player's client resolves UUIDs with `fromUuid`, rebuilds modifiers (`new game.pf2e.Modifier(obj)`), calls the same `statistic.roll(...)` with `createMessage` true there, and replies once. The GM reads the card **by `messageId`**, never "the last message".
- Reply handling, the timeout (default 60 s, minimum 10), the closed dialog, the GM Override and the tracker's "waiting for <player>'s dice" line **reuse** the `PENDING`/`CANCELLED` machinery of `roll-for-actor.mjs`; any failure falls back to ONE local digital `statistic.roll(args)` with the same arguments; a late reply is ignored (the existing "<player> did not answer; ..." line).
- **Any argument that is not a UUID or plain data** (a live item, an actor with no UUID, a modifier without `toObject`) makes the call run digitally with one console note naming the site. Never drop an argument.

- [ ] **Step 1 (read, worker):** (a) For each statistic-roll caller in Task 6's list, record which fields of the returned roll it reads (`.total`, `.degreeOfSuccess`, `.options.degreeOfSuccess`, `.dice`, `.terms`), then fix the relayed object's shape to satisfy every one of them (a plain object with those fields, plus `messageId`); (b) read `rollSaveWithReactions` (`combat-base-reactions.mjs`, ~944) and how it reads "the last message's `context.outcome`"; the plan's change is to read the card by id (`game.messages.get(messageId)`); (c) check each `createChatMessage` consumer (`isAiSource`, the save and damage handlers, `grep -rn createChatMessage scripts/`) tolerates a **player-authored** card (the card is created on the player's client, like a sheet roll; owner may overrule), and list any that does not; `createMessage:false` callers stay digital in this slice.
- [ ] **Step 2: Write the failing tests** (pure, with `deps`, no Foundry): the request carries only UUIDs and plain data; reply read by id; timeout falls back once; Override falls back once; closed dialog (`roll: null`) falls back; a malformed reply is no answer; a late reply is ignored; a non-serialisable argument runs digitally with one console note; an AI actor never sends; a blind or secret roll never sends; poison-style numeric `dc` stays a number. Fixtures in the live shape: `actor.uuid` and `token.actor.uuid` strings, `modifier.toObject()` as the system emits it, `degreeOfSuccess` a number 0-3 (the ops-verifier confirms each with a read-only live query; record the shapes on the ticket). Add the compendium-shaped counterpart (an actor with no `uuid`) as the fallback case. Run `npx vitest run tests/roll-statistic-for-actor.test.mjs`: FAIL.
- [ ] **Step 3: Implement** the leaf and the player-side handler (a handler on a client that is not the target user does nothing; on the target it rebuilds, rolls, replies once).
- [ ] **Step 4:** Run the Step 2 command, `tests/roll-for-actor.test.mjs`, `tests/roll-for-actor-ui.test.mjs`, the module-load test (`grep -ln "module-load\|safeRegister" tests/*.test.mjs`) and the scan guards. PASS. **Commit** `feat(#2863): rollStatisticForActor relays system rolls`.

---

### Task 6: Migrate the statistic-roll sites for player-owned actors

**Files:**
- Modify (call-throughs; `dungeon-combat.mjs` stays call-through lines only): `scripts/combat-primitives.mjs` (`rollSkillAgainstDc` ~3092; the stealth and perception rolls ~104 and ~113), `scripts/combat-base-reactions.mjs` (`rollSaveWithReactions` ~944 and the roll at ~2034), plus every other `statistic.roll()` that rolls a **save or skill for a player-owned actor**: the Step 1 list (from `grep -n "\.roll(" scripts/*.mjs`; at planning time these included `combat-ability-reactions.mjs` ~527, `combat-leaves.mjs` ~2494 and ~4061, `combat-leaves-4.mjs` ~5218, `combat-spell-executors.mjs` ~287, `dungeon-strike-riders.mjs` ~257, `giant-ant-army.mjs` ~184, `hazard-reaction-runtime.mjs` ~235, ~498 and ~539, `puzzle.mjs`, `sacred-defense.mjs`, `skill-challenge.mjs`, `trap-combat.mjs` ~151, ~192 and ~308).
- Test: each file's existing tests, `tests/roll-statistic-migration.test.mjs` (new)

**Not migrated here (stay digital by design):** strike and spell attack `variant.roll()` calls, damage rolls pf2e evaluates (`.damage()`), AI and NPC actors, blind and secret rolls (`allowInteractive:false`), module-internal rolls (recharge, durations, ids, shuffles). They are a later slice after the second-client live gate.

- [ ] **Step 1 (read, worker):** produce the site list with, for each, the actor it rolls for, whether it is a save/skill/perception (migrate) or an attack/damage (leave), and whether it passes `createMessage:false` (leave). Record it on the ticket as the checklist, with the `hazard-reaction-runtime.mjs` sites checked for the `svc.suppress` wrapper (the helper must run inside or around it unchanged).
- [ ] **Step 2: Write the failing migration test** over the checklist: for each migrated site, a player-owned actor with an opted-in online owner emits one `statisticRollRequest` with the right `statistic` string and none for an AI actor; every site's existing tests stay unmodified. Run `npx vitest run tests/roll-statistic-migration.test.mjs`: FAIL.
- [ ] **Step 3: Migrate** each site to `rollStatisticForActor(actor, slug, args)`. `rollSaveWithReactions` switches to reading its card by `messageId` on the relayed path (the local path is unchanged).
- [ ] **Step 4:** Run Step 2's command and the touched files' existing tests (named files only), the source-pin tests of every edited script and the scan guards. PASS. **Commit** `feat(#2863): migrate save and skill rolls to rollStatisticForActor`.

---

### Task 7: Wiring check, architecture and the live gate

**Files:**
- Modify: `docs/architecture.md` and the `GROUPS` list in `tools/generate-architecture-graph.mjs` (via `update-architecture-docs`: `roll-for-actor.mjs`, `roll-statistic-for-actor.mjs`, their importers, the socket channel and the two message families); the generated graph block is left to CI
- Test: `tests/roll-for-actor-wiring.test.mjs` (new)

- [ ] **Step 1: Write the failing wiring test** (the wiring-red requirement): `rollSkillAgainstDc` and `rollSaveWithReactions` with a player-owned, opted-in, online owner emit one `statisticRollRequest` for that user and none for an AI actor. Run: FAIL before Tasks 5 and 6, PASS after.
- [ ] **Step 2: Refresh the architecture docs;** run each mutation of the Mutations list once by hand and note it on the ticket.
- [ ] **Step 3 (live gate, ops-verifier in the "zz scratch scope", needs a second client with a Manual d20 and owner-confirmed for any Foundry write):** (a) a save and a skill check for the player's character prompt the player, the entered value is used and marked "rolled by hand", and the card reaches the GM code by id; (b) after 60 seconds with no answer the roll falls back with the chat line; (c) the tracker Override resolves a pending roll; (d) an AI actor's save is unchanged; (e) the live shapes (`actor.uuid`, `modifier.toObject()`, `degreeOfSuccess`) match Task 5's fixtures. **No slice merges as done without this run on both a save and a skill check.** The worker never runs live checks. Record on the ticket.
- [ ] **Step 4: Commit** `feat(#2863): wiring and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2863, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** two new `scripts/` leaves (`roll-for-actor.mjs`, merged, and `roll-statistic-for-actor.mjs`) imported by about 29 files (module-built rolls) and the save/skill call sites, and two socket message families on the existing module channel (`physicalDice-*`, `statisticRollRequest`); Task 7 refreshes `docs/architecture.md` prose and `GROUPS`.
- **Deployment impact:** `scripts/`, `lang/` changes: world reload after the update, no restart, no `ops` ticket. A second connected client is needed to verify.
- **Verification (live, ticket to `verification`):** Task 7 Step 3, by the ops-verifier.
- **Owner-review points:** (1) the 60-second default with a digital fallback (the spec's call); (2) the file-by-file migration, with the central paths first; (3) this plan's mechanism: the roll is evaluated on the player's own client with their own dice configuration and returned, instead of building a roll from entered values (the fallback if Task 1 Step 1 finds the built-in prompt unavailable).
- **Ordering:** touches 29 files including the shared `dungeon-combat.mjs` and `combat-leaves*.mjs` seams, so it conflicts with nearly every other open plan: dispatch it alone on a quiet queue, or per file after the helper lands (Tasks 1 and 2 first). #2448 (rolled durations) picks up this seam if it lands first.

## Changes at execution (#2863)

- **Task 1 live gate, read-only parts (live GM client, Foundry 14.371):** `Roll#evaluate` accepts `allowInteractive` (default true); `CONFIG.Dice.fulfillment.methods` is `mersenne` and `manual` (manual is interactive); `core.diceConfiguration` is `{}` and `defaultMethod` is `""`; unevaluated `CheckRoll`, `DamageRoll` and `Roll` round-trip through `toJSON` and `Roll.fromData` with class and options intact (a `DamageRoll` serialises as `{2d6+3[slashing]}`). Still open and needing a second connected player client: that the roll prompts the player's own dialog under a manual method, and that the dialog refuses an out-of-range entry. Task 2's player-side handler waits for that.
- **Task 1 as built (first PR):** `scripts/roll-for-actor.mjs` carries the helper, the pending list, the override, a reply validator (class, evaluated, finite total, every die result an integer in 1..faces) and the GM-side socket listener; `module.mjs` registers `physicalDice` (client, default false) and `physicalDiceTimeoutSeconds` (world, default 60, minimum 10) and the listener; `lang/en.json` has the strings. The `physicalDice-state` announcement and the player-side request handler stay in Task 2.
- **Task 2 as built:** the player-side `handlePlayerRequest` (rebuild, evaluate with the player's own configuration, reply once; `roll: null` when closed or failed; a `physicalDice-cancel` for the id suppresses the reply), `announcePhysicalDiceState` (at connect, on setting change, and when the GM sends `physicalDice-state-request` at its own ready), the pending listener, and `scripts/ui/physical-dice-tracker.mjs` (the GM's "waiting for <player>'s dice" line and Override button, one `renderCombatTracker` hook registered from `module.mjs`). Both settings are now shown in the settings dialog. A cancelled request cannot close the player's open Foundry dialog (no API for it); its late answer is dropped on both sides. Open until the second-client live gate: whether a manual method prompts the player's own dialog from a rebuilt roll, and whether closing it reaches `roll: null`.

## Changes at planning (2026-12-29 amendment)

- Tasks 3-5 amended per the owner's option 2: Task 3 and 4 keep module-built rolls only (slices 1-2 of Task 3 merged); new Tasks 5 (the `rollStatisticForActor` leaf and the player-side handler), 6 (migrating the save, skill and perception sites) and 7 (the old Task 5: wiring, architecture, live gate). Attack and damage statistic rolls are out of scope until a later slice after the second-client gate.
- The two assumptions flagged by the spec stay open for the owner: the card is player-authored (Task 5 Step 1c checks every consumer), and a non-serialisable argument falls back to a digital roll rather than being dropped.
- Task 5 depends on nothing unmerged: it builds on the merged `roll-for-actor.mjs` (Tasks 1-2).
