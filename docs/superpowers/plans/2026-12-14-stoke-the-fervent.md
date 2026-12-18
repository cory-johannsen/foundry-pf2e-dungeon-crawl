# Stoke the Fervent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Urdefhan tormentors' Stoke the Fervent (2 texts) is offered to the AI and resolves as the text says: the user and every ally that hears the call gain the frenzy bonuses and penalty for 2d4 rounds, and each affected AI creature must use at least one action each round to Strike.

**Architecture:** Two new rows in the reviewed ally-area table (`data/npc-ally-area-effects.json`, #1758; `scripts/npc-ally-area-table.mjs`, `npc-ally-area-apply.mjs`, executor `applyNpcAllyEffect` in `combat-leaves-4.mjs`) using the pack effects that already carry the numbers, plus two small additions: a rolled duration (the text's 2d4 rounds versus the pack effect's fixed 5) and a forced-Strike marker read by a new pure module (`scripts/forced-strike.mjs`) that narrows an affected AI creature's candidates, the way `withCompulsion` narrows a compelled one (#1102). No new buff engine.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (ticket #2835, split from the #1584 audit gap; design from the pack text). Refs #1584, #1758.

## Global Constraints

- Entries (pf2e 8.7.2, Urdefhan; hashes computed from the real items with `descriptionHash`; one per distinct text):

| Carried by | Hash | Text numbers | Pack effect |
|---|---|---|---|
| Urdefhan Tormentor (level 5) | `14464a6d191561` | +1 status to attack rolls, damage rolls and saving throws, -1 status AC | `Effect: Stoke the Fervent` `Compendium.pf2e.bestiary-effects.Item.eE3FEpjk2HdZDzSA` (`FlatModifier` attack, damage, saving-throw +1 status; ac -1 status; duration 5 rounds) |
| Urdefhan High Tormentor, (PFS 4-11) (level 10) | `1671f2e6bcf89d` | +4 status to attack and damage, +2 status to saves, -2 status AC | `Effect: Stoke the Fervent (High Tormentor)` `Compendium.pf2e.bestiary-effects.Item.J6EwMsXtXg30eaiB` (attack, damage +4; saving-throw +2; ac -2; duration 5 rounds) |

- Both: 2 actions, once per day (`system.frequency { max: 1, per: "day" }`, honoured by the existing frequency handling), traits auditory, divine, emotion, mental. Tormentor text, verbatim: "The urdefhan lets out a battle cry, sending themself and their allies into a fanatical frenzy. The tormentor and each ally that hears the call gains a +1 status bonus to attack rolls, damage rolls, and saving throws, and takes a -1 status penalty to AC. Affected creatures must use at least one of their actions to Strike each round, if they're able (even if it means attacking an ally, object, or thin air). This lasts for 2d4 rounds." The High Tormentor text: "... sending itself and its allies into a fanatical frenzy. Each ally that hears the call gains a +4 status bonus to attack rolls and damage rolls, a +2 status bonus to saving throws, and takes a -2 status penalty to AC. Affected allies must use at least one of their actions to Strike each round, if they are able (even if it means attacking an ally, object, or thin air). This lasts for 2d4 rounds."
- **Who is affected** (RAW decision, owner-review point): the user and each ally that hears the call; `includeSelf: true` for both texts (the High Tormentor's opening sentence says "sending itself and its allies"; its rule sentence says only "each ally"). "Hears" means not Deafened (the auditory trait), at any distance on the scene (`distanceFeet: "scene"` with the `notDeafened` filter, the #2270 Commanding Shout precedent: the text gives no range).
- **Duration:** the text rolls `2d4` rounds **once** for the whole use, not the pack effect's fixed 5. The row carries `durationRounds: "2d4"`; the executor rolls it once and writes that many rounds into every created effect's `system.duration { value, unit: "rounds", expiry: "turn-start" }` (the pack effect's own expiry kind).
- **The forced Strike** (the dispatcher's rule): each affected creature must use at least one of its actions to Strike each round if able. The rule, for an AI-controlled affected creature, on each decision while the effect is on it: if it has not yet made a Strike (or attack action) this turn and has **one action remaining**, the candidate list is narrowed to Strikes; Strikes against enemies come first; if none is available, a Strike against an adjacent ally (the text allows it); if no creature can be Struck at all it ends the turn with a GM line ("thin air": nothing to Strike, the action is spent). With more than one action remaining the list is not narrowed (it may Stride first). A creature with no ready Strike (or no legal Strike candidate of any kind) is not forced ("if able"). A player-controlled affected creature gets the effect and a GM note ("must Strike this round"); the module cannot act for it.
- Quote for the card/GM note: "Affected creatures must use at least one of their actions to Strike each round, if they're able (even if it means attacking an ally, object, or thin air)." An object or empty square is not modelled as a target; "thin air" is the end-turn fallback above.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2835, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item `Stoke the Fervent`, description HTML | `descriptionHash(item.system.description.value)` of the live item; `system.actions.value` 2; `system.frequency` `{ max: 1, per: "day", value }` (Task 1 Step 1 prints them for both creatures) |
| pack effects | `eE3FEpjk2HdZDzSA`, `J6EwMsXtXg30eaiB` | `fromUuid(uuid)` is an effect item with `system.duration { value: 5, unit: "rounds", expiry: "turn-start" }` and `system.rules` as above |
| allies | n/a | `combatantAllies(combat, combatant)` and the existing `resolveAllyBuffTargets(combat, combatant, descriptor, item, effectSlug)` with the `notDeafened` filter (reads `actor.conditions` Array-like for `deafened`; an unreadable condition list excludes the creature) |
| forced marker | n/a | `flags["pf2e-dungeon-crawl"].forcedStrike = { source: <item name>, sourceId: <item id> }` on the created effect item; read from `actor.itemTypes.effect` (an Array) |
| turn state | n/a | `getAgentTurnState(combat, id) { actionsRemaining, mapIncrement, attackActionUsed }`; `attackActionUsed` true once an action with the attack trait was taken this turn (`agent-candidates.mjs` ~47) |
| candidates | n/a | the candidate list entries have `type` (`"strike"`, `"stride"`, `"endTurn"`, ...); `buildStrikeCandidates({ readyActions, opponents, mapIncrement })` builds Strike candidates for a given creature list |
| control | n/a | `combatant.getFlag(MODULE_ID, "agentControlled") === true` for module-controlled creatures |
| table entry | `data/npc-ally-area-effects.json` | the `entryProblems` shape plus the two new optional fields `durationRounds` (dice string) and `forcedStrike: true` |

Type branches: AI versus player-controlled affected creature; one action versus several remaining; Strike already made; enemy Strike available versus only an ally versus nothing; a Deafened ally.

## Review Focus

- Both rows match only their exact texts and hashes, with the right numbers (+1/+1/+1/-1 versus +4/+4/+2/-2) (Task 1).
- The duration is rolled once per use and the same value goes into every created effect (Task 1).
- A Deafened ally and a creature on the other side are not affected; the user is (Task 1).
- On its last action without a Strike an affected AI creature Strikes an enemy; if none is reachable, an adjacent ally; if none, it ends the turn with a GM line; it is not narrowed earlier in the turn or after it has Struck (Task 2).
- A player-controlled affected creature is never narrowed (Task 2).
- The effect and its forced-Strike marker disappear together when the duration ends (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3 drives the real vocabulary builder, dispatcher and the candidate-narrowing chain with a Tormentor, two allies and an enemy; it must **fail** while the rows, the duration override or the narrowing seam are absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** swapping the two rows' hashes (Task 1, table test); rolling `2d4` once per ally instead of once (Task 1, one-roll test); dropping `includeSelf` (Task 1, self test); narrowing with two actions left (Task 2, early-turn test); narrowing after a Strike was made (Task 2, already-struck test); removing the ally fallback (Task 2, ally test).

---

### Task 1: The two rows, the rolled duration and the marker

**Files:**
- Modify: `data/npc-ally-area-effects.json` (2 rows: `key: "ally-area|stoke-the-fervent"` and `"ally-area|stoke-the-fervent-high-tormentor"`; `cost: 2`, `distanceFeet: "scene"`, `includeSelf: true`, `filters: [{ type: "notDeafened" }]`, the `effectUuid` above, `durationRounds: "2d4"`, `forcedStrike: true`), `scripts/npc-ally-area-table.mjs` (`entryProblems` allows `durationRounds` matching `^[1-9]\d?d[1-9]\d?$` and `forcedStrike: true`; the `noExtra` list; the descriptor builder passes both through to `params`), `scripts/combat-leaves-4.mjs` (`applyNpcAllyEffectMarked`: roll `params.durationRounds` once through `new Roll(...).evaluate()` and add a source transformer `withRolledDuration(source, rounds)` and `withForcedStrikeFlag(source, item)` to the existing `createEffect` chain; the card text says "for N rounds"), `data/schema/npc-ally-area-effects.schema.json`
- Test: `tests/npc-ally-area-stoke.test.mjs` (new), `tests/npc-ally-area.test.mjs` (neighbour; `ls tests | grep -i ally-area`)

**Interfaces:**
- Produces: the two optional entry fields; every effect created for the entry has `system.duration { value: <rolled>, unit: "rounds", expiry: "turn-start" }` and the flag `flags["pf2e-dungeon-crawl"].forcedStrike = { source: item.name, sourceId: item.id }`.

- [ ] **Step 1 (live gate, worker, read-only):** read an Urdefhan Tormentor and High Tormentor from the world; print both hashes, `system.actions.value`, `system.frequency`; `fromUuid` both effect ids and print `system.duration` and `system.rules`; print one ally's `conditions` slug list (to confirm the Deafened read). Record on the ticket. *(not run by worker-3: needs live Foundry; Step 0 was done against the pack files instead, see the ticket)*
- [x] **Step 2: Write the failing tests.** Table: both rows load with no problems, match their real items, a changed text drops each; `durationRounds` and `forcedStrike` validated (a malformed dice string is rejected). Execution (compendium-shaped and live-shaped fixtures): the user and each hearing ally get the effect; a Deafened ally and an enemy do not; the dice is rolled once and every effect carries the same `system.duration.value`; the marker flag is on each created effect; the once-per-day frequency is spent; the High Tormentor row gives +4 / +2 / -2 and the Tormentor row +1 / -1. Run `npx vitest run tests/npc-ally-area-stoke.test.mjs tests/npc-ally-area.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass:** the two tests plus `tests/npc-self-parse-coverage.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2835): the Stoke the Fervent rows and rolled duration`.

---

### Task 2: The forced Strike

**Files:**
- Create: `scripts/forced-strike.mjs` (`forcedStrikeOn(actor) -> { source } | null`, `forcedStrikeCandidates(candidates, combatant, state, deps)`)
- Modify: `scripts/combat-leaves-2.mjs` (`withForcedStrike(list, combat, combatant)`, beside `withCompulsion`, a thin wrapper that builds `state` and `deps` and calls the pure function; it never throws), `scripts/dungeon-combat.mjs` (**one** call-through added to the `withSustained` chain beside `withCompulsion`, ~8020; no logic, per #2388)
- Test: `tests/forced-strike.test.mjs` (new)

**Interfaces:**
- Produces: `forcedStrikeCandidates(candidates, combatant, { actionsRemaining, attackActionUsed, agentControlled, forced }, { allyStrikeCandidates, report })` returns `candidates` unchanged unless `forced`, `agentControlled`, `!attackActionUsed` and `actionsRemaining === 1`; then, when a candidate of `type: "strike"` exists, the list is the strike candidates (enemy targets first, in their given order); else the result of `allyStrikeCandidates()` (Strike candidates against adjacent allies, built with `buildStrikeCandidates`); else `[endTurn]` and `report("<name> has nothing to Strike this round")`.

- [x] **Step 1: Write the failing tests.** Unchanged for: no marker; a player-controlled creature; two actions remaining; a Strike already made this turn (`attackActionUsed`); no ready Strike at all (no `strike` candidate and no ally Strike either: it is not forced only if it has no ready Strike action; a creature with a Strike but nothing in reach ends the turn with the report). Narrowed on the last action: an enemy Strike candidate set returns only the Strike candidates; with no enemy Strike but an adjacent ally, the ally Strike candidate; with nothing, `[endTurn]` and one report. Fixtures use live-shaped effect items (`flags` object) and candidate objects. Run `npx vitest run tests/forced-strike.test.mjs`: FAIL.
- [x] **Step 2: Implement** the pure module and the wrapper; the call-through line in `dungeon-combat.mjs`.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/forced-strike.test.mjs tests/sustained-effects.test.mjs` (neighbour for `withCompulsion`). PASS.
- [x] **Step 4: Commit** `feat(#2835): affected creatures must Strike each round`.

---

### Task 3: Wiring check, audit rows and architecture

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and its coverage test (the 4 Stoke the Fervent rows move to offered; raise `MIN_OFFERED_COUNT`; `grep -n "Stoke the Fervent" tests/fixtures/*.json`), `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: "Stoke the Fervent" to #2835 if not already moved), `docs/architecture.md` (via `update-architecture-docs`: the new `forced-strike.mjs` and its importer)
- Test: `tests/npc-ally-area-stoke-wiring.test.mjs` (new)

- [x] **Step 1: Write the failing wiring test** (the wiring-red requirement): a Tormentor with two hearing allies and an enemy is offered Stoke the Fervent, and when chosen all three carry the effect and marker; the next decision of an ally on its last action without a Strike is narrowed to Strikes. Run: FAIL before Tasks 1 and 2, PASS after.
- [x] **Step 2: Update the audit fixture and counts**; run the coverage tests. PASS. Refresh `docs/architecture.md`. Run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** an Urdefhan Tormentor with two allies and a foe: all gain the effect for a rolled 2d4 rounds; an ally that Strides with its first action Strikes with its last; an ally with no foe in reach and none adjacent ends its turn with a GM line. Record on the ticket. *(not run by worker-3: needs live Foundry; Step 0 was done against the pack files instead, see the ticket)*
- [x] **Step 4: Commit** `feat(#2835): audit rows and architecture`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2835, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** one new `scripts/` file (`forced-strike.mjs`) imported by `combat-leaves-2.mjs`; Task 3 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 3.
- **Owner-review points:** (1) the user is included for both texts; (2) "hears" is any distance on the scene while not Deafened; (3) the narrowing happens on the creature's last action, not earlier, so it may Stride first; (4) a Strike at an object or thin air is the end-turn fallback with a GM line; (5) a player-controlled affected creature gets a GM note, not a forced action.
- **Ordering:** edits `npc-ally-area-table.mjs`, `combat-leaves-4.mjs`, `combat-leaves-2.mjs`, the audit fixture and `tools/npc-self-audit.mjs`, shared with #2833 and #2834: run them one at a time.
