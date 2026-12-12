# NPC Save Remainder, Batch 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the reviewed override table `data/npc-save-overrides.json` (pinned by `descriptionHash`), the umbrella's "every one of the 194 abilities is classified exactly once" test, and the first batch of entries: the class A abilities that survive a full-text re-screen. **No entry is implemented until the owner has approved it** (see "Owner approval gate").

**Architecture:** A new loader and matcher `scripts/npc-save-overrides-table.mjs` that `findNpcAbilityOverride` (`scripts/npc-ability-overrides.mjs`, called from `npc-ability-parse.mjs:895`) consults after its in-file `NPC_ABILITY_OVERRIDES`; the table supplies the same descriptor fields (`degrees`, `immuneSeconds`, `targetFilter`, `shape`). A committed classification fixture plus a test pins the umbrella's appendix.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-save-remainder-umbrella-design.md`; builds on #935/#987 (outcome grammar), #984 (hash-pinned reviewed tables), #1352 (`tests/fixtures/npc-save-ability-audit.json`).

## Global Constraints

- **The rule (spec):** an ability fits a reviewed override only if every degree is a per-degree condition or penalty, an immunity, a target filter or an optional shape. Nothing that the override would model only partly is offered. A changed text disables its entry (`descriptionHash`).
- An override supplies only the outcome; save, DC, traits, action cost, frequency and recharge still come from the item's own enrichers, so one entry serves every creature carrying the same text.
- PF2e rules as written; compendium spellings are read as written.
- Capability tickets (filed by the reporter, named by the specifier): #2379 (B), #2380 (C), #2381 (E), #2382 (F); D, G, H map to #1105, #1762, #1104.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1613, stays open".

## Owner approval gate

The umbrella says the owner approves each batch's entries at plan time. This plan proposes the entries below with the planner's screen against the full pf2e 8.7.2 text. **Status of every row: proposed, not yet approved.** A peer message is not the owner's approval. Before Task 3, the worker (or dispatcher) asks the owner to mark each row approved, rejected or changed, as a comment on #1613; Task 3 implements only rows the owner approved, and the PR description lists approved and skipped rows. Tasks 1 and 2 (infrastructure and the classification test) need no approval.

## Live shape of the fields read

| Field | Compendium shape | Live shape |
|---|---|---|
| item text | `system.description.value` HTML (enrichers `@Check[will\|dc:N\|...]`, `@Template[...]`, `@UUID[...Condition]{label}`) | the same string on the Item; `descriptionHash(item.system.description.value)` is computed from it (`scripts/npc-prose-table.mjs`) |
| descriptor | n/a | `{ shape?, targetFilter?, immuneSeconds?, degrees: { criticalSuccess, success, failure, criticalFailure } }`, each degree `{ none, conditions: [{ slug, value, durationSeconds }], penalties: [], immuneSeconds, effects?, gmNote? }` (the `degree()` helper in `npc-ability-overrides.mjs`); returned as a fresh clone every call |
| target filter | n/a | e.g. non-fey, non-fiend, living: the module's existing `targetFilter` forms (read from `npc-ability-parse.mjs`; Task 2 Step 1 lists them) |
| duration forms | n/a | `durationSeconds` (number or null for unlimited); whether "until the start of its next turn" and a rolled `1d4 rounds` are supported is checked in Task 2 Step 1 |

Type branches: an override found by the in-file table or by the JSON table; a text whose hash matches or has drifted; a descriptor with and without `targetFilter`/`shape`. Each is in the tests with compendium-shaped item fixtures and live-shaped items (the same HTML on an Item-like object).

## Review Focus

- Every ability of the 194 appears in the classification fixture exactly once, and the fixture matches the audit's remainder (Task 1).
- A text that drifts (any character) disables its JSON entry and falls back to the grammar (Task 2).
- An entry never changes a save's DC, traits, cost or frequency (Task 2).
- A degree the override leaves unspecified is "no effect", not an invented condition (Task 3).
- A proposed row that fails its full-text re-screen is reclassified, not shipped (Task 3).

## Planner findings: the re-screen of class A

The umbrella lists 30 class A abilities. Reading the full 8.7.2 texts (51 distinct text hashes) against the rule gives:

**Fits (13 abilities, 17 hashes, proposed for batch 1):**

