# Journal Encounter Block: Multiple Forces and Per-creature Ally or Hostile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A journal entry's `Encounter:` block can describe more than one force with `Force: <name>` sections (#2406) and can place a named creature on a side with an `(ally)` or `(hostile)` tag (#2407); the Generate Encounter builder opens with each force and its pinned creatures.

**Architecture:** The flat block stays exactly as it is and fills force 1. A new pure module `scripts/journal-encounter-forces.mjs` splits the block lines into the top block and `Force:` sections, parses a section's keys (Traits, Exclude, Creatures, Hostility, Allied; Environment, Boss, Difficulty, Loot and Pay NPC gear are listed in the notice and ignored there), strips `(ally)`/`(hostile)` tags from creature names, decides each creature's force (its section's force, or the shared auto-created "Allies"/"Hostiles" force when the tag differs from the force's alignment), and validates. `readEncounterBlock` in `scripts/journal-encounter.mjs` calls it after the existing parse and resolves each force's creatures through the existing `resolveCreatures` (pin cap `MAX_PINS_PER_FORCE`, `encounter-pins.mjs` ~8). The builder prefill gains `prefill.forces` (extra forces after force 1), which `chooseEncounterForces` (`encounter-forces-dialog.mjs` ~599-608) turns into forces through `defaultForce(i, ...)`. Spawning is unchanged (#1443's allied handling). Call-through only in both existing files.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-journal-block-forces-design.md`. Refs #2406, #2407, #1733, #1443, #1574.

## Global Constraints

- **Section syntax (spec 1, Task 1):** after the top block (the existing `findEncounterBlock` output, which already contains `Force: <name>` lines because `KEY_LINE` matches them), a line that is exactly `Force: <name>` (any case, name non-empty) starts a section running to the next `Force:` line or the end of the block. A section accepts **Traits, Exclude, Creatures, Hostility (`players` | `all`), Allied (`yes` | `no`)**, matched case-insensitively; **Environment, Boss, Difficulty, Loot and Pay NPC gear** are encounter-wide, read only from the top block and, in a section, **listed in the notice and ignored**. The top block is parsed exactly as today (an unknown key there is still reported as unknown; Hostility/Allied/Force in the top block keep today's "unknown key" result: `parseEncounterBlock` gains an optional second argument for the section key table and its default is unchanged). Example from the spec:
  ```
  Encounter:
  Environment: forest
  Creatures: Troll x2
  Force: Bandits
  Traits: humanoid
  Creatures: Bandit Captain, Ruffian x3
  Hostility: all
  Force: Hunters
  Creatures: Elf Scout (ally)
  Allied: yes
  ```
- **Per-creature tags (spec 2, Task 1):** a creature name may end in `(ally)` or `(hostile)` (case-insensitive, after any count marker: `Ruffian x3 (ally)`), stripped before `parseCountedName`. No tag: the creature stays in its section's force and takes that force's alignment. A tag **matching** the force's alignment (an allied force and `(ally)`; a non-allied force and `(hostile)`): no change. A **differing** tag: the creature goes to an auto-created force of that side, **"Allies"** (`allied: true`, `hostility: "players"`) or **"Hostiles"** (not allied), **one auto force per side shared by every section** (and by the top block's creatures: force 1 is non-allied, so `(ally)` there goes to "Allies", `(hostile)` stays). The auto forces are appended after the sections; their names are localized (`PF2EDC.JournalEncounter.AutoForceAllies/Hostiles`, `lang/en.json`). A section's own name colliding with "Allies"/"Hostiles" (case-insensitive) is a repeated force name (below), so the builder never gets two.
- **Validation (spec 3, Task 2):** notices (dropped, never fatal; the existing one combined `BlockNotice`): an unknown key in a section, an unknown Hostility or Allied value, a repeated force name (case-insensitive; the later section is dropped), a creature not found (existing `missing`), an empty section (no usable creatures, traits or excludes), creatures beyond `MAX_PINS_PER_FORCE` (10) per force (existing `overCap`, now per force), and a force count beyond the builder's own limit. **Task 2 Step 1 reads whether the builder has a force limit** (none was found in `encounter-forces-dialog.mjs`; if there is none, no force-cap check or test is built and the plan says so on the ticket). Pinned XP counts against that force's share as for a hand-pinned creature (the builder's own handling; no change).
- **Prefill (spec 4, Task 3):** force 1 as today (`prefillFirstForce`); extra forces through `defaultForce(i, { name, hostility, allied?, filters: { ...base.filters, traits, excludeTraits }, pinned })`, shares from the builder's defaults (`equalShares(forces.length)`; no `Share` key), `allied: true` present only when true (`encounter-force-model.mjs` ~71). Each field the block sets shows "from the entry" as its reason (`BLOCK_REASON`).
- **Spawning (spec 5):** unchanged. **Failure (spec 6):** a malformed section is a notice and the builder opens with what could be read, as today; `readEncounterBlock` still never throws.
- **Left out (spec 7):** a per-force Environment or Difficulty (the budget is encounter-wide) and a `Share` key.
- Runtime change (`scripts/`, `lang/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2406 and #2407, both stay open; each goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| journal page content | n/a | ProseMirror HTML with paragraph breaks; `htmlToLines` (~39) turns it into lines; Task 1 Step 1 prints a live entry's lines for a block with sections (a real entry the owner points to, or a scratch entry made through the ops-verifier) |
| creature index entries | `{ pack, id, name, level }` | `api.findCreatures({ namePattern })` results as `resolveCreatures` reads them (live shape unchanged) |
| builder forces | `defaultForce(i, ...)` plain objects | the same objects the dialog holds in `forces`; `allied` only when true |
| force alignment | n/a | `hostility` `"players"` / `"all"`, `allied` boolean, as `normalizeForce` (~60-71) stores them |

