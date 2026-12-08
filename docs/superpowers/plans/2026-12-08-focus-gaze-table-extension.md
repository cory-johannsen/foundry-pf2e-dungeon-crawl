# Focus Gaze Table Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add eight reviewed, sibling-save-opted-in entries to `AURA_LINKED_ABILITIES` so the Focus Gaze and Focused Gaze abilities of the Mothman, Bandersnatch, Augur, Eremite, Interlocutor, Ostiarius, Sacristan and Bythos become automatic, and move the audit annotations to match.

**Architecture:** Data only, plus audit upkeep. Each entry sets `siblingSave: true` (#1788) so `parseSaveAbility` reads the save type and DC from the creature's same-named aura item, and carries the hand-transcribed normal and greater outcomes. No change to `aura-linked-save.mjs`, the matcher, the save executor, or `parseSaveAbility`.

**Tech Stack:** Foundry VTT v13 module (ESM `.mjs`), vitest, JSON fixtures.

**Spec:** `docs/superpowers/specs/2026-12-08-focus-gaze-table-extension-design.md` (#1773)

## Global Constraints

- Entries are text-guarded (`verifiedText`) so a changed compendium text disables the entry; the DC comes only from the sibling (never in the entry); a failed prior-state or DC lookup never applies the greater effect.
- Anguished Flame is NOT in this ticket (#1795); Consume Death is #1784; Shemhazian is #1785.
- A piece the module cannot model is a `gmNote`; no new effect kind, no mechanism change.
- Every merge bumps `module.json` patch version (fetch first; never reuse a number).

## Deployment impact

None. Module data and fixtures only; no `tools/agent-service/` change, no `ops` ticket. Because the gazes are used by live AI creatures, the worker moves #1773 to `verification` (open) after merge, merging with explicit `--subject/--body` containing only "Refs #1773"; the live check is any one of the eight creatures gazing at a PC.

## Architecture impact

None. No file's imports change.

## The eight entries (reviewed against the real pf2e text and each creature's sibling aura)

All entries: `name` "Focus Gaze" (Bythos: "Focused Gaze"), `save: "will"`, `siblingSave: true`, `creatures: ["<Creature>"]`. The save DC is the sibling's. Where the item has the `visual` trait the descriptor also carries `targetFilter: { requiresSight: true }` (a blinded target can't be gazed at, as #1607's Petrifying Gaze); Bythos's Focused Gaze has only the `concentrate` trait, so it does not (note this in its reviewer comment). `verifiedText` strings are taken from the real text as rendered by `renderNpcAbilityPlain` (copy them from the fixture in Task 1, as the existing entries do). "1 round" is 6 seconds.

| Creature (sibling aura, DC) | Prior state | Normal failure (crit failure) | Greater failure | Limit |
|---|---|---|---|---|
| Mothman (Portentous Gaze, 25) | frightened | Frightened 1 (Frightened 2) | Frightened 1 (2) plus Stupefied 1 for 86400 s | `immuneSeconds: 60` |
| Bandersnatch (Confusing Gaze, 35) | none | Confused 6 s (same) | none | `immuneUntil: "untilSourceNextTurn"` |
| Augur (Feel the Blades, 17) | none | Frightened 1 (Frightened 2) | none | `immuneUntil: "untilSourceNextTurn"` |
| Eremite (Paralytic Perfection, 40) | paralyzed | Paralyzed 6 s (same) | Paralyzed 6 s plus Doomed 1 | `immuneUntil: "untilSourceNextTurn"` |
| Interlocutor (Glimpse of Stolen Flesh, 29) | stunned | Stunned 1 (same) | Stunned 1 plus Clumsy 2 for 60 s | `immuneUntil: "untilSourceNextTurn"` |
| Ostiarius (Whispering Wounds, 21) | sickened | Sickened 1 (same) | Sickened 1 plus Fascinated 6 s plus `{ kind: "hostileActionBlock", durationSeconds: 6 }`, `gmNote` "Fascinated by the ostiarius and can't use hostile actions for 1 round; it ends early if the ostiarius takes a hostile action against the creature or its allies (not tracked by the module)" | `immuneSeconds: 3600` (immune for 1 hour whether the save succeeds or fails) |
| Sacristan (Staggering Servitude, 27) | stunned | Stunned 1 (same) | Stunned 1 plus Stupefied 2 for 60 s | `immuneUntil: "untilSourceNextTurn"` |
| Bythos, Focused Gaze (Confusing Gaze, 34) | none | Confused 6 s (Confused for 1d4 rounds: `{ dice: "1d4", unit: "rounds" }`) | none | `oncePerTurnPerTarget: true` (no immunity) |

`priorState` is `{ kind: "condition", slug }`; success and critical success are no effect (`failures(...)`); the greater block is `greater: { failure, criticalFailure? }` with the same shape as Medusa's and the Evangelist's (a critical greater failure is stated only for Mothman, whose normal critical failure is Frightened 2).

## Planner decisions

- **Fixture of real items.** The eight creatures are not in `tests/fixtures/npc-save-ability-slice.json`. Task 1 creates `tests/fixtures/npc-focus-gaze-sibling-items.json`, copying verbatim from `~/pf2e-data/packs/pf2e` the gaze item and its sibling aura item for each creature: `{ creature, pack, gaze: <item>, sibling: <item>, languages? }` where an item is `{ name, type, system: { actionType, actions, traits, frequency, description, rules } }`. Sources: `pathfinder-bestiary-3/mothman.json`, `pathfinder-monster-core/bandersnatch.json`, `pathfinder-monster-core-2/{augur,eremite,interlocutor,ostiarius,sacristan,bythos}.json`.
- **`auraLinkedAuditRows` must not leak into the slice golden.** `tests/npc-ability-parse-coverage.test.mjs` compares the table's gmNoted creatures with the slice-derived golden; the new entries are not in the slice. Task 3 adds `siblingSave: boolean` to each audit row and makes that comparison use only rows with `siblingSave` false, and `creatures` is set explicitly on every new entry (the old index-based `CREATURES` fallback must not be reached).
- **Audit annotations:** after this ticket Anguished Flame's row is re-pointed to #1795 and the two Consume Death rows to #1784 (the #1194 map still says 1773 for all three); the eight served rows leave the inventory.

## Review Focus

- Two creatures with the same ability name and save (Eremite/Interlocutor/Ostiarius/Sacristan all have `Focus Gaze`/`will`): each text picks only its own entry (Task 1 test).
- Each gaze with its real sibling parses to `family: "auraLinked"`, `mode: "auto"`, and the sibling's DC; without the sibling (removed from `siblings`) it is not offered (Task 1 test).
- A one-word drift in any verified text disables that entry only (Task 1 test).
- The greater effect never applies when the target was not already in the prior state (existing executor behaviour; covered by one parametrised descriptor check).
- Ostiarius's immunity window is 1 hour on a success too (descriptor test), and Mothman's is 1 minute.

### Task 1: Fixture, the three no-prior-state entries

**Files:**
- Create: `tests/fixtures/npc-focus-gaze-sibling-items.json`
- Modify: `scripts/npc-aura-linked-abilities.mjs`
- Test: `tests/npc-focus-gaze-entries.test.mjs`

**Interfaces:**
- Produces: three `AURA_LINKED_ABILITIES` entries (Augur, Bandersnatch, Bythos) per the table; a shared test helper in the new test file `parseGaze(creature, { withSibling = true } = {})` that builds the gaze item (with `name`) and calls `parseSaveAbility(item, { siblings: withSibling ? [sibling] : [] })`.

- [ ] **Step 1: Create the fixture** by copying the eight gaze items and eight sibling items verbatim from the pf2e data (a short node script run once and not committed is fine; the committed file is the artifact).
- [ ] **Step 2: Write the failing tests** for the three entries: each parses to `{ family: "auraLinked", mode: "auto", save: "will" }` with `dc` 17 (Augur), 35 (Bandersnatch), 34 (Bythos) from the sibling; the normal failure conditions and durations per the table, success and critical success are `none`; `immuneUntil` is `"untilSourceNextTurn"` for Augur and Bandersnatch; Bythos has `oncePerTurnPerTarget: true`, its critical failure is `confused` with `{ dice: "1d4", unit: "rounds" }`, and it has no `priorState`; the shape is `{ rangeFeet: 30 }` (Bandersnatch 20); with the sibling removed (`withSibling: false`) each returns null; a one-word change to the gaze text returns a non-`auraLinked` result (null for these); Augur's real text is not matched by the Bandersnatch entry and vice versa (each entry's `verifiedText` strings are absent from the other's plain text).
- [ ] **Step 3: Run** `npx vitest run tests/npc-focus-gaze-entries.test.mjs` → FAIL.
- [ ] **Step 4: Implement** the three entries with reviewer comments in the file's existing style (what the sibling aura says, what the greater effect is, which pieces are GM notes).
- [ ] **Step 5: Run** the new test plus `tests/npc-aura-linked-abilities.test.mjs tests/npc-ability-parse-sibling-save.test.mjs` → PASS.
- [ ] **Step 6: Commit** `git add -A && git commit -m "#1773: Augur, Bandersnatch and Bythos gaze entries"`

### Task 2: The five prior-state entries

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs`
- Test: `tests/npc-focus-gaze-entries.test.mjs`

- [ ] **Step 1: Write the failing tests** for Mothman, Eremite, Interlocutor, Ostiarius, Sacristan: each parses auto with the sibling DC (25, 40, 29, 21, 27); `priorState` per the table; normal and greater failure conditions and durations exactly per the table (Mothman's critical failure is Frightened 2, and its greater critical failure is Frightened 2 plus Stupefied 1 for 86400 s); Ostiarius's greater failure carries the `hostileActionBlock` effect and the `gmNote` text above, and `immuneSeconds` is 3600 on its descriptor while Mothman's is 60; the other four have `immuneUntil: "untilSourceNextTurn"`; every block names only known conditions (reuse the "four degrees of known conditions" assertion from `tests/npc-aura-linked-abilities.test.mjs` over the new entries); drift and missing-sibling cases as in Task 1.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** the five entries. **Step 4: Run** → PASS (also `tests/npc-aura-linked-abilities.test.mjs`).
- [ ] **Step 5: Commit** `git add -A && git commit -m "#1773: Mothman, Eremite, Interlocutor, Ostiarius and Sacristan gaze entries"`

### Task 3: Audit upkeep

**Files:**
- Modify: `scripts/npc-aura-linked-abilities.mjs` (`auraLinkedAuditRows`), `tests/npc-ability-parse-coverage.test.mjs`, `tests/npc-aura-linked-abilities.test.mjs`, `tests/fixtures/npc-prose-audit.json`, `tests/fixtures/npc-prose-long-tail-audit.json`, `tools/audit-prose-long-tail.mjs`, `tests/audit-prose-long-tail.test.mjs`, `module.json`

- [ ] **Step 1: Write the failing tests:** `auraLinkedAuditRows()` rows carry `siblingSave` (true for exactly the eight new creatures, false for the rest) and every row has a non-empty `creatures` array; `tests/npc-ability-parse-coverage.test.mjs`'s "agrees with the table's own audit rows" compares only `siblingSave === false` rows; a new test lists the eight sibling creatures and their gmNoted ones (only Ostiarius).
- [ ] **Step 2: Run** `npx vitest run tests/npc-aura-linked-abilities.test.mjs tests/npc-ability-parse-coverage.test.mjs` → FAIL, then **implement** the `siblingSave` field in `auraLinkedAuditRows` and the two test edits → PASS.
- [ ] **Step 3:** Regenerate the prose inventory: `PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-prose-abilities.mjs` (the tool already passes each creature's items since #1788) and check `git diff --stat tests/fixtures/npc-prose-audit.json` removes exactly the eight rows (Focus Gaze: Mothman, Bandersnatch, Augur, Eremite, Interlocutor, Ostiarius, Sacristan; Focused Gaze: Bythos); if anything else drifts, revert and delete just those eight rows and fix `counts` by hand. Then `node tools/audit-prose-long-tail.mjs > /dev/null` twice (the second run leaves no diff).
- [ ] **Step 4:** In `tools/audit-prose-long-tail.mjs`'s `SENSE_SCREEN`: delete the eight served rows (ticket 1773), re-point `Focus Gaze:1ff2e39d3a7ca3` (Anguished Flame) to `T(1795)` and `Consume Death:05324007d5ec35` and `Consume Death:0ce3edd97cdee0` to `T(1784)`; in `tests/audit-prose-long-tail.test.mjs` update the entry-count and per-ticket assertions from the file's current values (read them; other tickets' plans edit the same lines, so never hard-code from this plan): 1773 becomes absent, 1795 and 1784 appear with 1 and 2, and the total falls by 8. Regenerate the long-tail fixture again after the edit and re-run it twice.
- [ ] **Step 5:** `git fetch origin`; bump the `module.json` patch version past `origin/main`'s.
- [ ] **Step 6: Gate:** full `npx vitest run` → PASS (including `tests/npc-ability-parse-coverage.test.mjs`, `tests/npc-prose-long-tail-coverage.test.mjs`, `tests/audit-prose-long-tail.test.mjs`).
- [ ] **Step 7: Commit** `git add -A && git commit -m "#1773: audit upkeep and version bump"`; open the PR "Refs #1773", merge with explicit `--subject/--body`, apply `verification`, release `in progress` and `claimed`.
