# Chaotic Spawning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Vescavor Queen (3 actions) gives the pack's `Effect: Chaotic Spawning` (Huge, in-memory Quickened, 1 minute) to every unaffected Vescavor Swarm and Damned Vescavor Swarm within 100 ft, and each affected swarm's extra action each round can only be spent on Ravenous Bites.

**Architecture:** One hash-pinned entry on #1758's ally-area table with a new `nameMatches` filter and a new `restrictedExtra: { restrictToActions }` field. `applyNpcAllyEffect` stamps the created effect with the `restrictedQuickened` flag #1772 already reads; the seeding function learns a recurring (every round) form and `extraActionPermits` learns to accept a named cost-1 candidate.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-chaotic-spawning-design.md`; builds on #1758 (ally-area table), #978 (restricted extra actions), #1772 (`restrictedQuickened`).

## Global Constraints

- Entry `ally-area|chaotic-spawning`: Vescavor Queen `Chaotic Spawning`, `descriptionHash` `01a6e914d654d8`, cost 3, `distanceFeet` 100, `includeSelf` false, `effectUuid` `Compendium.pf2e.bestiary-effects.Item.jhPkOUdLPSQ46vkU` (rules `CreatureSize huge` and an in-memory `GrantItem` Quickened, 1 minute); filter `nameMatches` with the reviewed names `Vescavor Swarm` and `Damned Vescavor Swarm` (both share the generic `swarm` trait with non-vescavor swarms, so the existing trait filters cannot say it). A changed text drops the entry.
- The extra action each round is restricted to the named 1-action ability `Ravenous Bites`; it lapses at the end of that swarm's turn.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1967, stays open".

## Live shape of the fields read