Type branches: flat block versus sections; untagged, matching and differing tags; tag on force 1 versus a section; tag before or after a count; both auto forces versus one; repeated, empty or capped sections; plain-text lines versus HTML-derived lines.

## Review Focus

- The flat block behaves exactly as before, including its unknown-key notices (Task 1).
- Sections split on `Force:`; keys match case-insensitively; an encounter-wide key in a section is ignored with a notice (Task 1).
- A differing tag creates the shared auto force once, even across two sections; untagged and matching tags stay in their force (Task 2).
- An unknown creature, a duplicate force name, an empty section, the pin cap and (if it exists) the force cap each give a notice, never an exception (Task 2).
- The builder opens with each force and its pins; the line-preserving reader still handles ProseMirror HTML with the new lines (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's test runs `generateFromJournal` over a live-shaped HTML entry with sections and tags (stubbed API and builder) and asserts the builder's `prefill.forces`; it must **fail** while the module, call-through or dialog prefill is absent.
- **Mutations (each turns the named test red, run once, noted on the ticket):** creating one auto force per section instead of one shared (Task 2); treating a matching tag as differing (Task 2); reading an encounter-wide key from a section (Task 1); dropping the per-force pin cap (Task 2).

---

### Task 1: Sections and tags (pure parser)

**Files:** Create `scripts/journal-encounter-forces.mjs` (`splitForceSections`, `parseSectionBlock`, `parseTaggedCreatures`); modify `scripts/journal-encounter-block.mjs` (`parseEncounterBlock(blockLines, keys = KEYS)`; default unchanged). Test: `tests/journal-encounter-forces.test.mjs`; regression `tests/journal-encounter-block.test.mjs`.

**Interfaces:** `splitForceSections(blockLines) -> { top: string[], sections: [{ name, lines: string[] }] }`; `parseSectionBlock(lines) -> { fields: { traits?, exclude?, creatures?, hostility?, allied? }, ignoredKeys: string[], unknownKeys: string[] }`; `parseTaggedCreatures(text) -> [{ name, count, tag: "ally" | "hostile" | null }]`.

- [x] **Step 1 (live gate, read-only):** print a live entry's `htmlToLines` output for a block with two sections (real entry or a scratch one via the ops-verifier) and the builder's force limit if any (`grep` for a cap and the Add Force handler ~872); paste on #2406.
- [x] **Step 2: Write the failing tests** (HTML-derived lines beside plain text): the flat block unchanged (every existing `journal-encounter-block` test passes unmodified); `splitForceSections` on the spec example; case-insensitive keys; encounter-wide keys in a section land in `ignoredKeys`; tags with and without counts (`Elf Scout (ally)`, `Ruffian x3 (hostile)`, `2x Orc (Ally)`). FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/journal-encounter-forces.test.mjs tests/journal-encounter-block.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2406 #2407: parse Force sections and creature tags`).

### Task 2: Forces, auto forces and validation

**Files:** Modify `scripts/journal-encounter-forces.mjs` (`buildBlockForces(top, sections, { resolveCreatures, knownTraits, localize }) -> Promise<{ forces, problems }>`; never throws). Test: `tests/journal-encounter-forces-build.test.mjs`.

**Interfaces:** `forces` is the extra forces list `[{ name, hostility, allied, filters: { traits, excludeTraits }, pins }]` after force 1; force 1's own creatures and tags are returned as `{ first: { pins }, ... }` so a differing tag on force 1 still moves its creature to "Allies". `problems` are the strings for the existing combined notice.

- [x] **Step 1 (live gate, read-only):** read how `blockToSuggestion` validates a section's Traits/Exclude (reuse it, per section, for known traits) and whether the builder has a force limit; paste on #2406.
- [x] **Step 2: Write the failing tests:** Review Focus lines 3 and 4 (shared auto force once across two sections; matching tags stay; Hostility and Allied values validated; unknown creature, duplicate force name, empty section, per-force pin cap, force cap if it exists: each a notice and a drop; pinned counts per force). FAIL.
- [x] **Step 3: Implement.** **Step 4: Run:** `npx vitest run tests/journal-encounter-forces-build.test.mjs tests/journal-encounter-forces.test.mjs tests/encounter-pins*.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2406 #2407: build the block's forces and auto forces`).

