# Basic-Save Bursts That Shrink "by Squares" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thirteen troop burst abilities whose area shrinks when the troop is "reduced to 8 or fewer squares" run as reviewed `basicBurst` rows: a 10-ft burst, 5 ft at 2 or fewer segments.

**Architecture:** The wording equals 2 segments (Troop Defenses glossary: a segment is 4 squares), so the rows use the existing `burst: [{ feet: 10 }, { feet: 5, whenSegmentsAtMost: 2 }]` shrink. The validator gains an authoring alias `whenSquaresAtMost` (a multiple of 4) that the loader converts to segments; the audit learns the squares wording; thirteen rows are added.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, `tools/`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-basic-burst-squares-design.md` (Refs #3648, #3481, #3651).

**Depends on:** nothing blocking: #3481's family is on `main`. **Shared seam:** the #3647 plan (`2026-12-25-basic-burst-riders.md`) also edits `rowProblems` and the table in `npc-basic-burst.mjs`; whichever merges second rebases onto the other's `noExtra` lists and rows (no behavioural overlap).

## Global Constraints

- **Text (pf2e 8.7.2; read each from the pack, never memory):** each of the 13 abilities reads "reduced to 8 or fewer squares" for its smaller burst. Troop Defenses glossary (`PF2E.NPC.Abilities.Glossary.TroopDefenses`): four segments of 4 squares; crossing the higher threshold leaves 3 segments (12 squares), the lower 2 segments (8 squares). So 8 squares = `whenSegmentsAtMost: 2`.
- **The 13 abilities (carriers):** Aim as One (Planar Terra-cotta Squadron, Terra-Cotta Garrison: two distinct texts), Bolt Barrage (Hryngar Breccia Squad), Cosmic Explosion (Soul Swarm), Fire Crossbows! (Angry Mercenary Squad, Gorumite Infantry, Mercenary Squad: three texts), Hurl Axes (Besieged Logging Crew), Missile Volley (Nightmarchers), Rain of Knives (Hana's Hundreds), Rain of Seeds (Leshy Mob), Rain of Splinters (Twigjack Bramble), Seed Volley (Harvest Regiment). **Seiya! Soiya! (Dancing Night Parade) stays a GM card** (3d10 sonic and 4d6 mental: a second damage line no trait limits, #3651's category); the audit reports it under "second damage line"; its row waits on #3651's spec; the reporter is asked to note it on #3651 (a File request, when the dispatcher says).
- **The alias:** a `burst` entry may carry `whenSquaresAtMost` instead of `whenSegmentsAtMost`, only as a positive multiple of 4 (`6` is rejected as off a segment boundary; `12` loads as 3 segments, `8` as 2); both on one entry is a problem; the loader normalises to `whenSegmentsAtMost = squares / 4` before the rest of the code sees the row, so `burstFeetFor` is unchanged. The shipped rows may use either form; they use `whenSquaresAtMost: 8` so the reviewed wording stays visible.
- **No new fields, no executor change.** Untyped damage and flat bonuses (`(3d8+13)`, `untyped`) already pass the validator (Aim as One, Missile Volley, Rain of Seeds). The row's `reviewer` note reads "8 squares = 2 segments (Troop Defenses glossary)". A changed pack text (its `descriptionHash`) disables the row.
- `dungeon-combat.mjs` is not touched. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| segments | `troopSegments(actor)` a number from the system's troop thresholds (4, 3, 2, 1) or null/NaN when unreadable | `system.attributes.hp.segments` thresholds | troop-segments.mjs, #3481 tests |
| burst | `burstFeetFor(row, segments)`: the smallest shrunk `feet` whose `whenSegmentsAtMost >= segments`, else the unconditional entry | n/a | npc-basic-burst.mjs:124 |
| item text | `item.system.description.value` HTML; `descriptionHash` pins it | same | npc-prose-table.mjs |
| audit result | `{ segmentShrink: { feet, whenSegmentsAtMost } | null, rest[] }` per text | n/a | tools/audit-basic-burst-saves.mjs:117 |

## Review Focus

- At 4 and 3 segments the burst is 10 ft; at 2 segments (8 squares) it is 5 ft; at 1 segment 5 ft; an unreadable count gives the larger burst.
- `whenSquaresAtMost: 6` is rejected; `12` loads as 3 segments; both fields on one entry are rejected; a duplicate threshold across the two spellings (`whenSquaresAtMost: 8` and `whenSegmentsAtMost: 2`) is rejected.
- A changed pack text disables the row; Seiya! Soiya! stays a card and is reported under "second damage line".
- Every existing row (Sacred Salvo and the rest) loads and behaves unchanged.
- The 13 rows' `rangeFeet`, save DC, damage formulas and types equal their pack text (hash-pinned from the pack item, never typed).

## File Structure

- Modify `scripts/npc-basic-burst.mjs` (validator alias and loader conversion), `data/schema/npc-basic-burst-saves.schema.json`, `tools/audit-basic-burst-saves.mjs` (the squares wording), `data/npc-basic-burst-saves.json` (13 rows), `tests/fixtures/npc-basic-burst-slice.json`, `docs/architecture.md` only if an import changes.
- Create `tests/npc-basic-burst-squares.test.mjs`; extend `tests/audit-basic-burst-saves.test.mjs`.

---

### Task 1: The squares alias and the audit wording

**Files:** Modify `scripts/npc-basic-burst.mjs`, `data/schema/npc-basic-burst-saves.schema.json`, `tools/audit-basic-burst-saves.mjs`; Test `tests/npc-basic-burst-squares.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`.

**Interfaces:**
- Produces: `SQUARES_PER_SEGMENT = 4`; `validateBasicBurstTable` accepts `burst[i].whenSquaresAtMost` and returns rows already normalised to `whenSegmentsAtMost` (so `burstFeetFor` and the executor see only segments); the audit's `segmentShrink` is set from either wording ("N or fewer squares" gives `whenSegmentsAtMost: N / 4`, only when N is a multiple of 4).

- [ ] **Step 1: Write the failing tests:** validation accepts `{ feet: 5, whenSquaresAtMost: 8 }` and the loaded row has `whenSegmentsAtMost: 2`; `12` becomes 3; `6`, `0`, `-4`, a string and a decimal are rejected with a message naming the segment boundary; both fields on one entry, and a squares entry that duplicates another entry's segment threshold, are rejected; `burstFeetFor` of a normalised row is 10 at 4 and 3 segments, 5 at 2 and 1, 10 at `NaN`/null; the audit classifies a real "reduced to 8 or fewer squares" text (Terra-Cotta Garrison's Aim as One, from the fixture slice) as covered with `segmentShrink: { feet: 5, whenSegmentsAtMost: 2 }` and a "4 or fewer squares" text as 1 segment; Seiya! Soiya! (real text) is "not covered" with the reason "second damage line"; an "8 or fewer squares" text with an extra rider sentence stays not covered.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-basic-burst-squares.test.mjs tests/audit-basic-burst-saves.test.mjs tests/npc-basic-burst.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator branch in `rowProblems` (accept the alias, check the multiple of 4, reject both fields) and the conversion in `validateBasicBurstTable` (copy the row with segments); the schema `oneOf`; and the audit: extend `SHRINK_RE` (76:const SHRINK_RE = /^(?:When|Once|If) [^.]*?(?:reduced|reduces|is reduced)[^.]*? to (\d+)(?: or fewer)? segments?,? (?:this|the|that) (?:area|burst) (?:decreases|is reduced|shrinks|becomes|changes) to (?:a |an )?\{T:burst:(\d+)\}\.?$/i;
90:  const areas = sentences.filter((s) => !SHRINK_RE.test(s) && !SQUARES_RE.test(s)).join(" ").match(/\{T:/g).length;) with the squares alternative so `segmentShrink.whenSegmentsAtMost` is computed from squares/4.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-basic-burst-execute.test.mjs`, `tests/npc-basic-burst-wiring.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3648): basic-burst rows accept a squares threshold; the audit reads it"`.

