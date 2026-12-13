# Change Characters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an AI Taljjae (the seven personas and the plain Taljjae) use Change Characters: swap the persona items for the next mask, heal 25 HP (never above max), keep the cycle record (worn mask, worn this cycle, broken), once per round; and use Second Act (free, at turn start with 200 or fewer HP) to run the same change without spending the action or the once-per-round recharge.

**Architecture:** A pure `scripts/change-characters-logic.mjs` (mask list, cycle, next-mask choice, persona item diff, record helpers) and a Foundry-touching `scripts/change-characters.mjs` (pack read, item swap, heal, record write, candidate and Second Act hook). The persona items come from the pf2e pack stat blocks: a persona's own items are those of `Taljjae (The X)` whose names are not in the plain `Taljjae` block (which is exactly the shared set). Persona items the module adds carry a flag so only they are removed.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-change-characters-design.md`; builds on the NPC self-ability candidates (`npcSelf`), the once-per-round recharge precedent (`rechargeFormula: "1"`, `parseTimedTeleport` in `scripts/npc-move-parse.mjs`) and the start-of-turn gate used by `turnStartOnly` entries (`nearbyCandidate`). Exit Stage is #2458 and reads this plan's `broken` list.

## Global Constraints

- Pinned items (`descriptionHash` of the 8.7.2 text, identical in all eight stat blocks): Change Characters **`0550bf1aecd60c`**, Second Act **`04b21eab630284`** (Exit Stage `1f0d8cb8e4e01f`, for #2458). A text that does not match is never offered.
- Masks: the creature's own equipment items named `Taljjae's Mask (The Beast|General|Grandmother|Hermit|Hero|Nobleman|Wanderer)`, in the item order of the actor. Personas map to the pack actors `Taljjae (The <Persona>)` in `Compendium.pf2e.lost-omens-bestiary`; the plain `Taljjae` has no persona items.
- Shared items never removed or added: Whirling Sash, Goblinfire, Exit Stage, Jelly Gluttony, Jelly Sense, Change Characters, Prop Master, Second Act and the seven mask items. Persona items by the compendium (checked): Beast: Claw, Jaws, Knockdown, Rend. General: Attack of Opportunity (Special), Glaive, Masterful Engagement. Grandmother: the spellcasting entry Spontaneous Divine Spells, its 11 spells and Gentle Facade. Hermit: Prepared Divine Spells, its 13 spells and Flexible Counterspell (15 items; the first draft said 12 spells, a miscount found against the pack). Hero: Cometfall Arrow, Double Shot, Longbow. Nobleman: Covetous Confiscation, Parasitic Healing. Wanderer: Innate Divine Spells, its three constant spells, Circling the Kingdom, Constant Spells, Sneak Attack, Staff, Waypoints.
- Record: actor flag `flags.pf2e-dungeon-crawl.changeCharacters = { worn: <mask name or null>, wornThisCycle: [mask names], broken: [mask names], uses: { <item name>: <remaining uses> } }` (one per token's actor). Starting `worn`: the persona the actor was built from (the `(The X)` in its name, else the persona whose own items it holds, else `null` for the plain Taljjae).
- Next mask: candidates are the unbroken masks not in `wornThisCycle` and not the current one; a change adds the removed mask to `wornThisCycle`; when every unbroken mask is in `wornThisCycle` the list resets to empty before choosing (candidates then: unbroken masks other than the one worn). The choice is the candidate whose persona has the most usable options this turn (`usableOptions(persona)` injected: ready Strikes, castable spells and actions the new items would give), the first in mask order on a tie; broken masks never; none means the ability is not offered.
- The change: 1 action, stance trait, once per round (a one-round recharge `1` on the ability's slug); heals 25 capped at max HP; removes the old flagged persona items and adds the new persona's from the pack with the flag `flags.pf2e-dungeon-crawl.personaMask = <mask name>`; active effects persist (never touched); limited-use counts persist (before removal each persona item's remaining `frequency.value` is stored in `record.uses` by name and restored when it is re-added; recharge timers are keyed by ability slug and are untouched).
- Second Act: a free action at the start of the agent's turn (nothing done yet this turn) with HP at or below 200; it runs the same change without spending an action. **CHANGED (dispatcher, RAW): Second Act's change DOES spend Change Characters' once-per-round recharge** (an ability's frequency limits every use of it, and "Taljjae Changes Characters" is Taljjae using Change Characters): it needs the recharge ready at turn start, sets the same one-round recharge, and the 1-action Change Characters is then not offered that round. It is not offered when no mask is available.
- Left out: Exit Stage itself (#2458; this plan exports `markMaskBroken(actor, mask)` and reads `broken`), understudy and mask repair effects.
- Runtime change (`scripts/`): world reload, no restart. NO hand version bump: the merge-time assign-version job (#2386) versions the merge. As built there is no `data/` table: the two pins are constants in `scripts/change-characters-logic.mjs`. (The plan's file locations moved: the offer is in `computeNpcSelfEntries`, the executor in `executeNpcSelfCandidate`, the turn-start call in `emitTurnStart` via `registerTurnStartFeatDeps`; the combat core was decomposed.) This plan PR is docs-only. "Refs #2130, stays open".

## Live shape of the fields read

Compendium checked in `~/pf2e-data` (all eight stat blocks: level 18, 400 HP, Change Characters `actionType: action`, `actions.value: 1`, traits `["stance"]`, `frequency: { max: 1, per: "round", value: 1 }`; Second Act `actionType: free`, no frequency; masks `type: equipment` with traits invested/magical). Task 1 Step 1 is the worker's read-only live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| items on the actor | `items[]` plain objects | `actor.items` an `EmbeddedCollection` (use `.contents`/iterate; `item.type`, `item.name`, `item.flags`) |
| frequency | `{ max: 1, per: "round", value: 1 }` | `item.system.frequency` on the prepared item; `value` may be absent (treated as max), never the cycle's source of truth |
| HP | `system.attributes.hp.max: 400` | `actor.system.attributes.hp.value` and `.max` Numbers; heal by `actor.update({ "system.attributes.hp.value": ... })` |
| the pack documents | `Taljjae (The X)` actor JSON | `game.packs.get("pf2e.lost-omens-bestiary")` index entry found by name, then `pack.getDocument(id)`; items via `doc.items.contents` then `.toObject()` for creation |
| flags | n/a | `actor.getFlag(MODULE_ID, "changeCharacters")` returns a plain object; item flag via `item.getFlag(MODULE_ID, "personaMask")` |
| masks on a spell-casting persona | spell items carry `system.location.value` = the entry's `_id` | a re-created spell must keep its entry link: create the spellcasting entry first and remap `location.value` to the new entry id (Task 3 Step 1 confirms on a live actor) |

Type branches: plain Taljjae (no persona), each persona as starting mask; a spellcasting persona (entry plus spells) vs a Strike-only persona; mask list with some masks broken; Set vs Array for any trait list read (`item.system.traits.value` Array). Each is in the tests.

## Review Focus

- The first change leaves the starting mask worn and never returns to it until every unbroken mask has been worn once (Task 1).
- Broken masks are never chosen; nothing to choose means not offered (Task 1).
- Healing never exceeds max HP (Task 2).
- Shared abilities and active effects survive a swap; persona items only are removed (Task 2).
- Second Act fires at 200 HP and below only, at turn start only, and spends the once-per-round recharge like the action; it cannot fire while that recharge is running (Task 3).
- A spellcasting persona's spells stay attached to their entry after the swap (Tasks 2, 3).

## Planner findings

- **The mask contents are fully derivable from the pack**: the plain Taljjae block is exactly the shared set (15 names), and every persona's own items are the difference. Nothing has to be hand-written, so the plan computes the diff at runtime from the pack and a test pins it against the five-line table in Global Constraints.
- **The spec's "persona the token was built from" for the plain Taljjae is `null`**: it holds no persona items, so its first change removes nothing. Task 1 pins this.
- **Frequency per round is a one-round recharge in this module** (`rechargeFormula: "1"`), not the item's own count; Second Act's "ignoring the frequency" is simply not setting that recharge.
- **Limited-use counts** live on the persona items' own `frequency.value` (in the pack only Masterful Engagement carries one; Cometfall Arrow has none; as built a spellcasting entry's spent slots are kept too), which a delete-and-recreate would reset; the plan saves and restores them by name. Recharge timers are keyed by ability slug and need nothing.
- **Spell re-attachment** is the live-shape risk: spells reference their spellcasting entry by id, so a re-created persona must remap the id. Task 3 Step 1 is a live gate.

---

### Task 1: The pure logic

**Files:**
- Create: `scripts/change-characters-logic.mjs`
- Test: `tests/change-characters-logic.test.mjs` (new)

**Interfaces:**
- Produces: `MASK_NAMES` (the seven `Taljjae's Mask (The X)` names in pack order); `personaOfMask(maskName)`; `startingMask(actor)`; `masksOf(items)`; `nextMask(record, masks) => { mask, record } | null` (applies the cycle and reset rules, returns the record with the old mask appended to `wornThisCycle`; null when nothing is available); `chooseMask(candidates, usableOptions) => mask`; `personaItemNames(personaDocItems, plainDocItems) => string[]` (names in the persona block not in the plain block); `markMaskBroken(record, mask) => record`; `secondActAvailable(actor, turnState)` (HP at or below 200, nothing done yet this turn).

- [ ] **Step 1 (live gate, worker, read-only): *(Pack index and stat blocks read by the worker (hashes, frequency, Hermit = 13 spells); the live item-flag read is not done here, left unticked.)*** on the live world print `game.packs.get("pf2e.lost-omens-bestiary").index` entries whose name starts `Taljjae`, one Taljjae NPC's `items` names and item flags, and `actor.items.get(<Change Characters>).system.frequency`. Record on the ticket anything that differs from the table above.
- [x] **Step 2: Write the failing tests:** `personaItemNames` for each persona equals the list in Global Constraints (fixture: pack-shaped item name arrays); `startingMask` for an actor named `Taljjae (The Hero)`, one built from items only, and the plain Taljjae (`null`); `nextMask` from a fresh record never returns the worn mask; after six changes (seven unbroken masks) the seventh candidate set is the one unworn mask, and the eighth change resets the list and excludes only the current mask; with two masks broken the cycle completes after five; all masks broken or only the worn one left returns null; `chooseMask` picks the highest usable-option count, the first in mask order on a tie; `markMaskBroken` adds once; `secondActAvailable` at 200 true, at 201 false, true only when no action has been taken this turn.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/change-characters-logic.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2130): Change Characters logic`.

---

### Task 2: The swap

**Files:**
- Create: `scripts/change-characters.mjs`
- Test: `tests/change-characters.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `changeCharacters(actor, { chooseUsable, loadPersona, worldTime }, deps) => { changed: boolean, mask?, healed?, reason? }`: reads or builds the record, picks the mask with `nextMask`/`chooseMask`, saves `frequency.value` of the old persona items into `record.uses`, deletes the items flagged `personaMask` equal to the old mask (and, for the starting persona, the actor's unflagged persona-only items found by name), creates the new persona's items (from `loadPersona(personaName)`, with the `personaMask` flag, saved uses restored, the spellcasting entry created first and spell `location.value` remapped), heals `min(25, max - value)`, writes the record, posts one chat line naming the mask; any failure restores nothing partially: it reports `{ changed: false, reason }` and posts a GM note.

- [x] **Step 1: Write the failing tests** (fakes for items, the pack and the actor): the first change from The Hero swaps Cometfall Arrow, Double Shot and Longbow for another persona's items and leaves every shared item; healing 25 at 380/400 gives 400 (not 405) and at 100/400 gives 125; the old mask is in `wornThisCycle` and never chosen again until the cycle completes; active effect items are untouched; a persona item's `frequency.value` of 0 survives a swap out and back (saved in `record.uses`, restored); a spellcasting persona's re-created spells point at the new entry id; a Taljjae whose `loadPersona` fails changes nothing and reports; a record with every unbroken mask worn resets as specified; a live-shaped fixture (an EmbeddedCollection stand-in with `.contents`) and a plain-array fixture both work.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2130): Change Characters swap`.

---

### Task 3: Candidate, Second Act and wiring

**Files:**
- Modify: `scripts/change-characters.mjs` (`changeCharactersCandidate`, `secondActAtTurnStart`), `scripts/dungeon-combat.mjs` (offer the candidate in the self-ability vocabulary; execute it with a 1-action cost and the one-round recharge; call `secondActAtTurnStart` where start-of-turn abilities run, the `turnStartOnly` gate), `lang/en.json`
- Test: `tests/change-characters.test.mjs`, `tests/dungeon-combat-change-characters.test.mjs` (new)

**Interfaces:**
- Produces: `changeCharactersCandidate(combat, combatant, item) => { slug, cost: 1, traits: ["stance"], summary } | null` (pinned hash, recharge ready, a mask available); `secondActAtTurnStart(combat, combatant) => Promise<{ ran: boolean }>` (pinned Second Act hash, `secondActAvailable`, then `changeCharacters` without the recharge).

- [ ] **Step 1 (live gate, worker): *(SKIPPED: needs Foundry writes. Ops live-check on a throwaway Taljjae copy; the fail-closed path is covered by tests. The spell `location.value` and prepared-slot id remap are unverified live.)*** after Task 2 is in, on a throwaway copy of a live Taljjae Hermit (never the real one; owner confirmation before any write), run one change and confirm the Hermit's spells re-created under the new entry on a spellcasting persona (swap Grandmother in) and print the item list; delete the copy. Record on the ticket.
- [x] **Step 2: Write the failing tests:** the candidate is offered with the pinned hash and a mask available, not offered with a changed hash, a recharging slug or no mask; executing it spends one action and sets the one-round recharge; a second offer in the same round is absent; Second Act runs at turn start at 200 HP, does not at 201, does not after an action has been taken, and sets the recharge (the 1-action change is then not offered the same round), and does not fire while the recharge is still running; the stance trait is on the candidate (the owner-review stacking question is not enforced).
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus the neighbours (`grep -ln "turnStartOnly\|nearbyCandidate\|buildNpcSelfVocabulary" tests`, name them). PASS.
- [x] **Step 6: Commit** `feat(#2130): Change Characters for AI Taljjae`.

---

### Task 4: Architecture docs and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] **Step 1: Refresh the architecture docs** by `tools/generate-architecture-graph.mjs` (the two files added to its GROUPS, plus a prose paragraph) and commit `docs/architecture.md`.
- [x] **Step 2: (changed) NO version bump** (the merge-time job assigns it); ran the named tests and the shared pins locally, never the full suite.
- [x] **Step 3: Commit.** (Worker: not pushed, no PR.) Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2130, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** two new files and imports from the combat file; Task 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI Taljjae changes persona once per round, heals 25 up to max, never repeats a mask until all unbroken ones have been worn, keeps its shared abilities and a spent use count across a swap, and at 200 HP or fewer changes for free at the start of its turn.
- **Owner-review points:** (1) the "most usable options" next-mask rule is the spec's choice; (2) the stance trait does not stop another stance the same turn (not enforced here); (3) the starting persona of a plain Taljjae is none, so its first change removes nothing.
