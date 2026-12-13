# Go Dark for Four More Wisps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI is offered Go Dark for Urkhas (3-4 and 5-6), the Gloaming Will-o'-Wisp, Sacuishu and the Dread Wisp, each through its own text-pinned prose entry on the existing `go-dark` roll-option toggle, and the existing #1394 reveal still makes the wisp Hidden after its named Strike.

**Architecture:** Four new entries in `data/npc-prose-abilities.json`, copied from `go-dark|will-o-wisp` (cost 1, requires not Invisible, `toggleVia` roll option `go-dark`, no steps), each with its own summary, limitation text and fixture hash. No code changes: the prose table, vocabulary builder, toggle executor and reveal table already do the work. A new test pins each entry's hash to its row in `data/npc-go-dark-reveal.json`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-go-dark-wisps-design.md`; builds on #1394 (reveal table) and #984 (prose table).

## Global Constraints

- Hashes verified against the pf2e 8.7.2 packs (`descriptionHash`, `scripts/npc-prose-table.mjs`); each equals the creature's `goDarkHash` in `data/npc-go-dark-reveal.json`: Urkhas (3-4) and (5-6) `134ad2eee15bbf` (identical text, one entry), Gloaming Will-o'-Wisp `18dd64b9a01f1e`, Sacuishu `1f0a0dc8a0849a`, Dread Wisp `13cd6329454432`. All four items are 1 action.
- The revealing Strikes (reveal table): `shock` for Urkhas, the Gloaming Will-o'-Wisp and Sacuishu; `draining-touch` for the Dread Wisp.
- The ability's own words differ per creature and the summaries must too: the Dread Wisp "extinguishes their Dread Flickering" (not a glow); the Gloaming Will-o'-Wisp "their hypnotic glow"; Sacuishu "her glow"; Urkhas "its glow".
- Out of scope: the Sicklight Wisp. It has a reveal row (`0a4ccdeaa5cc16`, `touch`) but no prose entry, and its text differs ("deactivates their Sicklight Glow", a radioactive touch Strike, pack `adventure-toolbox`). The specifier and reporter are told so a ticket can be filed.
- Foundry 14 only. Runtime change (`data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; `origin/main` is at 0.134.61 now; never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1890, stays open"; no closing keyword even negated.

## Review Focus

- Each wisp is offered Go Dark, and not while already Invisible; once on, it is offered the off action instead (Task 1).
- The toggle sets the `go-dark` roll option and the Invisible condition, and the reveal still makes the wisp Hidden after the named Strike and clears it when it moves (Task 1, existing reveal tests).
- A creature with the same item name but different text (the Sicklight Wisp, a drifted copy) gets no entry (Task 1).
- Both Urkhas stat blocks share one entry (Task 1).
- Every new entry's hash equals its reveal-table hash, so the two tables cannot drift apart (Task 1).

## Planner findings

- **The prose coverage ratchet is untouched.** `tests/npc-prose-coverage.test.mjs` compares shipped rows against the five audited books only (`AUDITED` set, line ~48); the four new entries come from other packs (Urkhas and Sacuishu from adventure books, the Dread Wisp and Gloaming from `book-3`/`book-4` adventure packs), so, like the Ink Cloud (#1774), they have no audit row and `MIN_TABLE_ENTRIES` (19) is a floor that still holds. The worker confirms by running that file.
- **Entry source field.** The existing entry's `source` is its pack folder (`pathfinder-monster-core`); each new entry uses the pack folder its item lives in (found by the worker with the scratchpad pattern below), not a made-up value.
- **Sicklight Wisp answer for the specifier:** no prose entry exists in `data/npc-prose-abilities.json` (grep for Sicklight finds only the reveal row and its test), so it is not offered. Its text is a different Go Dark ("deactivates their Sicklight Glow"; Strike "radioactive touch"), so it needs its own entry like these four; a separate ticket.

---

### Task 1: The four entries and their pins

**Files:**
- Modify: `data/npc-prose-abilities.json` (append four entries after `go-dark|will-o-wisp`)
- Test: `tests/npc-prose-go-dark-wisps.test.mjs` (new)

**Interfaces:**
- Produces: entries with keys `go-dark|urkhas`, `go-dark|gloaming-will-o-wisp`, `go-dark|sacuishu`, `go-dark|dread-wisp`; each `{ key, name: "Go Dark", source, cost: 1, requirements: ["notHasCondition:invisible"], toggleVia: { kind: "rollOption", domain: "all", option: "go-dark" }, steps: [], limitations: [<the shared-limitation sentence of the will-o'-wisp entry, naming this creature's own Strike>], summary, offSummary, reviewer, fixture: { name: "Go Dark", cost: 1, descriptionHash } }`. Summaries: Urkhas, Gloaming and Sacuishu "Go Dark: extinguish its glow and become Invisible until it uses this action again" with the creature's own glow wording; Dread Wisp "Go Dark: extinguish its Dread Flickering and become Invisible until it uses this action again"; off summaries "Go Dark: relight its glow, ending Invisible" (Dread Wisp: "relight its Dread Flickering, ending Invisible"). `reviewer` names the real pf2e 8.7.2 pack file read.

- [x] **Step 1: Read the real items.** Print each creature's Go Dark item (the scratchpad pattern: walk `~/pf2e-data/packs/pf2e`, `descriptionHash` and `renderPlain` from `scripts/npc-prose-table.mjs` and `scripts/npc-self-parse.mjs`), confirm the four hashes above and record each pack folder for `source`.
- [x] **Step 2: Write the failing tests** (`tests/npc-prose-go-dark-wisps.test.mjs`, using the real texts in `tests/fixtures/go-dark-reveal-slice.json`): the table validates (`validateProseTable`) and has four more entries than before; `findProseEntry` (the name-plus-hash lookup in `npc-prose-table.mjs`) returns each entry for its own item text and returns none for the Sicklight Wisp's text and for a one-word-changed copy; each entry's `fixture.descriptionHash` equals the `goDarkHash` of the matching `data/npc-go-dark-reveal.json` row (Urkhas covering both holders); the vocabulary builder offers the on action for each creature while not Invisible and the off action once toggled (the setup in `tests/npc-prose-abilities-vocabulary.test.mjs`), and nothing on a creature already Invisible from elsewhere.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-prose-go-dark-wisps.test.mjs` FAIL.
- [x] **Step 4: Add the four entries** to `data/npc-prose-abilities.json`.
- [x] **Step 5: Run to verify they pass, then the neighbours.** `npx vitest run tests/npc-prose-go-dark-wisps.test.mjs tests/npc-prose-table.test.mjs tests/npc-prose-coverage.test.mjs tests/npc-prose-abilities-vocabulary.test.mjs tests/npc-prose-toggle.test.mjs tests/go-dark-reveal.test.mjs tests/dungeon-combat-go-dark-reveal.test.mjs tests/dungeon-combat-go-dark-clear.test.mjs tests/dungeon-combat.npc-prose-wiring.test.mjs tests/dungeon-combat.npc-prose-execution.test.mjs` PASS.
- [x] **Step 6: Commit** `feat(#1890): Go Dark prose entries for four more wisps`.

---

### Task 2: The version bump

**Files:**
- Modify: `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 2: One full suite** on the branch before the PR (the table is loaded by many tests).
- [ ] **Step 3: Commit** `chore(#1890): bump version to <version>`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1890, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none (data only).
- **Deployment impact:** `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Dread Wisp goes dark, then attacks with its draining touch and is Hidden until it moves.
- **Owner review points:** (1) the Sicklight Wisp stays without a Go Dark entry until a ticket covers its different text; (2) the revealing Strike's Hidden comes from #1394's reveal, not from the toggle (the entries' limitation text says so).
