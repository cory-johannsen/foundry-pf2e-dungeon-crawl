# Drunken Rage (Drunkard text) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Drunkard's Drunken Rage (hash `0d98c7b5323cc0`) is offered to the AI and resolves as its text says. The table already holds the Drunken Brawler's different text (`07147114329ba5`).

**Architecture:** One new row in the rage table (`data/npc-rage-abilities.json`, #1668; engine `scripts/npc-rage.mjs` and `scripts/npc-rage-execute.mjs`), one new requirement (`drunk`) and one new entry field (`tempHpLockoutSeconds`) for the text's "can't gain temporary HP from this action for 1 minute" (the Brawler's text instead bars raging again, which is the existing `cooldown`). No new engine.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (ticket #2834, split from the #1584 audit gap; design from the pack text). Refs #1584, #1668.

## Global Constraints

- Entry (pf2e 8.7.2, Pathfinder NPC Core, Drunkard level 2; hash computed from the real item with `descriptionHash`): `Drunken Rage`, `0d98c7b5323cc0`, 1 action, traits concentrate, emotion, mental. Text: "Requirements The drunkard is drunk, and isn't Fatigued or raging. Effect The drunkard flies into a drunken rage. They gain 6 temporary Hit Points that last until the drunken rage ends. While raging, they deal 4 additional damage with melee attacks and take a -1 penalty to AC. The drunkard can't use concentrate actions except Seek. The rage lasts for 1 minute, until the drunkard falls Unconscious, or until the drunkard sobers up. The drunkard can't voluntarily stop raging. Once the rage ends, the drunkard can't gain temporary HP from this action for 1 minute."
- Row (the shape of `drunken-rage|drunken-brawler`): `key: "drunken-rage|drunkard"`, `cost: 1`, `startsRage: true`, `requirements: [{ type: "notHasCondition", slug: "fatigued" }, { type: "drunk" }]`, `tempHp: 6`, `ac: { delta: -1 }` (untyped: "a -1 penalty"), `damage: [{ applies: "melee", bonus: 4 }]` (untyped, all melee Strikes), `concentrateBan: "exceptSeek"`, `noVoluntaryStop: true`, `endsWhen: ["duration", "unconscious", "combatEnd"]`, `durationSeconds: 60`, `fatiguedAfter: false` (the text has no Fatigued), `cooldown: null` (the text does not bar raging again), `tempHpLockoutSeconds: 60`.
- **"Is drunk" and "sobers up"** (a RAW decision, owner-review point): the module tracks no drunk state. A Drunkard is drunk by statblock, so the new requirement `drunk` holds unless the GM has marked the creature sober (the actor flag `flags.pf2e-dungeon-crawl.sober` is true). The rage's end by "sobers up" is not modelled (it still ends at 60 seconds, on Unconscious and at combat end); a card note says the GM may end it by hand.
- **"Can't gain temporary HP from this action for 1 minute"** after the rage ends: the creature may rage again but the second rage gives no temp HP. `endRage` creates a module effect with the slug `module-rage-temp-lockout`, a 60-second world-time expiry and a `tempHpLockout` marker flag whenever the entry has `tempHpLockoutSeconds`; `grantedTempHp(entry, actor)` returns 0 while such an effect is on the actor.
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2834, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| ability | item `Drunken Rage`, description HTML | `descriptionHash(item.system.description.value)` of the live item; `system.actions.value` is `1`; Task 1 Step 1 prints them on a Drunkard |
| sober flag | n/a | `actor.getFlag("pf2e-dungeon-crawl", "sober")`, absent by default (read through `actor.flags?.["pf2e-dungeon-crawl"]?.sober` in tests) |
| lockout effect | n/a | an effect item in `actor.itemTypes.effect` (an Array) with `system.slug` `module-rage-temp-lockout` and `flags["pf2e-dungeon-crawl"].tempHpLockout`; expiry through `system.duration { value: 60, unit: "seconds"... }` as the other rage markers (read `rageMarkerRules`/the marker builder first and copy its duration shape) |
| temp HP | n/a | `actor.system.attributes.hp.temp`, number; `applyTempHp(current, grant)` keeps the larger |
| entry | `data/npc-rage-abilities.json` | the `entryProblems` shape in `npc-rage.mjs` plus the new optional `tempHpLockoutSeconds` (positive integer) |

Type branches: drunk versus marked sober; Fatigued; already raging; a second rage inside and outside the lockout minute.

## Review Focus

- A creature marked sober, Fatigued or raging is not offered it (Task 1).
- The first rage grants 6 temp HP, +4 melee damage, -1 AC, bans every concentrate action except Seek, and offers no Dismiss entry (Task 1).
- After it ends there is **no** Fatigued and no cooldown, and a second rage inside the next minute gives no temp HP but otherwise starts (Task 1).
- The Drunken Brawler's row is untouched and still bars raging for a minute (Task 1).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2 drives the real vocabulary builder and dispatcher with a Drunkard and must **fail** while the row and requirement are absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** making `drunk` always false (Task 1, offer test); dropping `tempHpLockoutSeconds` (Task 1, second-rage test); setting `fatiguedAfter: true` (Task 1, no-Fatigued test); changing the damage bonus from 4 to 1 (Task 1, marker-rules test); dropping `noVoluntaryStop` (Task 1, no-Dismiss test).

---

### Task 1: The row, the requirement and the lockout

**Files:**
- Modify: `data/npc-rage-abilities.json` (1 row), `scripts/npc-rage.mjs` (`REQUIREMENT_TYPES` gains `drunk` with no `slug`; `requirementValid`; `entryProblems` accepts `tempHpLockoutSeconds`; `grantedTempHp` returns 0 while the lockout effect is on; remove the Drunkard row from `LEFT_OUT_RAGE`), `scripts/npc-rage-execute.mjs` (`endRage` creates the lockout effect; the usage card note about sobering), `scripts/combat-leaves-3.mjs` (`npcSelfRequirementHolds`: `case "drunk"` returns `actor.flags?.["pf2e-dungeon-crawl"]?.sober !== true`), `data/schema/npc-rage-abilities.schema.json`
- Test: `tests/npc-rage-drunkard.test.mjs` (new), `tests/npc-rage.test.mjs` (neighbour)

**Interfaces:**
- Produces: the requirement `{ type: "drunk" }`; the entry field `tempHpLockoutSeconds`; `grantedTempHp(entry, actor)` is 0 while the actor carries the lockout effect.

- [ ] **Step 1 (live gate, worker, read-only):** read a Drunkard from the world; print its Drunken Rage hash, `system.actions.value` and the rage marker effect's `system.duration` shape from a started rage (so the lockout effect copies it); record on the ticket. (SKIPPED by the worker: no live query was needed; the lockout copies `timedEffectDuration`, the shape `timed-fatigued.mjs` uses. Unverified live.)
- [x] **Step 2: Write the failing tests.** The row loads, matches the real item, and a changed text drops it; offered to a drunk, un-Fatigued, un-raging Drunkard, not when sober-flagged, Fatigued or raging; the marker rules carry temp HP 6, `FlatModifier` damage +4 (melee), AC -1, the Seek-only concentrate ban and no Dismiss entry; at the end (duration, Unconscious, combat end) no Fatigued is applied, no cooldown recharge is set, and a lockout effect with a 60-second expiry exists; a second rage while it exists starts but `grantedTempHp` is 0 and the temp HP is unchanged; after the expiry it grants 6 again; the Brawler row's behaviour is unchanged. Run `npx vitest run tests/npc-rage-drunkard.test.mjs tests/npc-rage.test.mjs`: FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass:** the two tests plus `tests/npc-self-parse-coverage.test.mjs`. PASS.
- [x] **Step 5: Commit** `feat(#2834): the Drunkard's Drunken Rage`.

---

### Task 2: Wiring check, audit row and the owner map

**Files:**
- Modify: `tests/fixtures/npc-self-ability-audit.json` and its coverage test (the Drunkard's Drunken Rage row moves to offered; raise `MIN_OFFERED_COUNT`), `tools/npc-self-audit.mjs` (`SCREEN_ABILITY_TICKETS`: "Drunken Rage" to #2834 if #2833's plan has not already moved it)
- Test: `tests/npc-rage-drunkard-wiring.test.mjs` (new)

- [x] **Step 1: Write the failing wiring test** (the wiring-red requirement): through the real vocabulary builder and dispatcher a Drunkard is offered Drunken Rage and, when chosen, gains the marker and 6 temp HP. Run: FAIL before Task 1, PASS after.
- [x] **Step 2: Update the audit fixture and counts**; run the coverage tests. PASS. Run each mutation once by hand and note on the ticket.
- [ ] **Step 3 (live gate, worker, owner-confirmed for any Foundry write):** a Drunkard rages (6 temp HP, +4 melee damage, -1 AC), the rage ends at 60 seconds with no Fatigued, a second rage within the minute grants no temp HP. Record on the ticket. (SKIPPED by the worker: needs live Foundry writes; for the owner.)
- [x] **Step 4: Commit** `feat(#2834): audit row`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2834, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** none (a data row and small changes inside existing files); no `docs/architecture.md` change.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 3.
- **Owner-review points:** (1) "is drunk" is read as true unless the GM sets the `sober` flag, and "sobers up" ending the rage is a GM note; (2) the lockout is modelled as a 60-second marker effect that zeroes the next rage's temp HP.
- **Ordering:** edits `npc-rage.mjs`, `npc-rage-execute.mjs`, `combat-leaves-3.mjs` and the audit fixture, shared with #2833 and #2835: run them one at a time, #2833 first (it also edits the requirement allow-list).