Checked from the module's source and the pack data; Task 4 Step 1 is the worker's live confirmation.

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| swarm identity | the bestiary item `Vescavor Swarm` (`system.traits.value` contains `swarm`) | a world actor copy: `actor.name` may carry a suffix when spawned; read `actor.name`, `actor.slug` (the prepared slug) and `actor._stats?.compendiumSource` and match any of them against the reviewed names or their slugs |
| extra-action record | n/a | `turnState.extraActions` Array of `{ count, restrictTo, expiresAt }` (#978); a new optional `restrictToActions` Array of names |
| `restrictedQuickened` flag | n/a | `effect.flags["pf2e-dungeon-crawl"].restrictedQuickened = { restrictTo, round }` on an effect Item in `actor.itemTypes.effect` (an Array); `round` is a number for #1772's one-shot, absent for the new recurring form |
| candidate name | n/a | `candidate.name` string (an ability candidate carries the item's name; `candidate.cost` a number) |
| token size | `system.traits.size.value` `"lg"` | after `CreatureSize huge` the prepared size changes; whether the token's `width` and `height` follow is unverified (Task 4 Step 1) |

Type branches: an extra action with `restrictTo` only (a kind list), with `restrictToActions` only (a name list), or both; a flag with `round` or without; an actor matched by `name`, by `slug` or by `compendiumSource`. Each appears in the tests.

## Review Focus

- The effect reaches the two vescavor swarm names only; another swarm (any creature with the `swarm` trait but another name) gets nothing (Task 1).
- The restricted extra action permits a cost-1 `Ravenous Bites` and nothing else (not a Strike, not a Stride, not a cost-2 ability named the same) (Task 2).
- The extra action is seeded every round for the minute, and not after the effect ends or on a swarm without it (Task 2).
- A swarm already carrying the effect is not offered it again (Task 3).
- The entry is not offered with no vescavor swarm in 100 ft (Task 3).
- If the token does not grow, the entry is switched off and the audit says why (Task 4).

## Planner findings

- **The pack effect carries no restriction.** `Effect: Chaotic Spawning` has `CreatureSize huge` and an in-memory Quickened `GrantItem`; the AI turn loop does not read the Quickened condition (the #1772 note), so the restricted extra action must come from the module's own flag. `applyNpcAllyEffect` builds the effect with `agentSelfEffectSource`; Task 3 stamps `flags[MODULE_ID].restrictedQuickened = { restrictToActions: [...], recurring: true }` on it when the entry has `restrictedExtra`.
- **#1772's seeding is one-shot.** `seedRestrictedExtraActions` (dungeon-combat.mjs ~11541) seeds only when `flag.round === combat.round`; Chaotic Spawning lasts 1 minute, so Task 2 adds the recurring form (`recurring: true` seeds every round the effect exists).
- **`extraActionPermits` filters by kind** (`strike`, `stride`, ...). A named permit is a second check on `candidate.name`, only for cost 1 (`agent-candidates.mjs:129`).
- **Spec "Vescavor Swarm identity"**: the spec says the filter is a reviewed name list; a spawned world actor may not keep the bare compendium name, so the match reads the name, slug and compendium source (above).
- **Spec drift:** none beyond the above; the pack effect's `GrantItem` is `inMemoryOnly`, which the existing ally-effect creation already handles for Dire Warning-style effects.

---

### Task 1: The `nameMatches` filter and the table field

**Files:**
- Modify: `scripts/npc-ally-area-table.mjs` (`filterProblems`, `entryProblems`: `nameMatches`, `restrictedExtra`), `scripts/dungeon-combat.mjs` (`allyMatchesBuffFilter` ~8560), `data/schema/npc-ally-area-effects.schema.json`
- Test: `tests/npc-ally-area-table.test.mjs` (`ls tests | grep npc-ally-area`), `tests/npc-ally-area-filters.test.mjs`

**Interfaces:**
- Produces: filter `{ type: "nameMatches", value: ["Vescavor Swarm", "Damned Vescavor Swarm"] }` (a non-empty list of non-empty strings; a match is exact on the name, or on the slugified name, against any of `actor.name`, `actor.slug`, and the last path segment of `actor._stats?.compendiumSource`); entry field `restrictedExtra: { restrictToActions: [string, ...] }` (non-empty list; each a non-empty string); the schema mirrors both.

- [x] **Step 1: Write the failing tests.** Table: a `nameMatches` filter with a good list validates; an empty list, a non-string member or an unknown extra key is rejected; `restrictedExtra` validates and rejects an empty list; existing entries are unchanged. Filter: `allyMatchesBuffFilter` matches an actor named `Vescavor Swarm`, one named `Damned Vescavor Swarm`, one whose `slug` is `vescavor-swarm` but whose name is `Vescavor Swarm 2`, one whose compendium source ends in `.vescavor-swarm`; it rejects a `Spider Swarm` (trait `swarm`) and a plain `Vescavor Queen`.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-ally-area-table.test.mjs tests/npc-ally-area-filters.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#1967): nameMatches filter and restrictedExtra field`.

---

### Task 2: Named restricted extra actions, recurring

**Files:**
- Modify: `scripts/agent-candidates.mjs` (`extraActionPermits` ~129), `scripts/dungeon-combat.mjs` (`seedRestrictedExtraActions` ~11541)
- Test: `tests/agent-candidates-extra-actions.test.mjs` (`grep -ln extraActionPermits tests/`), `tests/dungeon-combat-restricted-quickened.test.mjs` (`grep -ln seedRestrictedExtraActions tests/`)

**Interfaces:**
- Produces: `extraActionPermits(extra, candidate)` additionally: when `extra.restrictToActions` is a non-empty Array, a cost-1 candidate is permitted only if `extra.restrictToActions.includes(candidate.name)` (and `restrictTo`, when also present, is honoured as before: both must permit); `seedRestrictedExtraActions` seeds `{ count: 1, restrictTo: [...], restrictToActions: [...], expiresAt }` for a flag with `recurring: true` on every call (any round), and keeps the one-shot `round` rule for flags without it.

- [x] **Step 1: Write the failing tests.** `extraActionPermits`: `{ restrictToActions: ["Ravenous Bites"] }` permits `{ cost: 1, name: "Ravenous Bites", type: "npcMove" }`, refuses a cost-1 `Strike`, a cost-2 `Ravenous Bites`, a cost-1 `Claw`; with both lists both must agree; an extra with only `restrictTo` behaves as before (the existing tests). Seeding: a recurring flag seeds in rounds 3 and 4; a one-shot flag with `round: 3` seeds only in round 3; a swarm with no flag seeds nothing; two recurring flags seed two entries. Spending: an extra with `restrictToActions` is spent by Ravenous Bites and not by a Stride (the `applyCandidate` spend path at agent-candidates.mjs ~2081).
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus the #978 and #1772 tests named above. PASS.
- [x] **Step 5: Commit** `feat(#1967): restricted extra actions by name, recurring`.

---

### Task 3: The entry and the flag on the effect

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcAllyEffect` ~24445: stamp the flag), `data/npc-ally-area-effects.json` (entry)
- Test: `tests/npc-ally-area-apply.test.mjs`, `tests/npc-ally-area-chaotic-spawning.test.mjs` (new)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: entry `{ key: "ally-area|chaotic-spawning", name: "Chaotic Spawning", descriptionHash: "01a6e914d654d8", cost: 3, distanceFeet: 100, includeSelf: false, filters: [{ type: "nameMatches", value: ["Vescavor Swarm", "Damned Vescavor Swarm"] }], effectUuid: "Compendium.pf2e.bestiary-effects.Item.jhPkOUdLPSQ46vkU", restrictedExtra: { restrictToActions: ["Ravenous Bites"] }, reviewer, fixture: { name: "Chaotic Spawning", cost: 3, descriptionHash: "01a6e914d654d8" } }`; `applyNpcAllyEffect` merges `flags["pf2e-dungeon-crawl"].restrictedQuickened = { restrictTo: [], restrictToActions: [...], recurring: true }` into each created effect when the entry has `restrictedExtra` (other entries are untouched).

- [ ] **Step 1: Write the failing tests.** The entry is offered with two vescavor swarms in 100 ft and creates one effect on each (and none on the queen, none on a `Spider Swarm` in range, none on a swarm at 110 ft); each created effect carries the `restrictedQuickened` flag with `recurring` and the named list; a swarm that already carries `Effect: Chaotic Spawning` is skipped, and the entry is not offered when every swarm in range has it; not offered with no swarm in range; a drifted text drops the entry; a failing creation on one swarm never stops the others. Live-shape cases: the swarm actors as world copies named `Vescavor Swarm 2`.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-ally-area-chaotic-spawning.test.mjs tests/npc-ally-area-apply.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.** PASS.
- [ ] **Step 5: Commit** `feat(#1967): Chaotic Spawning entry`.

---

### Task 4: The size gate, the audit and the version bump

**Files:**
- Modify: the audit fixture that lists the Vescavor Queen's Chaotic Spawning (`grep -ln "Chaotic Spawning" tests/fixtures/*.json`) and its count constants; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [ ] **Step 1 (live gate, worker):** read-only: put `Effect: Chaotic Spawning` on a scratch swarm (only with the owner's confirmation for the Foundry write; otherwise read a creature already in a `CreatureSize` form) and print the token's `width`, `height`, `actor.size` and the footprint the module's `footprint(token, gridSize)` returns, before and after; record on the ticket. If the token does not grow, either add a resize and restore to this ticket (tests for both) or switch the entry off and say why in the audit, as the spec requires; the plan prefers adding the resize if it is a few lines, and records the choice on the ticket.
- [ ] **Step 2: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the Vescavor Queen row to offered (or to the stated off reason) and changes nothing else; update the count constants.
- [ ] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 4: Run the neighbours.** `npx vitest run tests/npc-ally-area-table.test.mjs tests/npc-ally-area-filters.test.mjs tests/npc-ally-area-apply.test.mjs tests/npc-ally-area-chaotic-spawning.test.mjs tests/agent-candidates-extra-actions.test.mjs tests/dungeon-combat-restricted-quickened.test.mjs tests/module-manifests.test.mjs` PASS (use the real file names from Tasks 1 and 2); one full suite on the branch before the PR.
- [ ] **Step 5: Commit** `feat(#1967): Chaotic Spawning audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1967, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected (edits to existing files and tests); confirm with `update-architecture-docs` that no import was added.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a Vescavor Queen uses Chaotic Spawning, the swarms in 100 ft grow to Huge and carry Quickened, a swarm uses its one extra action for Ravenous Bites each round and is offered no other action with it, and the effect ends after a minute.
- **Owner review points:** (1) the token may not resize with `CreatureSize`; Task 4 Step 1 decides between adding the resize and switching the entry off; (2) the swarm match reads the actor's name, slug and compendium source because a spawned copy may be renamed; (3) the extra action is seeded every round of the minute (the pack text: "the extra action each round").