### Task 2: The thirteen rows and the live check

**Files:** Modify `data/npc-basic-burst-saves.json`, `tests/fixtures/npc-basic-burst-slice.json`; Test extend `tests/npc-basic-burst-squares.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`.

- [ ] **Step 1: Write the failing tests** (unlinked troops from the real pack items: Terra-Cotta Garrison, Gorumite Infantry, Leshy Mob): each shipped row's `descriptionHash` equals `descriptionHash` of its real pack item; at 4 and 3 segments the burst is 10 ft, at 2 segments 5 ft; an unreadable segment count gives 10; a changed pack text disables its row; Seiya! Soiya! matches no row; the audit reports exactly these 13 texts newly covered (Aim as One twice, Fire Crossbows! three times: 14 pack texts / 13 distinct names) and the shipped table has no problems and no duplicate `name|descriptionHash`.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-basic-burst-squares.test.mjs tests/audit-basic-burst-saves.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement:** run the audit CLI (`PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-basic-burst-saves.mjs --json`) to list the covered texts and write each row from its audit output (name, hash by `descriptionHash` in a throwaway script, `rangeFeet`, `burst: [{ feet: 10 }, { feet: 5, whenSquaresAtMost: 8 }]`, save, damage lines, a `reviewer` note "8 squares = 2 segments (Troop Defenses glossary)"); add the real items to the slice fixture.
- [ ] **Step 4: Run to verify pass:** the two files plus `tests/npc-basic-burst*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Leshy Mob at 4 segments offers Rain of Seeds with a 10-ft burst; reduced to 2 segments the same ability offers a 5-ft burst; a Terra-Cotta Garrison's Aim as One resolves at 5 ft at 2 segments.
- [ ] **Step 6: Commit** `git commit -m "feat(#3648): the thirteen squares-shrinking basic-burst rows"`.

## Gate

- Targeted tests, the whole-`scripts/` scan guards and the cycle check pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: no import changes (docs untouched unless the check says otherwise).
- Live check (Task 2 Step 5); the ticket goes to `verification`. After merge, when the dispatcher says: a File request to the reporter to note Seiya! Soiya! on #3651.

## Self-review

- Spec coverage: the validator guard and loader conversion (Task 1); the audit's squares wording and the Seiya! Soiya! reason (Task 1); the 13 hash-pinned rows with the reviewer note (Task 2); the spec's five tests (Tasks 1-2: 4/3/2 segments, unreadable count, 6 rejected and 12 as 3, changed text, Seiya! card).
- Found beyond the spec: the alias is normalised in the loader so the executor and `burstFeetFor` stay untouched; the #3647 plan edits the same validator and table, so the later merge rebases; 14 pack texts make 13 distinct abilities (the spec says 13 rows, matching distinct names with two Aim as One texts: confirm in Task 2 Step 3 whether one row per text is needed, since rows are keyed by `name|descriptionHash`, giving 14 rows if the hashes differ).
- Left to code reads at implementation: the exact `SHRINK_RE` edit, each row's range, DC and damage from the pack item, and whether the two Aim as One texts and three Fire Crossbows! texts hash differently (one row per distinct hash).
- Types: `whenSquaresAtMost`, `whenSegmentsAtMost`, `SQUARES_PER_SEGMENT`, `segmentShrink` are named the same in every task.
