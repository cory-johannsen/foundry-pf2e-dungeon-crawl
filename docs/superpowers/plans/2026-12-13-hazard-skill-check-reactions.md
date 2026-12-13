# Hazard Reactions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Six hazard reactions fire from the events the module can see: Steam Jet (a failed skill check by a creature in the Steaming Fields), Topple on the Apple Turnover (a failed detection check), the Viper Urn (the trip wire) and the Toppling Shelves (an attack that does not destroy it, chaining to a neighbouring shelf), Spew Toxins (a visible living creature entering, or a failed Stealth check) and Toss (a skill check to disable the By the Horns hazard).

**Architecture:** A reviewed table `data/hazard-reactions.json` read by a new `scripts/hazard-reactions.mjs` (entries matched by hazard name, reaction name and description hash; pure trigger matchers and resolvers), wired into the existing trap machinery in `scripts/trap-combat.mjs` (`triggerTrap`, `handleTrapTokenMove`, `attemptTrapDisableForScene`) and one new chat-message handler for skill-check and attack events; resolution reuses `triggerTrap`'s basic-save branch where the text parses and small resolvers where it does not.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-hazard-skill-check-reactions-design.md`; builds on #135/#839/#884/#755/#753 (`scripts/trap-combat.mjs`, `scripts/trap-mechanics.mjs` `parseBasicSaveAction`, `resolveAreaTargets`, `rollTrapDetection`, `attemptTrapDisableForScene`) and the chat-message handlers beside `handleSkillCheckForReactions` (`dungeon-combat.mjs` ~5764).

## Global Constraints

- **Pins (hazard name, reaction item name and `descriptionHash`; a changed text disables the entry and whispers the GM as `triggerTrap` does for an unparsed hazard):**

| Entry key | Hazard (pack) | Reaction item | `descriptionHash` |
|---|---|---|---|
| `steam-jet-5-6` | Steaming Fields (5-6) (`pfs-season-1-bestiary/1-24`), level 7, Survival DC 26 to disable | Steam Jet | `029513ccff4576` |
| `steam-jet-7-8` | Steaming Fields (7-8), level 9, Survival DC 30 | Steam Jet | `1e9c1bc8bdb201` |
| `topple-apple-turnover` | Apple Turnover (`pfs-season-6-bestiary/6-03`), level 3, Stealth DC 10 | Topple | `19947e31445f02` |
| `topple-viper-urn` | Viper Urn (`troubles-in-otari-bestiary`), level 1, has the Shattering Urn melee Strike | Topple | `011544eb3a4b79` |
| `topple-toppling-shelves` | Toppling Shelves (`gatewalkers-bestiary/book-2`), level 4, HP 30, AC 18 | Topple | `0b0f89ce724b27` |
| `spew-toxins` | Toxic Furnace (`crown-of-the-kobold-king-bestiary`), level 6, complex, HP 56, Boiling Toxin melee | Spew Toxins | `1e622fc9b03694` |
| `toss-by-the-horns` | By the Horns (`myth-speaker-bestiary/book-3-titanbane`), level 10, complex | Toss | `08077e8063e6a4` |

