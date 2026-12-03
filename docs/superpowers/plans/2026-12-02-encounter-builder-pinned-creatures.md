# Advanced Encounter Builder: Pin Specific Creatures to a Force Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A force in the stand-alone Generate Encounter builder can name **required creatures** (chosen from a filtered compendium search). Pinned creatures always spawn with that force, their XP counts against the force's budget share, the generator fills only the **remaining** budget with the force's normal filters, and an over-budget pin spawns anyway with a warning.

**Architecture:** `Force` gains `pinned: [{ pack, id, name, level, count }]` (`defaultForce`/`normalizeForce` in `scripts/encounter-forces-dialog.mjs`); a new `scripts/encounter-pins.mjs` holds the pure pieces (`normalizePins`, `pinnedXp`, `fillerCap`, `pinnedFoes`, `addPin`/`removePin`/`setPinCount`) and a creature search dialog (`scripts/creature-picker-dialog.mjs`, backend `api.findCreatures`); `generateEncounter` in `scripts/encounter-generator.mjs` subtracts pinned XP from `caps[i]` before the generator call and merges pinned creatures into the force's roster `foes` (tagged `pinned: true`); the generator contract is unchanged (approach A of the spec).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 `DialogV2`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-encounter-builder-pinned-creatures-design.md`

## Global Constraints

