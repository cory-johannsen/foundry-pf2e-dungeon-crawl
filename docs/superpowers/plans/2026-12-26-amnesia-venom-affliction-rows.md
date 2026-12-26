# Amnesia Venom Affliction Rows Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add three hash-pinned amnesia venom rows to `data/npc-afflictions.json` so Acid Rain (Dezullon Thicket, DC 33) and later the DC 29 sources can expose creatures to the real venom through the existing affliction engine.

**Architecture:** Data only. Each row follows the file's existing shape and is resolved by `resolveAfflictionForItem` (hash match first, then name); no code changes. The DC 29 three-stage row pins the zombie's and captured dezullon's slightly different wordings through `reviewed.alternates`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2 pack data (`~/pf2e-data`, tag `pf2e-8.7.2`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-amnesia-venom-affliction-rows-design.md` (Refs #3719, #3647, #3649, #3481, #3672).

**Depends on:** nothing. Wiring Acid Rain's basic-burst row to the Thicket row (`affliction: "amnesia-venom-dezullon-thicket"`) belongs to the riders work (#3649) and the Acid Rain row's own plan; this plan only provides the row.

## Global Constraints

- **Rows (slugs final):** `amnesia-venom-dezullon-thicket` (Fortitude DC 33, four stages), `amnesia-venom-dezullon` (DC 29, four stages), `amnesia-venom-dezullon-three-stage` (DC 29, Stages 1 to 3). Slug scheme checked against the 19 existing rows (`<name>`, `filth-fever-dc20`): a creature suffix distinguishes same-named venoms, so the scheme fits.
- **Common:** `name "Amnesia Venom"`, `traits ["mental","poison"]`, `maxDuration 36` (6 rounds), every stage `duration 6` (1 round); each row carries the stage `text` as the card shows it. `level` copied from the source creature (Task 1 reads it).
- **Stages:** Thicket: 1 Clumsy 1; 2 Clumsy 2; 3 Confused, Off-Guard, Clumsy 3; 4 as Stage 3 and permanently forget the last hour. Dezullon: 1 Off-Guard; 2 Off-Guard, Clumsy 1; 3 Confused, Off-Guard, Clumsy 2; 4 as Stage 3 and permanently forget the last hour. Three-stage: the Dezullon's Stages 1 to 3 only. The conditions are exactly the pack text's; no damage field.
- **Stage 4's "permanently forget the last hour"** has no automatable effect: it stays in the stage's `text` (so it reaches the card and the GM) and the stage's `conditions` are applied as for any row. No new field.
- **Hash pinning:** `reviewed.sourceText` is the creature's real action description from tag 8.7.2, copied by a throwaway script (never typed), `textHash` from `descriptionHash` (`npc-prose-table.mjs`), `book` the pack's own (`battlecry-bestiary`, `pathfinder-monster-core`). The three-stage row's primary text is the Disgorged Zombie's (`outlaws-of-alkenstar-bestiary`), with `reviewed.alternates` for the Captured Dezullon's (it differs by an `<hr />`) and the Dezullon fountain's text, each `{ book, textHash, sourceText }` (the fountain's `book` its own pack). A changed pack text fails its hash and that row is refused whole.
- **Immunity:** the traits make `isImmuneToAffliction` apply unchanged; no code.
- **Left out:** the fountain's once-per-day activation, the Dezullon's own attacks, wiring the DC 29 exposures (the reporter tickets them if the owner wants them).
- Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| row | `{ name, slug, traits[], level, save: { type, dc }, maxDuration, stages: [{ conditions: [{ slug, value? }], duration, text }], reviewed: { book, textHash, sourceText, alternates? } }` | the same JSON | data/npc-afflictions.json (19 rows), scripts/afflictions.mjs:63 |
| source text | the creature item's `system.description.value` (HTML) | the pack JSON | Task 1 |
| resolution | `resolveAfflictionForItem(name, itemHtml, table, hashOf)` hash first, then name | n/a | afflictions.mjs:128 |
| conditions | `off-guard` is the PF2e v8.7.2 slug (not `flat-footed`) | n/a | Task 1 |

## Review Focus

- Each row's hash matches its real pack text; an edited text disables only that row (the whole-or-nothing refusal).
- `applyExposure` with the Thicket row gives the Fortitude DC 33 save and applies each stage's conditions per round (Clumsy 1, Clumsy 2, then Confused, Off-Guard, Clumsy 3).
- A mental-immune or poison-immune target is skipped.
- Stage 4's forget-the-hour text reaches the card.
- The Dezullon (DC 29) item never resolves to the Thicket row (DC 33), and each of the three DC 29 wordings resolves to the right row by hash.

## File Structure

- Modify `data/npc-afflictions.json`; create `tests/afflictions-amnesia-venom.test.mjs` (modelled on `tests/afflictions-swarm-venoms.test.mjs`).

---

### Task 1: Rows, pinned to the real text

**Files:** Modify `data/npc-afflictions.json`; Test `tests/afflictions-amnesia-venom.test.mjs`.

**Interfaces:**
- Produces: table entries `amnesia-venom-dezullon-thicket`, `amnesia-venom-dezullon`, `amnesia-venom-dezullon-three-stage`.

- [ ] **Step 1: Read the five real items** (Dezullon Thicket, Dezullon, Disgorged Zombie, Captured Dezullon, Dezullon Fountain) from `~/pf2e-data/packs/pf2e` and record each description, its level and the condition links; confirm the Thicket and Dezullon stage lists match the spec table.
- [ ] **Step 2: Write the failing tests** (real items read from the pack, as the swarm-venom test does): each row is loaded (`table.disabled` has none of them) and its `textHash` equals the real item's hash; the Thicket's save is Fortitude DC 33 with `maxDuration 36` and four stages of 6 seconds whose conditions are `clumsy 1`, `clumsy 2`, `[confused, off-guard, clumsy 3]`, the same as stage 3; the Dezullon's are `[off-guard]`, `[off-guard, clumsy 1]`, `[confused, off-guard, clumsy 2]`, the same; the three-stage row has three stages; stage 4's text contains "forget"; `resolveAfflictionForItem` resolves each real item to its row (zombie, captured dezullon and fountain to the three-stage row, the Dezullon to the four-stage DC 29 row, never the Thicket); one changed word disables just that row; `applyExposure` on the Thicket row starts the DC 33 save and applies stage 1's Clumsy 1 and later stages' conditions through the existing deps stubs; a mental-immune and a poison-immune target are skipped.
- [ ] **Step 3: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/afflictions-amnesia-venom.test.mjs` Expected: FAIL.
- [ ] **Step 4: Add the three rows** with a throwaway script that reads the pack texts and computes the hashes (never hand-typed); keep the file's formatting and put the rows after `xill-eggs`.
- [ ] **Step 5: Run to verify pass:** the new test, `tests/afflictions-*.test.mjs`, `tests/npc-afflictions*.test.mjs` and the whole-`scripts/`/data scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "feat(#3719): amnesia venom affliction rows"`.

## Gate

- Targeted tests and the scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: none (data only).
- No live check needed: the rows are inert until a row names them; the live check belongs to Acid Rain's plan.

## Self-review

- Spec coverage: the Thicket row (Task 1); the two DC 29 rows added but not wired (Task 1); hash pinning with the real texts and alternates (Task 1); stage 4's text kept for the GM (Global Constraints, test); immunity unchanged (test); the four spec tests (Task 1).
- Found beyond the spec: the zombie's and captured dezullon's texts differ by an `<hr />`, so the three-stage row needs `reviewed.alternates` (already supported, #3562); the fountain's text is a third pinned wording.
- Left to code reads at implementation: each creature's level, the fountain's exact description location, and whether the fountain's text equals one of the others.
- Types: the three slugs and `reviewed.alternates` are named the same everywhere.