### Task 3: Wire the journal flow and the builder

**Files:** Modify `scripts/journal-encounter.mjs` (`readEncounterBlock` calls `splitForceSections`/`buildBlockForces`, returns `forces` and appends problems; `blockHasContent` counts extra forces; `blockBuilderArgs` puts `forces` in the prefill), `scripts/encounter-forces-dialog.mjs` (`prefillInitialState` carries `forces`; a pure `prefillExtraForces(prefill)` builds them through `defaultForce`; `buildForcesDialogConfig` starts `forces = [first, ...extra]` with `nextIndex` and shares from `equalShares`), `lang/en.json` (the two auto-force names, any new notice strings). Test: `tests/journal-encounter-forces-wiring.test.mjs`; regression `tests/journal-encounter.test.mjs`, `tests/encounter-forces-dialog*.test.mjs`.

- [ ] **Step 1: Write the failing tests:** Review Focus line 5 (the builder's initial forces for the spec example: force 1, "Bandits" hostility `all` with its pins, "Hunters" `allied: true` with Elf Scout; the "from the entry" reasons; a block with no sections yields exactly today's prefill; the HTML path). FAIL.
- [ ] **Step 2: Implement** (call-through lines only in the existing files). **Step 3: Run:** `npx vitest run tests/journal-encounter-forces-wiring.test.mjs tests/journal-encounter.test.mjs tests/encounter-forces-dialog*.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2406 #2407: the builder opens with the block's forces`).

### Task 4: Wiring, architecture and live check

**Files:** Modify `docs/architecture.md` only if imports changed (run `update-architecture-docs`); Test `tests/journal-encounter-forces-e2e.test.mjs`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red); FAIL while wiring is absent. **Step 2:** fix gaps.
- [ ] **Step 3: Run:** the wiring test, Tasks 1-3 tests, the whole-scripts scan guards (dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [ ] **Step 4: Mutations** (above), run once, noted on the ticket. **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, one importer); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a journal entry with the spec example: Generate Encounter opens with three forces (the allied Hunters flagged), a differing tag lands its creature in "Allies"/"Hostiles", and spawning an allied force is friendly (#1443). Note results on #2406 and #2407. **Step 7: Commit** (`#2406 #2407: wire the journal forces`).

---

## Gate

- **Architecture impact:** a new `scripts/journal-encounter-forces.mjs` with one importer (`journal-encounter.mjs`); Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `lang/`: a world reload, no restart, no `ops` ticket.
- **Verification (live, both tickets to `verification`):** Task 4 Step 6.
- **Owner-review points (spec):** the `Force:` section syntax and the `(ally)`/`(hostile)` tags are the specifier's call for format; a tag that differs from its force moves the creature into an auto "Allies" or "Hostiles" force because the builder's model has no per-creature alignment.
- **Design points (review notes):** the top block is parsed exactly as today; a force limit check exists only if the builder has one (Task 1 Step 1).
- **Ordering:** Tasks 1-4 in order. `journal-encounter.mjs` and `encounter-forces-dialog.mjs` seams overlap other open plans: run one at a time.