- **Existing facts (verified):** force = `{ id, name, hostility, share, filters: { traits, excludeTraits, levelOffsetMin, levelOffsetMax, rarity, environments }, placement: { mode } }` with `defaultForce(index, overrides)` and `normalizeForce(raw, index)` (`encounter-forces-dialog.mjs` lines 21-80; **family was removed by #1268 -- the ticket's "family" mention is stale**); `forceSectionHtml(force, index, labels)` (line 144) renders one fieldset per force with named inputs `force-${id}-<field>`; `forceSummaryText(force, labels)` returns "`<hostility>` · `<share>`%"; `readForcesFromForm(root)` (line 193) maps fieldsets to `normalizeForce`; `generateEncounter` (`encounter-generator.mjs` ~line 250) computes `caps = splitBudget(xpBudget(difficulty, partySize), shares)` then, per force, calls `getGenerator().generateEncounterRoster({ ..., xpCapOverride: caps[i], ... })` and treats an empty roster (no foes/friend/twins/lurker) as `ForceEmpty` + `continue`; roster `foes` entries are `{ pack, id, count, ... }` and `spawnEncounterTokens` expands `count` copies of `{ pack, id }`; only force 1 keeps Friend/Twins/Lurker; `xpFor(levelOffset)` (`encounter-roster.mjs` line 64) clamps the offset to -4..+4; `api.findCreatures({ minLevel, maxLevel, traits, namePattern, excludeTraits, rarity, ... })` returns entries `{ pack, id, name, type, level, rarity, traits, slug, ... }`; compendium docs resolve with `game.packs.get(pack)?.getDocument(id)`.
- **Pin model:** `{ pack: string, id: string, name: string, level: number, count: integer 1..20 (default 1) }`; `normalizePins(raw)` coerces to an array, drops entries with empty `pack`/`id` or non-finite `level`, clamps/defaults `count`, merges duplicate (`pack`,`id`) entries by summing counts (clamped), caps the array at `MAX_PINS_PER_FORCE = 10` (documented constant); `defaultForce` -> `pinned: []`; `normalizeForce` passes `raw.pinned` through `normalizePins`. A force with no pins behaves **exactly** as today (regression, byte-identical roster inputs).
- **Budget math (pure, `encounter-pins.mjs`):** `pinnedXp(pins, partyLevel) = Σ count * xpFor(level - partyLevel)` (per-creature XP via the module's `xpFor`, which clamps offsets to -4..+4); `fillerCap(cap, pinnedXpTotal) = max(0, cap - pinnedXpTotal)` (never negative); `overBudget = pinnedXpTotal > cap`. In `generateEncounter` per force `i`: compute `pinnedXpTotal`; if `fillerCap > 0` call the generator with `xpCapOverride: fillerCap` and the force's filters as today; if `fillerCap === 0` **and the force has pins skip the generator** (an empty generated roster is not a `ForceEmpty` for a pinned force) and use an empty roster shell `{ foes: [], friend: null, twins: null, lurker: null, warnings: [] }`; a force with no pins and an empty roster is handled exactly as #1083. `pinned: true` is added to each merged pinned foe (`{ pack, id, name, level, count, pinned: true }`); pinned creatures **bypass the force's filters** (traits/levels/rarity/environments steer only the filler). Each pin resolves through `game.packs.get(pack)?.getDocument(id)` (via `api`, **find the existing resolver** around `foundry-api.mjs` lines 446/756 and reuse it); an unresolvable pin is skipped with a localized warning naming it (`PF2EDC.Encounter.PinUnresolved`), the encounter proceeds; an over-budget force adds a warning `PF2EDC.Encounter.PinOverBudget` (force name, pinned XP, cap) to `roster.warnings` and **spawns anyway**. If every force ends up empty, generation aborts with the existing message (`survivors.length === 0` path unchanged). Friend/Twins/Lurker extras stay with force 1 only.
- **Spawning, hostility, XP:** pinned creatures are ordinary roster members (same `forceId`, hostility, placement, tint) -- no change to `force-hostility.mjs`, spawn code or combat-end/XP logic (spec); a test asserts pinned tokens carry the force's `forceId`.
- **Dialog:** each force fieldset gets a "Required creatures" list (`<ul class="pf2edc-force-pins">`) and a "Pick creature…" button (`data-action="pickCreature" data-force="<id>"`) placed after the filters; rows show name, creature level, per-creature XP (`xpFor(level - partyLevel)`), a count input `name="force-<id>-pin-<index>-count"`, hidden inputs carrying `pack`/`id`/`name`/`level` (`force-<id>-pin-<index>-pack` etc.) and a remove button; `readForcesFromForm` reads the pin rows into `force.pinned`; `forceSummaryText` gains " · +N pinned" when N > 0 (N = total count, **decide**: distinct entries or total creatures -- use total creatures and say so in a code comment); the dialog's per-force budget line shows pinned XP and remaining filler XP with an over-budget warning (never blocks Generate); `forceSectionHtml` stays pure (labels pre-localized by the caller, pins passed on the force and `partyLevel` through `labels`/an options argument -- **keep the existing positional signature** and add `pinContext` inside `labels` so existing callers/tests are unaffected). All strings localized in `lang/en.json` (`PF2EDC.Encounter.PinsLabel`, `PickCreature`, `PinRemove`, `PinXp`, `PinCount`, `PinnedSummary`, `PinOverBudget`, `PinUnresolved`, `PinFillerBudget`, `PinSearchTitle`, `PinSearchName`, `PinSearchMinLevel`, `PinSearchMaxLevel`, `PinSearchRarity`, `PinSearchNoResults`, `PinSearchFailed`).
- **Creature picker (`scripts/creature-picker-dialog.mjs`):** `pickCreature({ api, partyLevel, initial })` opens a `DialogV2` with a name text box, min/max level, traits (reuse the existing trait picker -- **find** `traitFieldHtml`/trait chooser helper used by the force fieldset), rarity select, a results list (name, level, rarity; capped at 50 rows with a "refine your search" note) and returns the chosen compendium entry `{ pack, id, name, level }` or `null`; search calls `api.findCreatures({ namePattern, minLevel, maxLevel, traits, rarity })` (**read `findCreatures`' real parameter names and `namePattern` semantics first**); a `findCreatures` failure shows `ui.notifications.error(PinSearchFailed)` and leaves the pin list unchanged; the dialog handler adds a pin via `addPin(pins, entry)` (increments the count when already pinned) and re-renders only that force's pin list.
- **Chat card:** the encounter chat card (`templates/encounter-chat.hbs`, built where `encounter-chat.hbs` is loaded in `encounter-generator.mjs` ~line 79) lists a force's pinned creatures marked "required" and shows the over-budget warning when present (**read the template and the data it receives; add `pinned` flags to the foe view-model, never reshaping existing fields**).
- **Out of scope:** presets (#1223 -- it must store `pinned`; note this in #1223's plan), #1224/#1225/#1226, the dungeon-room encounter path, restricting pins to filter-matching creatures, per-pin hostility/placement/tint overrides.
- **Architecture impact:** new files `scripts/encounter-pins.mjs` and `scripts/creature-picker-dialog.mjs` imported by `encounter-forces-dialog.mjs` and `encounter-generator.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 4).
- **Deployment impact:** none beyond Foundry's normal module reload (module code and `lang/` only; no `tools/agent-service/` change; no `ops` ticket).
- **Sequencing:** #1222, #1223, #1225 and #1226 all edit the force model, `forceSectionHtml`, `readForcesFromForm` and the `generateEncounter` loop. Land in this order to minimize conflicts: **#1222 -> #1226 -> #1225 -> #1223** (#1224 is largely independent: `force-hostility.mjs` and a combat control); whichever lands later rebases onto the force-model changes of the earlier ones.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.44 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A pin whose XP exceeds the force's cap spawns anyway with a warning and the filler cap is `0` (never negative), and the generator is skipped without raising `ForceEmpty` (Task 2 test).
- Pins with a bad shape (empty ids, NaN level, count 0/21/"x", duplicates) normalize safely and never throw in the dialog or generator (Task 1 test).
- An unresolvable pin (pack removed, id stale) is skipped with a warning naming it while the rest of the force still spawns; if it was the only creature the force follows the existing empty handling (Task 2 test).
- A force with **no** pins yields the same generator arguments, roster and warnings as before this change (deep-equal regression on `xpCapOverride` and roster) (Task 2 test).
- `readForcesFromForm` round-trips pins (including after removing a middle row, where pin input indexes are no longer contiguous) and a failed `findCreatures` leaves existing pins untouched (Task 3 test).

---

### Task 1: Model and pure pin helpers

**Files:**
- Create: `scripts/encounter-pins.mjs`
- Modify: `scripts/encounter-forces-dialog.mjs` (`defaultForce`, `normalizeForce`)
- Test: `tests/encounter-pins.test.mjs` (new), `tests/encounter-forces-dialog.test.mjs` (extend; `ls tests | grep encounter-forces`)

**Interfaces:**
- `MAX_PINS_PER_FORCE`, `normalizePins(raw) -> Pin[]`, `addPin(pins, entry) -> Pin[]`, `removePin(pins, key) -> Pin[]`, `setPinCount(pins, key, count) -> Pin[]`, `pinKey(pin) -> string`, `pinnedXp(pins, partyLevel, xpFor) -> number`, `fillerCap(cap, pinnedXpTotal) -> number`, `pinnedFoes(pins) -> foes[]`, `pinSummary(pins) -> { distinct, total }`.

- [x] **Step 1: Write failing tests**: `normalizePins` (defaults, bad entries, count clamping 1..20, duplicates merged, cap at `MAX_PINS_PER_FORCE`, non-array input); `addPin` new/increment/at-cap; `removePin`/`setPinCount`; `pinnedXp` with levels below -4 and above +4 (clamped through `xpFor`) and counts; `fillerCap` never negative; `pinnedFoes` shape with `pinned: true`; `defaultForce` has `pinned: []` and `normalizeForce` round-trips pins; **regression**: existing `defaultForce`/`normalizeForce` tests unchanged.
- [x] **Step 2: Run** `npx vitest run tests/encounter-pins.test.mjs tests/encounter-forces-dialog.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1222: pinned-creature model and budget helpers"
```

---

### Task 2: Generation

**Files:**
- Modify: `scripts/encounter-generator.mjs` (`generateEncounter` per-force loop, chat-card foe view-model), `templates/encounter-chat.hbs`, `lang/en.json`
- Test: `tests/encounter-generator*.test.mjs` (extend; `ls tests | grep encounter-generator`)

**Interfaces:**
- `generateEncounter` behavior per Global Constraints; no new exports besides any small pure helper (`mergePinsIntoRoster(roster, pins, { resolve, partyLevel, cap }) -> { roster, warnings }` in `encounter-pins.mjs`, testable without Foundry).

- [x] **Step 1: Write failing tests (mocked generator and `api`)**: `xpCapOverride` equals cap minus pinned XP; pinned creatures appear in the roster tagged `pinned` with the right `count`; generator **not called** when the filler cap is 0 and the force has pins; over-budget -> warning and spawn; unresolvable pin -> warning and skipped; pins bypass filters (generator still receives the force's filters unchanged); pinned tokens carry the force's `forceId`; Friend/Twins/Lurker only on force 1; all-forces-empty still aborts; chat card lists pinned creatures and the warning; **regression**: a force with no pins -> identical generator args and roster, `ForceEmpty` behavior unchanged.
- [x] **Step 2: Run** `npx vitest run tests/encounter-generator*.test.mjs tests/encounter-pins.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/encounter*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts templates lang tests
git commit -m "#1222: spawn pinned creatures and charge their XP to the force budget"
```

---

### Task 3: Dialog and creature picker

**Files:**
- Create: `scripts/creature-picker-dialog.mjs`
- Modify: `scripts/encounter-forces-dialog.mjs` (`forceSectionHtml` pin list, `readForcesFromForm`, `forceSummaryText`, the dialog wiring in `chooseEncounterForces`, budget line), `lang/en.json`, the module stylesheet (pin list rules; **find** where `pf2edc-force-*` rules live)
- Test: `tests/creature-picker-dialog.test.mjs` (new), `tests/encounter-forces-dialog.test.mjs` (extend)

**Interfaces:**
- `pickCreature({ api, partyLevel, initial }) -> Promise<{ pack, id, name, level } | null>`, `pinRowsHtml(force, labels) -> string`, `readPinsFromForm(fieldset) -> Pin[]`, `forceBudgetLine({ force, cap, partyLevel }) -> { pinnedXp, fillerXp, over }`.

- [x] **Step 1: Write failing tests (pure helpers + stubbed DOM)**: pin rows render and read back (including after a middle-row removal); the summary shows "+N pinned"; the per-force budget line reports pinned and filler XP and the over-budget flag; picker add / increment / remove; the picker search passes the right `findCreatures` arguments, caps results at 50, shows no-results, and a thrown `findCreatures` notifies and changes nothing; HTML-escaping of creature names; **regression**: `forceSectionHtml` without pins renders exactly as before.
- [x] **Step 2: Run** `npx vitest run tests/creature-picker-dialog.test.mjs tests/encounter-forces-dialog.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/encounter*.test.mjs tests/creature-picker-dialog.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts lang styles tests
git commit -m "#1222: pin creatures from the builder dialog"
```

---

### Task 4: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (two new files and their edges).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1222: docs and version for pinned creatures"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). One force, pin a troll at Moderate for a level-appropriate party: the troll spawns, the filler fits the remaining budget, XP is awarded for all; repeat with a pin that exceeds the budget and confirm the warning and the spawn; remove a pin row from the middle and confirm the others persist through Generate.

## Self-review

- Spec coverage: pin model and normalization (Task 1); XP charged to the force budget, remainder to the generator, skip at zero, over-budget warning, unresolvable-pin warning, bypass of filters, roster tagging (Task 2); dialog list, search picker, summary text, budget line, localization (Task 3); chat card (Task 2); hostility/spawn/XP unchanged (Task 2 test); error handling throughout.
- Deviations (planning-time): `MAX_PINS_PER_FORCE = 10` (the spec leaves the cap to the plan) and duplicate pins merge by summing counts; the "+N pinned" summary counts creatures, not distinct entries; the new pin context rides inside `labels` to keep `forceSectionHtml`'s signature; a sequencing order for the five builder tickets is recorded here for the dispatcher.
- Names consistent: `encounter-pins.mjs`, `normalizePins`, `addPin`, `removePin`, `setPinCount`, `pinKey`, `pinnedXp`, `fillerCap`, `pinnedFoes`, `pinSummary`, `mergePinsIntoRoster`, `MAX_PINS_PER_FORCE`, `creature-picker-dialog.mjs`, `pickCreature`, `pinRowsHtml`, `readPinsFromForm`, `forceBudgetLine`, `force.pinned`, `pinned: true`, keys `PF2EDC.Encounter.Pin*`.