| # | Ability (creatures) | Hash | Save, DC | Targets | Degrees (as written) | Window | Notes |
|---|---|---|---|---|---|---|---|
| 1 | Blinding Mane (Grisantian Lion) | `1f242daad880bb` | Fort 29 | creatures within 20 ft | crit success none; success Blinded until its next turn begins; failure Blinded 1 minute; crit failure Blinded permanently | none | duration form "until its next turn begins" (Task 2 Step 1) |
| 2 | Derghodaemon's Stare (Derghodaemon) | `0c65360b1386db` | Will 32 | one non-evil target (filter `notEvil`) | failure Confused 1 round; crit failure Confused 1 minute | immune 10 minutes | |
| 3 | Funereal Dirge (Cairn Wight x3) | `0e271b346bdfe1` | Will 21 | living creatures, 50 ft emanation | success Frightened 1; failure Frightened 2; crit failure Frightened 2 and -2 status to saves against drain life (the text's own `Effect: Funereal Dirge` item) | none | recharge 1d4 rounds is the item's own; the effect item is linked, verify its UUID in Step 1 |
| 4 | Menacing Growl, hellcat | `077757aab3db45` | Will 25 | non-fiends, 15 ft burst within 30 ft | crit success none and immune 24 hours; success Frightened 1; failure Frightened 2; crit failure Frightened 4 | none | |
| 5 | Menacing Growl, greater hellcat | `1b74e4972369cd` | Will 37 | same | same | none | |
| 6-8 | Mesmerizing Melody x3 (Melody on the Wind, Melodic Squall) | `016918cb30401c` (Will 30), `05b0850188fe25` (Will 29), `1a7e6566b7e94c` (Will 36) | Will | 30 ft emanation | crit success none; success Fascinated 1 round (and immune 24 hours); failure Fascinated: `1d4 rounds` for `016918...` and `1a7e65...`, 4 rounds for `05b085...` | immune 24 hours on success | rolled duration (Task 2 Step 1) |
| 9 | Otherworldly Laugh (Korred) | `0eb60f756183f9` | Fort 21 | non-fey, 30 ft burst | failure Slowed 1 for 1 round; crit failure Stunned 1 | none | once per day x3 is the item's own frequency |
| 10 | Sleep Gas (Verdurous Ooze) | `175bec3d0b2d1a` | Will 24 | living creatures, 20 ft emanation | crit success none, immune 24 hours; success Stupefied 1 for 1 round; failure Unconscious (wakes after 1 minute); crit failure Unconscious (wakes after 1 hour) | immune 24 hours on crit success | |
| 11 | Spray Blinding Musk (Giant Skunk) | `09e8526b6c0f92` | Fort 17 | 15 ft cone | success Sickened 1; failure Sickened 3; crit failure Blinded 1 round, Sickened 3, -2 Stealth for 24 hours (`Effect: Musk`) | none | effect link |
| 12 | Spray Musk (Skunk) | `1edf67a94e331d` | Fort 16 | 10 ft line | success Sickened 1; failure Sickened 2; crit failure Sickened 2 and -2 Stealth for 24 hours (`Effect: Musk`) | none | effect link |
| 13-14 | Stunning Screech, terror shrike | `08d3867ada3ba1` | Will 19 | non-terror-bird creatures, 30 ft emanation | failure Stunned 1; crit failure Stunned 2 | immune 1 minute regardless of result | filter `notTerrorBird` |
| 15 | Stunning Screech, vrock | `14c00c9731c628` | Fort 28 | non-demons, 30 ft burst | failure Stunned 2; crit failure Stunned 3 | none | once per minute is the item's own |
| 16 | Torturous Buzz (Hellwasp Swarm) | `01963a4ce20344` | Will 26 | 20 ft emanation | crit success none and immune 1 minute; success none; failure Confused 1 round; crit failure Confused `1d4 rounds` | immune 1 minute on crit success | rolled duration |
| 17 | Light Pulse (Moonflower) | `14105d754eefee` | Fort 23 | non-moonflower, 50 ft emanation | success none; failure Dazzled `1d4 rounds`; crit failure Blinded `1d4 rounds` | none | rolled duration; recharge 1d4 is the item's own |

(rows 13-14 are one ability's single hash; the count of 17 hashes is rows 1-5, 6-8 (3), 9-12, 13, 15, 16, 17.)

**Does not fit (the rest of class A; each is reclassified in Task 1's fixture, none shipped):**

| Ability (creatures) | Why |
|---|---|
| Piercing Shriek (6 hashes), Regal Shriek (2), Sickening Display (2), Trumpet Blast (trumpet archon), Frighten (4), Fascinating Display, Radiant Wings | a condition that lasts only "as long as" another condition (Slowed while sickened, off-guard while sickened, Fleeing while frightened), a delayed condition (Sickened after fascination ends) or a trait-conditional extra (animals, unholy): **coupled conditions**, new class K |
| Paralyzing Display | repeat save each turn (class E, #2381) |
| Confusing Display (2) | crit failure adds a rule about flat checks to recover while confused |
| Soul Reflection | holy or morally upstanding creatures use a better degree, "as determined by the GM" |
| Shameful Touch (2) | crit failure forces a Strike against itself |
| Am I Pretty? / Even Now? | a spoken question that branches the ability |
| Cruel Majesty (2) | requires the rakshasa to Change Shape into its true form |
| Dab (2) | an open-ended Fascinated tied to the rakshasa's presence and a bleed requirement |
| Drink Flesh | requires two claw Strikes against the same creature this turn |
| Intimidating Display (giant frilled lizard) | starts with a Stride (class C, #2380); its two namesake topiary items are not saves at all |
| Light Flash | targets "its luminescent aura", an aura shape the override cannot name |
| Trumpet Blast (oppali) | basic damage plus a rider (class B-like) |

Class K (coupled and trait-conditional conditions) is a capability gap with real weight (Piercing Shriek and Frighten are the most used texts): recommend the specifier ask the reporter to file it (the specifier never runs `gh issue create`).

---

### Task 1: The classification fixture and the umbrella test

**Files:**
- Create: `tests/fixtures/npc-save-remainder-classes.json`, `tests/npc-save-remainder-classes.test.mjs`
- Modify: none

**Interfaces:**
- Produces: the fixture `{ version: 1, classes: { A: [names], B: [...], ..., U: [...] }, reclassified: { "<name>": { from: "A", to: "K" | "U" | "E" | "C" | "I", reason } } }` generated once from the spec's appendix (class lists copied verbatim) with the planner's reclassifications above applied (class K added); the test asserts every ability in `tests/fixtures/npc-save-ability-audit.json` `remainder.ranked` except Trample is in exactly one class list, that the total is 194 (195 minus Trample), that no name appears twice, that no class lists a name the audit does not have (Thrash and Project Terror are the two documented exceptions in U), and that every `reclassified` entry names a real class.

- [ ] **Step 1: Write the failing test** reading both fixtures; it fails because the fixture file does not exist.
- [ ] **Step 2: Run to verify it fails.** `npx vitest run tests/npc-save-remainder-classes.test.mjs` FAIL.
- [ ] **Step 3: Generate the fixture** by parsing the spec's appendix (`### A.` through `### U.` lines under "Appendix: first-pass classification"; names split on `, `) with a one-off script kept in the commit message, then apply the reclassifications; commit the result (do not hand-type 194 names).
- [ ] **Step 4: Run to verify it passes.** PASS.
- [ ] **Step 5: Commit** `test(#1613): every remainder save ability is classified once`.

---

### Task 2: The override table and its matcher

**Files:**
- Create: `scripts/npc-save-overrides-table.mjs`, `data/npc-save-overrides.json`, `data/schema/npc-save-overrides.schema.json`
- Modify: `scripts/npc-ability-overrides.mjs` (`findNpcAbilityOverride`: after the in-file table misses, consult the JSON table by name, save and hash), `scripts/module.mjs` or the ready hook that loads the other tables (`loadSaveOverridesTable()` beside the existing `load*Table()` calls)
- Test: `tests/npc-save-overrides-table.test.mjs` (new)

**Interfaces:**
- Produces: `validateSaveOverridesTable(raw) => { entries, problems }` (entry `{ key: "save-override|<slug>", name, save, descriptionHash, descriptor, reviewer, approvedBy, fixture: { name, descriptionHash } }`; the descriptor is validated like the in-file ones: degrees keys, condition slugs known to PF2e, `durationSeconds` a number or null, `targetFilter` one of the existing forms; an entry without `approvedBy` is dropped with a problem); `loadSaveOverridesTable()`, `getSaveOverridesTable()`, `setSaveOverridesTable(entries)`; `saveOverrideFor(item, plainHtml, saveType, table)` returns a fresh clone of the descriptor when name, save and `descriptionHash(item.system.description.value)` match, else null. The shipped table starts empty (`"entries": []`).

- [ ] **Step 1 (live/code check, worker):** read `npc-ability-parse.mjs` and `npc-save-outcome-parse.mjs`; list into the ticket (a) the `targetFilter` forms that exist (non-fey, non-fiend, non-demon, living, ...), (b) whether a degree condition can carry "until the start of its target's next turn" and a rolled `1d4 rounds` duration, (c) how the Musk and Funereal Dirge effect links are carried (`effects`), (d) the shape forms (`burst`, `cone`, `line`, `emanation`). Rows whose needs are not supported are marked deferred in Task 3, not guessed.
- [ ] **Step 2: Write the failing tests.** An empty table is valid; an entry without `approvedBy`, with an unknown degree key, a bad condition slug or a non-hex hash is dropped with a problem while the rest load; a matching item (name, save, hash) returns a clone of the descriptor and mutating it does not change the table; a text with one changed character returns null; a matching name with another save returns null; `findNpcAbilityOverride` still returns the in-file override first and the JSON entry when the in-file table misses; the schema file parses. Fixtures: compendium item HTML and the same on an Item-like object.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-save-overrides-table.test.mjs` FAIL.
- [ ] **Step 4: Implement,** and load the table where the other reviewed tables load.
- [ ] **Step 5: Run to verify they pass,** plus `npx vitest run tests/npc-ability-overrides.test.mjs tests/npc-ability-parse.test.mjs` (the real names via `ls tests | grep "npc-ability"`). PASS.
- [ ] **Step 6: Commit** `feat(#1613): hash-pinned save override table`.

---

### Task 3: Batch 1 entries (only approved rows)

**Files:**
- Modify: `data/npc-save-overrides.json`, `tests/fixtures/npc-save-ability-audit.json` (regenerated), the audit count constants in `tests/npc-save-ability-audit.test.mjs`
- Test: `tests/npc-save-overrides-batch1.test.mjs` (new)

**Interfaces:**
- Consumes: Task 2; the owner's approval comment on #1613.
- Produces: one table entry per approved proposal row above, with `descriptor.degrees` exactly as the table states (a degree the row does not name is `degree([], { none: true })`), `immuneSeconds` where the row gives a window, `targetFilter`/`shape` per Step 1 of Task 2, `reviewer` quoting the verified text and the creatures that carry it, `approvedBy` naming the approval comment; a row that Task 2 Step 1 shows is unsupported (duration form, filter, effect link) is left out and listed in the PR as deferred with its reason.

- [ ] **Step 1: Confirm approval.** Read the owner's comment on #1613; list approved, changed and rejected rows in the PR description. Without an approval comment, stop: do not implement rows.
- [ ] **Step 2: Write the failing tests.** For each approved row: the real item text (a fixture slice of the pack item) matches its entry; each degree yields the stated conditions, values and durations (for example Menacing Growl failure Frightened 2, critical failure Frightened 4, critical success immune 24 hours; Stunning Screech terror shrike immune 1 minute whatever the result; Sleep Gas failure Unconscious with the 1-minute wake); the target filter excludes the named creature kinds; a drifted text matches nothing; the ability appears in the offered set of `parseNpcSaveAbility` (name, DC from the item's own `@Check`).
- [ ] **Step 3: Run to verify they fail.** FAIL.
- [ ] **Step 4: Write the entries.**
- [ ] **Step 5: Regenerate the audit fixture** with the command in the audit test's header; confirm the diff moves exactly the approved abilities from the remainder to offered and changes nothing else; update the count constants; update `npc-save-remainder-classes.json` only if a row was reclassified at this step.
- [ ] **Step 6: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 7: Run the neighbours.** `npx vitest run tests/npc-save-overrides-table.test.mjs tests/npc-save-overrides-batch1.test.mjs tests/npc-save-remainder-classes.test.mjs tests/npc-save-ability-audit.test.mjs tests/module-manifests.test.mjs`; one full suite on the branch before the PR.
- [ ] **Step 8: Commit** `feat(#1613): save override batch 1 (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1613, stays open"); the ticket stays open for batch 2 and moves to `verification` for a live check of one ability from the batch.

---

## Gate

- **Architecture impact:** one new file, `scripts/npc-save-overrides-table.mjs`, imported by `npc-ability-overrides.mjs` and the table loader: run `update-architecture-docs` in the same PR (the spec said none for the spec itself; "the batches add a data table").
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket stays open):** after batch 1, one ability from it (for example a Hellcat's Menacing Growl or a Korred's Otherworldly Laugh) used live with the save degrees applied.
- **Owner review points:** (1) every proposed row needs the owner's approval before Task 3; (2) class K (coupled and trait-conditional conditions) should be ticketed: it removes seven more class A abilities and two heavily used texts (Piercing Shriek, Frighten) from reach; (3) the rows with rolled or "until its next turn" durations depend on what the pipeline supports (Task 2 Step 1).