Hashes computed by the planner with `descriptionHash` on the 8.7.2 pack (Steam Jet's DC 24/27 are in the `@Check[reflex|dc:24|basic]` of the item text; the spec's disable DCs are the pack's 26/30, the planner reading the pack, recorded here); the worker re-prints them in Task 1 Step 1. All reaction items are `actionType` reaction, level as in the table. Each entry carries a `reviewer` note.
- **Entry shape:** `{ key, hazard: "<name>", reaction: "<item name>", descriptionHash, trigger: { kind, ... }, resolve: { kind, ... }, notes: [...], reviewer }`, validated like `data/npc-corpse-abilities.json` (`validateHazardReactionTable`, a bad entry is dropped with a logged problem, the rest still load); `hazardReactionsFor(hazardActor)` returns the entries whose hazard and item text match (name match on the hazard actor and item, hash on the item's description).
- **Triggers, each from an event the module already sees (the spec's confirm-how-each-is-reported question, answered by the planner from the code):**
  - `skillCheckFailed` (Steam Jet): a new handler on `createChatMessage` (beside `handleSkillCheckForReactions`, active GM only) for a skill-check card (`flags.pf2e.context.type === "skill-check"`, outcome `failure` or `criticalFailure`, not secret) whose speaker token sits **inside the hazard's footprint** (`classifyTrapMove(trapFootprint, moverFootprint) === "trigger"`-style overlap via `footprint`). Any skill counts (the module cannot tell "to navigate"; card note: "discard this if the check was unrelated"). Spent once: the hazard's `trapTriggered` flag is the existing latch for a one-shot, but Steam Jet is a repeatable field: it is **not** marked spent; a per-creature, per-round latch (`hazardReactionLatch` flag `{ round/worldTime, tokenId }`) prevents a second jet from the same card.
  - `detectionFailed` (Apple Turnover Topple): in `handleTrapTokenMove`'s detection branch (~640) the secret Perception result is already available (`result.detected`): when it is false for a party token the entry fires for that token, once per hazard per creature (the `trapDetectionRolls` flag already records who has rolled).
  - `tripWire` (Viper Urn Topple): the existing overlap trigger (`isTrigger` branch); the urn's own Strike already runs through `triggerTrap` (the hazard has one ready melee Strike and a parseable disable check), so this entry only adds the card note for the Viper ("the urn releases a Viper into the square; place it by hand") and a pin check; no new event.
  - `attackNotDestroyed` (Toppling Shelves Topple): a Strike attack-roll card (`context.type === "attack-roll"`) whose target token is a `trapHazard` shelf: fires once the attack has resolved without destroying the shelf: a miss (immediately) or a hit after its damage is applied while the shelf's HP stays above 0 (an `updateActor` HP hook on the hazard actor, `hp.value > 0` after a decrease); a hit that destroys it does not fire. Touch/Shove is a card note.
  - `entersRoom` and `stealthFailed` (Spew Toxins): a visible living creature entering the room: the module's room-entry event (Task 3 Step 1 names it, expected `updateToken` into the hazard's room footprint; a party token within the hazard's room, visible per the detection matrix) and a failed **Stealth** skill-check card by a creature **Hidden from the furnace** (`stealth` in `context.options` or `statistic`; the `hidden` state read from the detection matrix) with total below DC 25.
  - `disableAttempt` (Toss): the existing disable-attempt entry point, `attemptTrapDisableForScene` (fires on **any** result of the skill check, before the check resolves its own outcome); "reaches its head" is a card note.
- **Resolution (each through the existing machinery):**
  - **Steam Jet** and **Toppling Shelves**: through `triggerTrap` (the #839 basic-save branch): Steam Jet `@Damage[(2d6+6)[bludgeoning],(2d6+6)[fire]]` with `@Check[reflex|dc:24|basic]` in a 30 ft area; the damage grammar in `parseBasicSaveAction` does not accept the parenthesised `(2d6+6)` term (`^\d+d\d+\[` only), so **Task 1 extends the damage-term regex to `^\(?\d+d\d+([+-]\d+)?\)?\[`** (the formula keeps the modifier; the roll uses the whole term) with tests, and the Shelves `(4d8+10)[bludgeoning]` follows; Shelves is basic Reflex DC 25, a 10 ft area (`parseAreaFeet` reads "10-foot-by-10-foot"; the worker confirms the area value it returns), Prone on a critical failure (`proneOnCritFail`), and the area becomes difficult terrain (a `terrain` zone through `prose-zones.mjs` `createZone` with `terrain: { kind: "difficult" }`, the existing terrain behaviour; Task 2 Step 1 reads the zone params other terrain zones use).
  - **Apple Turnover:** Reflex **or** Fortitude, the creature's choice, DC 19: resolver `resolveChoiceSave`: the module has no human choice for a hazard, so each affected creature rolls its **better** save modifier (higher `saves.<x>.mod`; a player's choice is thereby approximated, **owner-review point**), a failure applies Clumsy 1 as an effect with unlimited duration tagged `endsWithAdventure` (the module has no adventure-end sweep: Task 2 Step 1 finds the existing "rest of the adventure"/run-end cleanup, `sweepLooseNpcActors` neighbours, or leaves the effect in place with a card note; the spec says "persistent effect"). Affected creatures: the failing token only (a PC who failed the Perception check; the spec's "those caught"). The "1 AP accrual" is left out.
  - **Viper Urn:** `triggerTrap` as today (Strike); note only.
  - **Spew Toxins:** the furnace's Boiling Toxin melee Strike against the triggering creature through `triggerTrap`'s strike branch (the hazard's ready strike); `triggerTrap` is complex-hazard-blind (the existing automatable filter excludes complex hazards from room selection, but a hand-placed or customised one can be triggered): the plan calls `triggerTrap` directly from the entry, not through the classification.
  - **Toss:** Fortitude DC 29 against `(2d12+13)[bludgeoning]`: resolver `resolveDegreeSave` with the text's degrees: critical success unaffected, success half, failure full and Prone, critical failure double, Prone and the persistent bleed the text names (`@Damage[1d12[persistent,bleed]]`; the worker reads the exact term in Task 3 Step 1; the persistent damage uses the `persistent-damage` condition shape `system.persistent { formula, damageType }`). The area ("creatures in the area"): the triggering creature only; owner-review point (the pack gives no area).
- **Initiative (spec point 4, "plan confirms trap combat does it"):** the planner searched `scripts/` for a hazard rolling initiative (`trap`/`hazard` with `rollInitiative`) and found **none**: complex hazards are excluded from automation and no code adds a hazard combatant. So Spew Toxins and Toss resolve their damage and then **post a GM whisper "the hazard rolls initiative: add it to the combat by hand"**; automating a hazard joining a fight is separate work, reported to the specifier for the reporter.
- **Chain (Toppling Shelves):** after a shelf's area resolves, every other not-yet-triggered `trapHazard` token with the same hazard name whose footprint overlaps the crash area (10 ft square on the side opposite the trigger: the module uses the resolved area, `resolveAreaTargets` geometry; the worker names the geometry helper) triggers its own Topple through the same entry, with a depth guard (visited set of hazard actor ids).
- **Latches and safety:** each entry fires at most once per (hazard, creature, trigger event); a hazard with `trapDisabled` never fires; every handler is wrapped (never throws into the chat pipeline); only the active GM resolves.
- Left out (spec): the Viper Urn's Viper spawn, the "to navigate" distinction, touch or Shove on the shelf, the Apple Turnover's AP accrual, the hazard joining initiative (note).
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2311, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. The Task steps 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| hazard actor | `type: "hazard"`, `system.details.level.value`, `isComplex`, `disable`, `attributes.stealth.value`, `hp`, `ac`; reaction as an `action` item (`actionType.value: "reaction"`) | `hazardActor.system.details`, `hazardActor.items` (Collection), `system.actions` (Array of prepared strikes); `getFlag(MODULE_ID, "trapTriggered" / "trapDisabled" / "trapDetected")` |
| hazard token | n/a | `scene.tokens` entries with flag `trapHazard`; `footprint(token, gridSize)` `{ gx, gy, gw, gh }` |
| skill-check card | n/a | `message.flags.pf2e.context { type: "skill-check", options, outcome, statistic }`, `message.speaker { scene, token }`, `rolls[0].total` |
| attack card | n/a | `context { type: "attack-roll", outcome, target: { token } }`; the hazard's HP at `actor.system.attributes.hp.value` |
| the detection result | n/a | `rollTrapDetection` returns `{ total, dc, outcome, detected }` |
| basic save text | `@Check[reflex|dc:24|basic]`, `@Damage[(2d6+6)[bludgeoning],(2d6+6)[fire]]` | `parseBasicSaveAction` output `{ save, dc, damage, areaFeet, proneOnCritFail, unparsedText }` |
| Clumsy | condition item | `actor.increaseCondition("clumsy")` or an effect granting it (`GrantItem inMemoryOnly`) |

Type branches: a failed vs successful skill check; a creature inside vs outside the footprint; a hit that destroys vs does not destroy the shelf; a visible vs hidden creature; Reflex vs Fortitude choice; each degree of Toss; a disabled hazard. Each is in the tests, with live-shaped cards and hazard actors beside the compendium shape.

## Review Focus

- Each hazard fires only from its own trigger event and never from a success, an outside creature or a disabled hazard (Tasks 2, 3).
- Steam Jet and the Shelves resolve as basic Reflex over their areas with the right damage and Prone only on a critical failure (Tasks 1, 2).
- The Shelves do not fire on an attack that destroys them and chain once into a neighbouring shelf, never in a loop (Task 2).
- The Apple Turnover applies Clumsy 1 only on a failed save, to the creature that failed detection (Task 2).
- Toss applies the four degrees; the Toxic Furnace Strikes the triggering creature (Task 3).
- A drifted reaction text disables its entry and whispers the GM (Task 1).

## Planner findings

- **`parseBasicSaveAction` rejects the parenthesised damage terms** Steam Jet and the Shelves use; the plan extends the grammar.
- **Steam Jet's trigger is an ordinary skill-check card** by a creature in the footprint, a repeatable field, so it needs a per-creature latch rather than the one-shot `trapTriggered` flag.
- **The detection branch already holds the failed Perception result,** so the Apple Turnover needs no new event.
- **No code makes a hazard roll initiative:** the plan whispers the GM rather than claiming it (spec point 4's confirmation answered no).
- **The Apple Turnover's save is a creature's choice:** approximated by the better save; flagged.
- **Toss and Spew Toxins are complex hazards:** the module's automation filter excludes them, so these entries call `triggerTrap`/resolvers directly.

---

### Task 1: The table, the matcher and the damage grammar

**Files:**
- Create: `scripts/hazard-reactions.mjs` (`validateHazardReactionTable`, `loadHazardReactionTable`, `hazardReactionsFor`, pure trigger matchers `skillCheckTriggers`, `resolveChoiceSave`, `resolveDegreeSave`, `shelfChain`), `data/hazard-reactions.json`
- Modify: `scripts/trap-mechanics.mjs` (`parseBasicSaveAction` damage grammar)
- Test: `tests/hazard-reactions.test.mjs` (new), `tests/trap-mechanics.test.mjs`

**Interfaces:**
- Produces: `hazardReactionsFor(hazardActor, table?) => [entry]` (hazard and item name plus hash match; a drifted hash returns none and whispers once); `parseBasicSaveAction` accepting `(NdM+K)[type]` terms; pure `resolveDegreeSave(outcome, spec) => { multiplier, prone, persistentBleed }` and `chooseBetterSave(actor) => "reflex" | "fortitude"`.

- [ ] **Step 1 (live gate, worker, read-only):** re-print the seven hashes; on the live world print each of the six hazards' items and `parseBasicSaveAction` of the Steam Jet, Shelves and Toss texts; record on the ticket.
- [ ] **Step 2: Write the failing tests:** the table validates and a bad entry is dropped with a problem; each real hazard matches its entry and a drifted description hash matches none (whispered once); `parseBasicSaveAction` now parses the Steam Jet text (two parenthesised terms, DC 24, 30 ft) and the Shelves text (DC 25, area, Prone on a critical failure) and still rejects an unrecognized shape; `resolveDegreeSave` for the four Toss degrees; `chooseBetterSave` picks the higher modifier; `shelfChain` returns the neighbouring shelf tokens in the crash area and never the same token twice. Fixtures carry live-shaped hazard actors (items Collection, prepared strikes) beside the pack shape.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/hazard-reactions.test.mjs tests/trap-mechanics.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass, then the neighbours** (the #839/#884 trap tests; name the real files). PASS.
- [ ] **Step 6: Commit** `feat(#2311): hazard reaction table and the parenthesised damage grammar`.

---

### Task 2: Steam Jet, the Apple Turnover, the Viper Urn and the Toppling Shelves

**Files:**
- Modify: `scripts/trap-combat.mjs` (`handleHazardSkillCheck` for `skillCheckFailed`, the detection branch of `handleTrapTokenMove` for `detectionFailed`, the Viper Urn note on the overlap trigger, `handleHazardAttack` and the HP hook for `attackNotDestroyed`, `resolveChoiceSave`'s Foundry half, the shelf difficult-terrain zone and chain), `scripts/module.mjs` (register the handlers beside `handleSkillCheckForReactions`), `lang/en.json` (the card notes)
- Test: `tests/trap-combat-hazard-reactions.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `handleHazardSkillCheck(message, deps?)`, `handleHazardAttack(message, deps?)`, `handleHazardHpChange(actor, changes, deps?)`: each never throws, active GM only, one fire per (hazard, creature, event) through the `hazardReactionLatch` flag.

- [ ] **Step 1 (live gate, worker, read-only):** with the owner's agreement, on a scratch scene confirm a skill-check card's `context.statistic` and `speaker.token`, an attack-roll card's `context.target`, the `updateActor` HP-change shape on a hazard, and the terrain-zone params other difficult-terrain zones use; find the "rest of the adventure" cleanup; record on the ticket.
- [ ] **Step 2: Write the failing tests:** a failed skill check by a token inside the Steaming Fields footprint fires Steam Jet (basic Reflex, 30 ft, both damage types) with the unrelated-check note and a success, an outside token and a second card the same round do not; a failed detection check fires the Apple Turnover for that token only (Reflex or Fortitude by the better modifier, DC 19, Clumsy 1 on a failure, nothing on a success) and a success does not; the trip wire overlap on the Viper Urn still fires the Strike and adds the Viper note; an attack that misses the shelf fires Topple at once, a hit that leaves it above 0 HP fires it after the damage, a hit that destroys it does not; the shelf resolves basic Reflex DC 25 over the area with Prone on a critical failure, leaves difficult terrain and chains once into a neighbouring shelf (a visited set stops a loop); a disabled hazard never fires. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/trap-combat-hazard-reactions.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass, then the neighbours** (`tests/trap-combat*.test.mjs`). PASS.
- [ ] **Step 6: Commit** `feat(#2311): Steam Jet, Apple Turnover, Viper Urn and Toppling Shelves reactions`.

---

### Task 3: Spew Toxins, Toss, architecture and version

**Files:**
- Modify: `scripts/trap-combat.mjs` (`entersRoom` and `stealthFailed` handlers for Spew Toxins, the `disableAttempt` hook in `attemptTrapDisableForScene`, `resolveDegreeSave`'s Foundry half, the initiative whisper), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/trap-combat-hazard-reactions-2.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `handleHazardRoomEntry(tokenDoc, changes, deps?)`, the `stealthFailed` branch of `handleHazardSkillCheck`, and the `disableAttempt` call before `rollTrapDisableAttempt` resolves; each never throws.

- [ ] **Step 1 (live gate, worker, read-only):** name the module's room-entry event and how a creature's visibility to the furnace is read (the detection matrix, `canTargetState`); read Toss's persistent-bleed term; confirm no code adds a hazard to combat; record on the ticket.
- [ ] **Step 2: Write the failing tests:** a visible living party creature entering the furnace's room fires Spew Toxins (the Boiling Toxin Strike against it through `triggerTrap`) and a defeated, hidden or non-living one does not; a failed Stealth check below DC 25 by a creature Hidden from the furnace fires it and a success does not; the hazard-initiative whisper is posted once; a disable skill check on By the Horns fires Toss before the check resolves, on a success as well as a failure; Toss applies the four degrees (unaffected, half, full and Prone, double and Prone and persistent bleed); a disabled hazard never fires; every handler swallows an error. Fixtures use live shapes.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/trap-combat-hazard-reactions-2.test.mjs` FAIL.
- [ ] **Step 4: Implement.** Run `update-architecture-docs` (the new `scripts/hazard-reactions.mjs` and its imports go into `docs/architecture.md` in the same PR).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/hazard-reactions.test.mjs tests/trap-mechanics.test.mjs tests/trap-combat-hazard-reactions.test.mjs tests/trap-combat-hazard-reactions-2.test.mjs` plus the other trap tests (`ls tests | grep trap`); PASS; one full suite on the branch before the PR.
- [ ] **Step 6: Commit** `feat(#2311): Spew Toxins and Toss (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2311, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** yes: a new `scripts/hazard-reactions.mjs`; Task 3 refreshes `docs/architecture.md` in the same PR.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** on a scratch scene place each hazard: a failed skill check in the Steaming Fields fires a basic Reflex steam jet; a failed detection near the Apple Turnover rolls the choice save and a failure leaves Clumsy 1; the trip wire on the Viper Urn fires the urn Strike with the Viper note; an attack that does not destroy the Toppling Shelves drops it on the area (Prone on a critical failure, difficult terrain) and chains into a neighbour; a creature entering the Toxic Furnace's room is Strike by the vent and the GM is told to roll initiative; a disable check on By the Horns fires Toss by degree.
- **Owner-review points:** (1) Steam Jet over-triggers on any failed skill check in the field (the cost of not knowing a check's purpose); (2) the Apple Turnover's save choice is approximated by the better save; (3) Toss affects the triggering creature only; (4) no hazard rolls initiative today, so Spew Toxins and Toss whisper the GM; (5) Clumsy 1 "for the rest of the adventure" depends on the cleanup Task 2 Step 1 finds.
