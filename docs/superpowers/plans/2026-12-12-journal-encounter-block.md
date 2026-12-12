# Journal Encounter Block Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM can put an optional `Encounter:` block (keys Traits, Exclude, Environment, Boss, Difficulty, Creatures, Loot, Pay NPC gear) in a journal entry; the journal "Generate encounter" control reads it and opens the builder pre-filled with its parameters, pinned creatures (first force) and loot, with the block replacing the agent service's suggestions field by field.

**Architecture:** A new pure module `scripts/journal-encounter-block.mjs` (line-preserving reader, block parser, list grammars, parameter validation through `mapSuggestion`, precedence merge); an impure resolver in the same file with an injected `api` (creatures and items by exact name); `generateFromJournal` in `scripts/journal-encounter.mjs` uses them; the builder's prefill (`prefillInitialState`, `buildForcesDialogConfig` in `scripts/encounter-forces-dialog.mjs`) accepts `pins` and `loot`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-journal-encounter-block-design.md`; builds on #1719 (`journal-encounter.mjs`), #1222 (`encounter-pins.mjs`), #1562 (`encounter-loot.mjs`, the Loot section).

## Global Constraints

- Block: a line exactly `Encounter:` (any case), then consecutive `Key: value` lines, ending at the first line that is not one. Closed key list, case-insensitive: Traits, Exclude, Environment, Boss, Difficulty, Creatures, Loot, Pay NPC gear. An unknown key is listed in the notice and ignored. Empty lines (empty paragraphs) are skipped and do not end the block (planner choice, owner-review point 3).
- Read from the viewed page, or all text pages when none is viewed (as `extractEntryText` does). The existing `stripHtml` stays for the service's text.
- Parameters validated like #1719's (`mapSuggestion`): traits and excluded traits against the compendia's, environments against `ENVIRONMENTS`, difficulty `trivial` to `extreme`, boss yes or no; an unknown value is dropped and listed; a trait in both lists is dropped from both.
- Precedence: a block field replaces the service's suggestion for that field; an unset field is still derived from the prose; when the block sets all of traits, environment, boss and difficulty the service call is skipped; block fields show the reason "from the entry".
- Creatures: exact name (case-insensitive), count as `x2` or `2x` (before or after the name), first match in compendium order wins, pinned to the first force (#1222); a name not found is listed and dropped. Loot: items by exact name with a quantity (separator `;`), coins `50 gp` (pp, gp, sp, cp), `Pay NPC gear: yes` ticks #1562's checkbox; fills the Loot section, editable before Generate; a missing item is listed and dropped.
- A malformed or empty block is a notice and the builder opens with what could be read; service down still pre-fills the block's fields. Nothing spawns without Generate.
- Runtime change (`scripts/`, `lang/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live; this plan PR is docs-only. "Refs #1733, stays open".

## Live shape of the fields read

Read from the existing code; Task 1 Step 1 is the worker's read-only confirmation on a live journal entry.

| Field | Compendium/test shape | Live shape |
|---|---|---|
| journal page text | tests: a plain string | `page.text.content` is an **HTML string** (ProseMirror: `<p>Encounter:</p><p>Traits: undead</p>`, bold keys as `<p><strong>Traits:</strong> undead</p>`, `<br />` inside one paragraph, `&nbsp;`, `&amp;`); a markdown-format page (`page.text.format` 2) is plain text with newlines; both go through one reader |
| pages | tests: array | `sheet.document.pages` an EmbeddedCollection (iterable, sorted by `sort`); `page.type === "text"` |
| creature index entries | `{ pack, id, name, level, ... }` from `api.findCreatures({ namePattern })` | plain objects in compendium order; `namePattern` is a RegExp source |
| item index entries | `{ pack, id, name, type, level }` from `api.findItems({ namePattern, packs: ["pf2e.equipment-srd"] })` | same |
| loot row | `{ source, quantity }`, `source` the item's **plain object** | made with `lootRowFromDrop({ type: "Item", uuid }, fromUuid)` so the shape matches a hand drop |
| force pins | `{ pack, id, name, level, count }` | `defaultForce(0, { filters, pins })` then `normalizePins` (cap 10 distinct, count 1 to 20) |

Type branches: a page of HTML versus markdown; a block with each key alone; names matching zero, one or several creatures; coin and item loot forms. Fixtures hold the HTML shapes above, not only plain text.

## Review Focus

- A block whose key is wrapped in `<strong>` or whose lines sit in one paragraph separated by `<br>` still reads (Task 1).
- Text after the block ("Encounter:" lines then prose) is not swallowed into the block (Task 1).
- A creature name containing the letter x ("Xulgath Thoul") is not read as a count (Task 1).
- More than 10 distinct creatures: the extras are listed, not silently lost (Task 2).
- The service is not called when the block already sets all four parameters, and an unreachable service still opens the builder pre-filled (Task 3).
- One combined notice, not a notice per problem (Task 3).

## Planner findings

- **`stripHtml` cannot be reused for the block** (it collapses whitespace to one line), as the spec says; the new reader keeps line breaks from `</p>`, `<br>`, `</li>`, `</div>` and heading tags, and tolerates inline tags inside a line.
- **The dialog has no Boss field** (`prefillInitialState` comment): `Boss: yes` is parsed, validated and shown in the reasons but not applied, exactly as #1719's `boss` today.
- **The builder prefill takes traits, excluded traits, environments and difficulty only**: this plan adds `pins` (placed on the first force) and `loot` (rendered through the existing `renderLoot` with the coin and checkbox fields).
- **Loot rows reuse `lootRowFromDrop`** with an item uuid (`Compendium.<pack>.Item.<id>`) so a block-made row has the same `source` shape as a dropped one.
- **First-match rule:** `api.findCreatures` already walks the creature packs in registration order; the resolver takes the first exact name match.

---

### Task 1: The pure reader and parser

**Files:**
- Create: `scripts/journal-encounter-block.mjs`
- Test: `tests/journal-encounter-block.test.mjs` (new)

**Interfaces:**
- Produces: `htmlToLines(html) => string[]` (block tags to newlines, inline tags stripped, entities decoded as `stripHtml` does, whitespace collapsed per line, empty lines dropped); `findEncounterBlock(lines) => string[] | null` (the `Key: value` lines after the first `Encounter:` line, stopping at the first non-`Key: value` line; null when no block); `parseEncounterBlock(blockLines) => { fields: { traits?, exclude?, environment?, boss?, difficulty?, creatures?, loot?, payNpcGear? }, unknownKeys: string[] }` (raw strings split by key); `parseCountedName(text) => { name, count }` (`Troll x2`, `Troll 2x`, `2x Troll`, `x2 Troll`, bare name is count 1; the count marker needs whitespace around it); `parseCreatures(text) => [{ name, count }]` (comma separated); `parseLoot(text) => { items: [{ name, quantity }], coins: { pp, gp, sp, cp } }` (semicolon separated; `50 gp` forms; a number with no known coin word is treated as an item name); `blockToSuggestion(fields, { knownTraits, environments }) => { prefill, reasons, dropped }` through `mapSuggestion` with the reason `"from the entry"`; `mergePrefill(blockResult, serviceResult) => { prefill, reasons, dropped }` with block fields replacing the service's per field and the service's reasons for replaced fields removed; `blockSetsAllParameters(fields) => boolean` (traits, environment, boss and difficulty all valid).

- [ ] **Step 1 (live gate, worker):** read-only, confirm on a live journal page with a typed block what `page.text.content` and `page.text.format` hold (HTML paragraphs, `<br>`, `<strong>` keys). A read-only query is not a Foundry write; record the shape on the ticket.
- [ ] **Step 2: Write the failing tests:** the HTML shapes in the live table each yield the same lines (paragraphs; one paragraph with `<br />`; bold key; `&nbsp;`/`&amp;`); markdown text with newlines; `findEncounterBlock` stops at prose, is case-insensitive on `ENCOUNTER:`, returns null with no marker, skips an empty line inside the block, takes the first of two blocks; `parseEncounterBlock` matches keys case-insensitively, lists `Foo` as unknown, `Pay NPC gear: yes` sets `payNpcGear`; `parseCountedName("Xulgath Thoul")` is count 1 name intact, `"Troll x2"`, `"2x Troll"`, `"Ogre Boss"` all right; `parseLoot("Healing Potion x2; 50 gp; 3 sp")` gives the item with quantity 2 and coins gp 50, sp 3; a bad coin word is an item name; `blockToSuggestion` drops an unknown trait and lists it, drops a trait in both lists, rejects `Difficulty: epic`, accepts `Boss: Yes`, and gives every reason "from the entry"; `mergePrefill` keeps a service field the block left unset and replaces one the block set; `blockSetsAllParameters` is true only when all four validate.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/journal-encounter-block.test.mjs` FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run to verify they pass.** PASS.
- [ ] **Step 6: Commit** `feat(#1733): journal encounter block parser`.

---

### Task 2: Resolving creatures and items by name

**Files:**
- Modify: `scripts/journal-encounter-block.mjs` (`resolveCreatures`, `resolveLoot`)
- Test: `tests/journal-encounter-block.test.mjs`

**Interfaces:**
- Produces: `resolveCreatures(list, api) => Promise<{ pins, missing, overCap }>` (`api.findCreatures({ namePattern: "^<escaped>$" })`, first result wins, the pin is `{ pack, id, name, level, count }`; a not-found name goes to `missing`; pins beyond `MAX_PINS_PER_FORCE` distinct go to `overCap`; counts through `normalizePins`); `resolveLoot(parsed, { api, resolveUuid, payNpcGear }) => Promise<{ loot, missing }>` (`api.findItems({ namePattern, packs: ["pf2e.equipment-srd"] })`, first match, then `lootRowFromDrop({ type: "Item", uuid: "Compendium.<pack>.Item.<id>" }, resolveUuid)`; the loot record is built with `addLootItem`, coins and `includeNpcGear`; a missing or unresolvable item goes to `missing`). Regex special characters in names are escaped; a throwing `api` call for one name is that name's `missing`, never a throw.

- [ ] **Step 1: Write the failing tests** with a fake `api`: exact name, case-insensitive; a name with regex characters (`Goblin (Warrior)`) escapes; two matches pick the first; none lists it; eleven distinct names keep ten and list the extra; the same creature twice sums counts; an item resolves through `lootRowFromDrop` and has the same `source` shape as a drop (fake `resolveUuid` returns a plain object); coins and `includeNpcGear` land in the record; one throwing lookup does not stop the others.
- [ ] **Step 2: Run to verify they fail.** FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus `tests/encounter-loot.test.mjs` and `tests/encounter-pins.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#1733): resolve block creatures and loot`.

---

### Task 3: The flow and the builder prefill

**Files:**
- Modify: `scripts/journal-encounter.mjs` (`generateFromJournal`), `scripts/encounter-forces-dialog.mjs` (`prefillInitialState`, `buildForcesDialogConfig`), `lang/en.json`
- Test: `tests/journal-encounter.test.mjs`, `tests/encounter-forces-dialog.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `generateFromJournal` reads the line-preserving text of the same pages `extractEntryText` chooses (a new `extractEntryLines(sheet, deps)`), finds and parses the block, validates it, **skips the service when `blockSetsAllParameters`**, otherwise runs the existing service path and `mergePrefill`s; every `fallback(key)` (too short, not configured, unreachable, invalid, empty) opens the builder with the block's prefill when a block gave any, instead of unfilled, and an Empty service answer is not an error when the block supplied fields; the builder is opened with `prefill` extended by `pins` and `loot`, reasons including "from the entry". One combined warn notice lists unknown keys, dropped values, creatures not found, items not found and over-cap creatures (a new `PF2EDC.JournalEncounter.BlockNotice` with `{details}`); `BlockEmpty` for an `Encounter:` marker with no readable keys; `BlockFromEntry` is the reason text. `prefillInitialState(prefill)` also returns `pins` (through `normalizePins`) and `loot` (through `normalizeLoot`); `buildForcesDialogConfig` puts the pins on the first force (`defaultForce(0, { filters, pins })`) and calls `renderLoot` with the prefilled loot record.

- [ ] **Step 1: Write the failing tests:** a block setting all four parameters never calls `fetchImpl`; a partial block calls the service and the block's fields win per field; the service unreachable with a block opens the builder pre-filled with the block's fields plus the existing Unreachable notice; no block behaves exactly as today (existing tests unchanged); the opened prefill carries `pins` and `loot`; one combined notice (one `warn` call) for several problems; `prefillInitialState` returns normalized `pins` and `loot` and defaults them to empty; the force built for the dialog has the pins and the loot section renders the items, coins and a ticked "Pay NPC gear"; the Agent-service-less setup (no `agentServiceUrl`) with a full block still works.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/journal-encounter.test.mjs tests/encounter-forces-dialog.test.mjs` FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass,** plus `tests/journal-encounter-block.test.mjs`, `tests/encounter-loot.test.mjs`, `tests/encounter-pins.test.mjs`. PASS.
- [ ] **Step 5: Commit** `feat(#1733): journal Encounter block in the builder`.

---

### Task 4: Architecture docs, the audit and the version bump

**Files:**
- Modify: `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [ ] **Step 1: Run `update-architecture-docs`** (new file `journal-encounter-block.mjs`, imported by `journal-encounter.mjs`) and commit the refreshed `docs/architecture.md`.
- [ ] **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; `npx vitest run tests/module-manifests.test.mjs tests/journal-encounter-block.test.mjs tests/journal-encounter.test.mjs tests/encounter-forces-dialog.test.mjs tests/encounter-loot.test.mjs tests/encounter-pins.test.mjs` PASS; one full suite on the branch before the PR.
- [ ] **Step 3: Commit** `feat(#1733): journal Encounter block (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1733, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file imported by `journal-encounter.mjs`, so Task 4 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `lang/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a live journal entry with a block opens the builder pre-filled with its parameters, pinned creatures on the first force and loot, then Generate.
- **Owner-review points:** (1) `Boss: yes` is read and shown but the builder has no Boss field, as today's #1719 boss; (2) creature names containing a comma cannot be listed in `Creatures:` (comma separates), and an item name containing `;` likewise; (3) an empty paragraph inside the block does not end it; (4) the block format itself, which the spec leaves for owner review.
