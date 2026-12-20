# Choosing Which Party Members Take Part Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Both Generate Encounter dialogs let the GM check which party members take part; the subset's size drives the XP budget, only the checked members become combatants (and, on a new encounter scene, spawn tokens), and everyone still gets the XP and the shared stash gets the loot.

**Architecture:** A small new module `scripts/encounter-participants.mjs` holds the pure pieces (the checklist HTML, reading it, normalizing the id list, filtering members and tokens). The two dialogs render and read it; `generateEncounter`/`generateForces` in `scripts/encounter-generator.mjs` use the subset for `partyMembers` and `partySize` and pass `participants` through `stageCombatForEncounterId` / `startCombatForEncounterId` beside `forces` and `loot`; `createCombat` stores the `participants` Combat flag and passes the ids to `combatantTokens` (`scripts/combat-leaves.mjs` 166), which then keeps only those party tokens. XP and loot code are not changed.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-encounter-party-subset-design.md` (#3078)

## Global Constraints

- Selection: a checkbox per party character (`game.actors.party.members` of type `character`), all checked by default, at least one required (Generate stays disabled / the call refuses with `PF2EDC.Encounter.PartyTooSmall` when none is checked). Per encounter only; nothing is saved between encounters.
- Budget: `partySize` = the number checked (minimum 1) in both dialogs, every budget table, `perForceCaps`, `splitBudget(xpBudget(...))`, `tierForTotal`, `dealEncounter` and the roster call. Party level is unchanged.
- The default (all checked, or no `participants` option) must be byte-for-byte today's behaviour: `participants` null means the whole party and the Combat gets no `participants` flag.
- Left out means: no combatant and no spawned token on a new encounter scene; on an existing scene the left-out token stays put, untouched. No code change to `grantPartyXp` (XP goes to every party character, GM Core p.56) or `moveLootToParty` (shared Party stash). The encounter chat card still lists everyone.
- The dungeon-runner rooms (`originArea`), the journal Encounter block (#1733) and hand-started fights take the whole party and show no checklist.
- Strings in `lang/en.json` and the checklist in `templates/` only if the dialogs use templates (they build HTML in `encounter-forces-dialog.mjs`; follow that). No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Plain-object shape | How checked |
|---|---|---|---|
| party members | `game.actors.party.members`: an Array of Actors (`id`, `name`, `type: "character"`) | same | `generateEncounter` ~594 |
| scene tokens | `scene.tokens` a Collection of TokenDocuments with `actor?.id` | `{ filter }` arrays | `combatantTokens` |
| `participants` flag | `combat.getFlag(MODULE_ID, "participants")`: an Array of actor ids | n/a | new; Task 3 tests |
| `partyActorIds()` | a Set of every party member actor id | n/a | `combat-primitives`; unchanged and still the whole party |

Task 1 Step 1 prints one live `game.actors.party.members` (ids and types) read-only and pastes it on #3078; fixtures use that shape beside plain objects.

## Review Focus

- One checked member: budget is for a party of 1, the dialog still generates, the combat has exactly that member plus the hostiles. Task 2 and 3.
- Nothing checked is refused before anything spawns. Task 2.
- All checked reproduces today's calls exactly (no `participants` option, no flag). Task 3.
- A left-out member's token on the scene is not a combatant and its actor still receives XP from `grantPartyXp`. Task 3.
- The staged and started paths both carry the selection. Task 3.

---

### Task 1: The participants module

**Files:**
- Create: `scripts/encounter-participants.mjs`
- Test: `tests/encounter-participants.test.mjs` (create)

**Interfaces:**
- Produces: `participantsHtml({ members, selected = null, labels = {} }): string` (a fieldset `pf2edc-participants` with a checkbox `name="participant-<id>"` per member, checked unless `selected` is an array that omits it, and a hint line); `readParticipants(root, members): string[]` (checked ids in member order); `normalizeParticipants(raw, members): string[] | null` (null when `raw` is not an array, or every member is included; otherwise the ids present in `members`, deduplicated, order of `members`; an empty result is returned as `[]` so the caller can refuse it); `subsetMembers(members, participants): Actor[]` (all members when `participants` is null); `filterPartyTokens(tokens, partyIds, participants): tokens` (drops tokens whose `actor.id` is a party id not in `participants`; identity when `participants` is null).

- [x] **Step 1 (read-only live gate):** print the live party members and paste on #3078.
- [x] **Step 2: Write the failing tests:** the HTML round-trips through `readParticipants` on a DOM-like root; `normalizeParticipants` returns null for undefined, a non-array and a full set, `[]` for an empty selection, drops unknown ids and duplicates; `subsetMembers` and `filterPartyTokens` keep monster tokens always and drop only unselected party tokens; a Collection-like `tokens` (with `filter`) and a plain array both work.
- [x] **Step 3: Run to verify failure:** `npx vitest run tests/encounter-participants.test.mjs`. **Step 4: Implement. Step 5: Run, PASS. Commit** `feat(#3078): party-subset helpers for encounters`.

### Task 2: The dialogs and the generator use the subset

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (the advanced dialog renders the checklist; its `partySize` for all budget tables becomes a live value recomputed on every checkbox change; `encounterResult` gains `participants`; Generate refuses an empty selection)
- Modify: `scripts/encounter-generator.mjs` (`generateEncounter` ~590-680 and `generateForces` ~285-530: derive `partyMembers`/`partySize` from the subset; pass `participants` to `spawnPartyTokens`'s caller and to the stage/start calls)
- Modify: the simple dialog where `chooseEncounterForces` falls back to a bare result (find its builder; `grep -n "bare\|simple" scripts/encounter-forces-dialog.mjs scripts/encounter-generator.mjs`) to render the same checklist
- Modify: `lang/en.json`
- Test: `tests/encounter-forces-dialog.test.mjs`, `tests/encounter-generator-forces.test.mjs`, `tests/encounter-generator-budget-mode.test.mjs` (extend), `tests/encounter-participants-dialog.test.mjs` (create)

**Interfaces:**
- Produces: the dialog result has `participants: string[] | null` (via `normalizeParticipants`); `chooseEncounterForces({ ..., members })` takes the member list (new optional param, default none = no checklist); the budget helpers receive the checked count.

- [x] **Step 1: Write the failing tests:** unchecking a member changes the budget table, caps and warnings (e.g. `xpBudget("moderate", 3)` vs `4` appears in the rendered budget label); a single checked member is legal; none checked leaves Generate disabled and `generateEncounter` returns without spawning (a `PartyTooSmall` warning); all checked yields `participants: null`; the simple-dialog result carries the same key; `generateForces` and the bare path call `dealEncounter`/`generateEncounterRoster` with the subset's `partySize` and `spawnPartyTokens` with only the checked members on a new scene; the existing tests for the whole-party default pass unchanged.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the four files plus `tests/encounter-generator.test.mjs tests/encounter-generator-pins.test.mjs tests/encounter-generator-party-level-override.test.mjs tests/encounter-loot.test.mjs`, PASS. **Commit** `feat(#3078): the Generate Encounter dialogs choose the participating party members`.

### Task 3: The combat carries the selection

**Files:**
- Modify: `scripts/combat-leaves-2.mjs` (`createCombat` takes `participants = null`, stores the flag when non-null, passes it to `combatantTokens`)
- Modify: `scripts/combat-leaves.mjs` (`combatantTokens(scene, flagKey, flagValue, participants = null)` uses `filterPartyTokens`)
- Modify: `scripts/combat-leaves-3.mjs` (`stageCombatForEncounterId` and `startCombatForEncounterId` accept and forward `participants`)
- Modify: `scripts/encounter-generator.mjs` (both call sites pass `participants` in `combatOpts` only when non-null, so the default call is unchanged)
- Test: `tests/encounter-participants-combat.test.mjs` (create), regression `tests/encounter-generator-forces.test.mjs`, the existing `createCombat`/`combatantTokens` tests (`grep -ln "combatantTokens\|createCombat" tests`)

- [x] **Step 1: Write the failing tests:** `combatantTokens` with `participants` keeps monster tokens and only the listed party tokens, with no `participants` returns exactly today's list; `createCombat` with a subset creates combatants for those tokens only, sets the `participants` flag, and with null sets no flag and the same `setFlag` calls as before (spy count); the staged and started wrappers forward it; XP: the real `grantPartyXp` over a stub party gives every character XP regardless of `participants`; loot goes to the Party actor (`moveLootToParty` unchanged); a left-out member's token is not in `combat.combatants`. Dungeon-run path (`startCombat` with `dungeonSlot`, no dialog) uses the whole party.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the new file, the regression files, `tests/combat-module-cycles.test.mjs tests/dungeon-combat-reexports.test.mjs` and the whole-`scripts/` scan guards, PASS. **Commit** `feat(#3078): only the participating party members join the combat`.

### Task 4: Gate and PR

- [ ] **Step 1:** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with the ~31 whole-`scripts/` scan guards; green. One new module: run `update-architecture-docs` (prose; the graph is CI's if #2806 has merged).
- [ ] **Step 2:** PR `Refs #3078, stays open` (no closing keyword), automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. Deployment impact: `scripts/`, `templates/` and `lang/`; a world reload after the update. The ops-verifier checks live in the zz scratch scope (with #3076's `noRewards` set so the Party is not paid): a Generate Encounter with two of four members unchecked; the budget label reflects 2; only those two are combatants.

## Self-review

Spec design 1 Tasks 1, 2; 2 Task 2; 3 Task 3; 4 Task 3 (no code change, tested); 5 Global Constraints and Task 3; 6 left out. Testing paragraph: each listed case is in Tasks 2 and 3.

## Review notes

- Spec owner-review point stands: left-out members receive full XP per GM Core p.56; giving them none would be a deviation needing the owner's approval on the ticket.
- `partyActorIds()` still returns the whole party, so a left-out member's token is treated as party-side for disposition and area effects but is not a combatant; the spec accepts that it can be caught by an area effect.
- The simple dialog's builder is located by grep in Task 2 because the spec names two dialogs and only the advanced one is a separate file.
