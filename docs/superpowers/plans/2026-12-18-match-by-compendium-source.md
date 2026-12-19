# Matching Creatures by Compendium Source Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A renamed Vescavor Swarm or Damned Vescavor Swarm is still buffed by Chaotic Spawning: its `nameMatches` list gains the real pack ids, `actorMatchesNames` reads the other source fields as a fallback, and a table check stops a name-only list shipping again.

**Architecture:** Three small edits in `scripts/npc-ally-area-table.mjs` and one data edit. `actorMatchesNames` (~193) already matches the last path segment of `_stats.compendiumSource` against a list (a pack id in the list matches a renamed creature, which is why Commanding Shout's list carries `VUnzeDyz7gkJbS15`); the gap is only Chaotic Spawning's list (names only, `data/npc-ally-area-effects.json` ~285). No `dungeon-combat.mjs` change: it only imports `actorMatchesNames` (the filter is evaluated at `combat-leaves-2.mjs` ~1044).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-18-match-by-compendium-source-design.md`. Refs #2468, #1967.

## Global Constraints

- **Chaotic Spawning's list** becomes `["Vescavor Swarm", "Damned Vescavor Swarm", "ksJuhQGIyTejZYWS", "Kz35FBcrdy5ej0Lr"]` (Vescavor Swarm, Monster Core; Damned Vescavor Swarm). Names stay as the last fallback. The two ids are the spec's, read from the pack by the specifier; the worker re-reads both from `~/pf2e-data/packs/pf2e` (`_id` of the two actors) in Task 1 Step 1 before committing.
- **Source fallback:** `actorMatchesNames` also reads `actor.flags?.core?.sourceId` (a world imported another way) and the token actor's source, each by the last `.` path segment, in addition to what it reads today (name, slug, `system.slug`, `_stats.compendiumSource`). A creature with no source still matches by name; a creature with a different id is not matched.
- **Table check:** a new pure function `nameOnlyMatchLists(entries) -> string[]` in the same file returns one line per `nameMatches` filter whose values contain no pack-id-shaped value (`/^[A-Za-z0-9]{16}$/`); `loadAllyAreaTable` logs each with `console.warn` (a warning, not a dropped entry: the table still loads). A test runs it over the shipped table and expects `[]` (Chaotic Spawning and Commanding Shout both carry ids after Task 1).
- **Doc comment:** the `actorMatchesNames` comment's claim that an id-form uuid "matches nothing" is replaced by what the code does (an id in the list matches).
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2468, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| `actor._stats.compendiumSource` | n/a | a string, e.g. `Compendium.pf2e.pathfinder-monster-core.Actor.<16-char id>` (the reporter's read of 18 NPC actors on 2026-12-12, also on the token's actor); Task 1 Step 1 reads it for a live swarm |
| `actor.flags.core.sourceId` | n/a | unset on all 18 sampled actors; a fallback only |
| `actor.slug`, `actor.system.slug` | n/a | null on all sampled NPCs |
| table filter | `{ type: "nameMatches", value: [string] }` in `data/npc-ally-area-effects.json` | validated by `entryProblems` (non-empty list of strings) |
| pack ids | `_id` of the actor JSON in `packs/pf2e/pathfinder-monster-core*` | 16 characters, `[A-Za-z0-9]` |

Type branches: source present versus only `flags.core.sourceId` versus none; name-form versus id-form source; a list with and without an id.

## Review Focus

- A renamed Vescavor Swarm and Damned Vescavor Swarm with the live source shape still match; one with only `flags.core.sourceId` also matches (Task 1).
- A creature with no source still matches by name; one with a different id does not (Task 1).
- The check flags a name-only list and passes both shipped lists (Task 2).
- Commanding Shout's behaviour is unchanged (Task 1, regression).

## Wiring-red and mutation requirement

- **Wiring red:** Task 2's wiring test builds Chaotic Spawning's real descriptor from the shipped table and runs the real filter (`combat-leaves-2.mjs` ~1044) against a renamed swarm fixture with the live source shape; it must **fail** while the ids are absent from the list.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** removing one id from the list (Task 2 wiring test); dropping the `sourceId` read (Task 1); making the check pass a name-only list (Task 2).

---

### Task 1: The ids and the source fallback

**Files:**
- Modify: `data/npc-ally-area-effects.json` (Chaotic Spawning's `nameMatches` value, ~285), `scripts/npc-ally-area-table.mjs` (`actorMatchesNames` ~193 and its doc comment ~189)
- Test: `tests/npc-ally-area-source-match.test.mjs` (new), `tests/npc-ally-area-chaotic-spawning.test.mjs` and `tests/npc-ally-area-table.test.mjs` (neighbours, run unchanged)

- [ ] **Step 1 (live gate, worker, read-only):** read both swarms' `_id` from the pack JSON and print a live swarm's `_stats.compendiumSource` and `flags.core.sourceId` (and a token actor's): confirm the two ids and the shapes. Record on the ticket.
- [ ] **Step 2: Write the failing tests** (compendium name-form and live id-form fixtures): a swarm renamed "Buzzing Cloud" whose `_stats.compendiumSource` ends `.ksJuhQGIyTejZYWS` matches Chaotic Spawning's list; the damned one with `.Kz35FBcrdy5ej0Lr` matches; one with only `flags.core.sourceId` set matches; a creature with no source named "Vescavor Swarm" matches by name; a creature with another id and another name does not; Commanding Shout's `VUnzeDyz7gkJbS15` still matches a renamed Gorumite Infantry. Run `npx vitest run tests/npc-ally-area-source-match.test.mjs tests/npc-ally-area-chaotic-spawning.test.mjs tests/npc-ally-area-table.test.mjs`: FAIL on the new file only.
- [ ] **Step 3: Implement** the two data ids and the fallback reads (`flags.core.sourceId`, and the token actor's `_stats.compendiumSource`, each `String(x).split(".").at(-1)`); correct the comment. **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `fix(#2468): match Chaotic Spawning swarms by pack id`.

---

### Task 2: The table check and wiring

**Files:**
- Modify: `scripts/npc-ally-area-table.mjs` (export `nameOnlyMatchLists(entries)`; `loadAllyAreaTable` warns for each line)
- Test: `tests/npc-ally-area-name-only.test.mjs` (new)

- [ ] **Step 1: Write the failing tests:** `nameOnlyMatchLists` returns a line naming the entry key for a list of names only and `[]` for a list with an id; over the shipped `data/npc-ally-area-effects.json` it returns `[]`; the wiring test in Wiring-red above (real descriptor, real filter, renamed swarm). Run `npx vitest run tests/npc-ally-area-name-only.test.mjs`: FAIL.
- [ ] **Step 2: Implement.** **Step 3: Run to verify they pass**, with the Task 1 files. PASS. Run each mutation once by hand and note on the ticket.
- [ ] **Step 4 (live gate, worker, owner-confirmed for any Foundry write):** a renamed Vescavor Swarm beside a Queen using Chaotic Spawning on a test scene is buffed. Record on the ticket.
- [ ] **Step 5: Commit** `feat(#2468): flag name-only match lists`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2468, stays open"). Do not hand-bump `module.json`.

---

## Gate

- **Architecture impact:** none.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 2 Step 4.
- **Owner-review points:** reading the gap as Chaotic Spawning's list only (the spec's finding, after checking every other entry); the table rows are unchanged but for the two ids, so there is no new row to approve.
- **Ordering:** touches only `npc-ally-area-table.mjs` and its data: no conflict with the other open plans (it touches the same data file as #2835 Stoke the Fervent's two rows: merge in either order, the edits are in different entries).

---

## Changes at execution (#2468)

- Both ids re-read from the pf2e 8.7.2 pack JSON: Vescavor Swarm `ksJuhQGIyTejZYWS` (pathfinder-monster-core), Damned Vescavor Swarm `Kz35FBcrdy5ej0Lr` (pfs-season-6-bestiary).
- The neighbour tests `tests/npc-ally-area-chaotic-spawning.test.mjs` and `tests/npc-ally-area-table.test.mjs` pinned the old two-name list, so each expectation gained the two ids (the plan said "run unchanged"); nothing else in them moved.
- The row's `reviewer` text names the ids and drops the old "only name-form sources are matched" limit. `actorMatchesNames` reads `_stats.compendiumSource`, the token actor's source and `flags.core.sourceId`, each by its last path segment; its doc comment is corrected.
- Mutations 8 of 8 killed (sourceId read, token read, source ignored, check passes a name-only list, 15-or-more id shape, no warning, each id removed from the list). Task 2 Step 4 (a renamed swarm beside a Queen on a test scene) is the ticket's `verification` check.
