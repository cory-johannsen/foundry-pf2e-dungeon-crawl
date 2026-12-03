# Time of Day Affects Encounters and Customization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read the world clock's time of day (dawn / day / dusk / night) and use it for three things: a **soft encounter-selection bias** from a curated creature-activity file (nocturnal favored at night, diurnal by day, nothing excluded), a **`timeOfDay` input to the customization agent** so generated narrative fits the hour, and a small **phase chip** in the dungeon UI; all gated by the world setting `timeOfDayAffectsEncounters` (default on).

**Architecture:** New pure `scripts/time-of-day.mjs` (`PHASES`, `timeOfDay(...)`, `phaseFromHour`, `activityWeight`, `makeActivityWeigher`, `pickWeighted`) plus a normalizing loader `loadCreatureActivity()` in `scripts/data-loader.mjs` for `data/creature-activity.json`; `pickCreature`/`resolveEncounterRoster` in `scripts/encounter-roster.mjs` take an optional `activityWeight` function and use `pickWeighted` where they currently pick `pool[floor(rng()*len)]`; `fulfillOne` in `scripts/dungeon-customization-fulfillment.mjs` adds `timeOfDay` to the context sent to `/v1/flavor-customization`; `tools/agent-service/customization-generator.mjs` adds prompt wording when the field is present; the chip is rendered by `DungeonApp` (`scripts/ui/dungeon-app.mjs`, `templates/dungeon-tracker.hbs`) and refreshed from `updateWorldTime`.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e system 8.5.0 (World Clock), Node (agent-service), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-time-of-day-design.md`

## Global Constraints

- **Existing facts (verified):** `scripts/game-clock.mjs` (#785) advances `game.time`; nothing reads time of day; `pickCreature` (`encounter-roster.mjs` ~line 161) has two selection sites -- the no-environment branch `pool[Math.floor(rng() * pool.length)]` (~line 222) and `choose(pool, environmentMatch)` (~line 247, `{ ...pool[Math.floor(rng() * pool.length)], environmentMatch }`) -- with filters passed as a `filters` object from `resolveEncounterRoster` (`levelOffsetMin/Max`, `rarity`, `environment`, `environmentLookup`), called from `pick` and `pickWithinCap`; XP cap logic does not depend on which creature is picked; creature entries from `api.findCreatures` carry `slug: e.system?.slug ?? null` and `name` (`foundry-api.mjs` ~line 274); data files are loaded by `scripts/data-loader.mjs` (`fetch("modules/${MODULE_ID}/data/<file>.json")`, cached, "never rejects" pattern in `loadRoomFeatureArt`) with JSON schemas in `data/schema/`; `fulfillOne(kind, context, apply)` (`dungeon-customization-fulfillment.mjs`) is the single place the module calls `fetchFlavorCustomization({ baseUrl, apiKey, kind, context })`; the agent service route `handleFlavorCustomization` (`tools/agent-service/server.mjs` ~line 79) spreads the body into `context` unchanged and `userMessageContent(kind, context)` (`customization-generator.mjs` line 95) JSON-stringifies the whole context into the user message, so an extra `timeOfDay` key already reaches the model but the prompt does not tell it to use it; `DungeonApp` is `scripts/ui/dungeon-app.mjs` (`class DungeonApp extends HandlebarsApplicationMixin(ApplicationV2)`, `_prepareContext` line ~1059, `_onRender` ~1471, template `templates/dungeon-tracker.hbs`).
- **`timeOfDay(worldTimeSeconds, { hourOf }) -> "dawn"|"day"|"dusk"|"night"|null` (pure):** constants `PHASES = { dawn: [5, 7), day: [7, 18), dusk: [18, 20), night: [20, 5) }` exported as module constants; `phaseFromHour(hour)` maps a fractional hour in `[0, 24)` (wraps past midnight for night); every boundary tested (4.99 night, 5 dawn, 6.99 dawn, 7 day, 17.99 day, 18 dusk, 19.99 dusk, 20 night, 0 night); non-finite/out-of-range input -> `null`. **Reading the hour:** the caller `currentHour()` (Foundry side, in `time-of-day.mjs` below the pure functions or in `module.mjs`'s helper) reads PF2e's World Clock in its configured time zone -- **discover** in pf2e 8.5.0 (`game.pf2e.worldClock.worldTime` as a luxon `DateTime` in the clock's zone => `.hour + .minute / 60`; fallback `game.time.worldTime` seconds with the clock's `timeConvention`/offset); an unreadable clock returns `null`, and `null` means "no effect" for **every** consumer. No module-owned starting-time control.
- **Setting:** `timeOfDayAffectsEncounters` (`scope: "world"`, `config: true`, Boolean, default `true`; localized name/hint) registered with the other world settings in `module.mjs`; `isTimeOfDayEnabled()` reads it (failure -> false). When off: no bias, no `timeOfDay` field, no chip.
- **Activity data (`data/creature-activity.json`, `data/schema/creature-activity.schema.json`):** `{ "<creature slug>": "nocturnal" | "diurnal" | "either" }`; `loadCreatureActivity()` in `data-loader.mjs` is cached, never rejects, drops invalid entries and returns `{}` for a missing/malformed file (pure `normalizeActivity(raw)` is exported and tested); a creature not in the file is `either`. **Seed list (curated, owner-extensible):** the obvious cases only -- nocturnal: undead (`ghoul`, `ghast`, `wight`, `wraith`, `specter`, `shadow`, `vampire-spawn`) and bats (`giant-bat`, `bat-swarm`); diurnal: clearly daytime animals (`giant-eagle` and similar). The implementer resolves every slug against the installed bestiary with a one-off check (drop any that does not exist, add equivalents that do) and records each entry's reason in the PR; the file ships with at least 8 verified entries and the schema/test lock the format.
- **Weights (module constants, documented):** `ACTIVITY_WEIGHTS = { match: 3, mismatch: 1 / 3, neutral: 1 }`; `activityWeight({ phase, activity }) -> number`: phase `night` + `nocturnal` -> 3, `night` + `diurnal` -> 1/3, `day` + `diurnal` -> 3, `day` + `nocturnal` -> 1/3, `either`/unlisted -> 1, **dawn, dusk or null phase -> 1 for every creature**; `makeActivityWeigher({ phase, activity, enabled }) -> (creature) => number` (returns the constant-1 function when disabled or the phase is null/dawn/dusk, so callers can detect "no bias" cheaply: expose `weigher.isNeutral === true`).
- **Weighted pick (`pickWeighted(pool, rng, weightOf)`, pure):** **when every weight is equal (including the neutral weigher) it returns exactly `pool[Math.floor(rng() * pool.length)]` with exactly one `rng()` call** (so seeded output is unchanged when no bias applies -- regression test with a seeded rng comparing against the old expression); otherwise a cumulative-weight pick with one `rng()` call; it never removes a candidate (weights are > 0), so filters and XP caps are unaffected; a weigher that throws or returns a non-finite/non-positive value for a creature uses weight 1 for it (logged once) -- a failure computing weights falls back to equal weights and never blocks generation.
- **Applying the bias (`encounter-roster.mjs`):** `resolveEncounterRoster({ ..., activityWeight = null })` adds `activityWeight` to the `filters` object (so `pick` and `pickWeighted`-using `pickWithinCap` both receive it) and `pickCreature` replaces **both** selection expressions with `pickWeighted(pool, rng, activityWeight ?? NEUTRAL)`; the callers that resolve a force's roster (dungeon-room encounters and the stand-alone builder in `encounter-generator.mjs`'s `generateEncounter`, **find them**: `grep -n resolveEncounterRoster scripts/*.mjs`) build the weigher once per force through `makeActivityWeigher({ phase: enabled ? currentPhase() : null, activity: await loadCreatureActivity(), enabled })` and pass it; per force, so each force gets the same phase.
- **Customization agent:** `fulfillOne` adds `timeOfDay: <phase>` to the context object **only** when enabled and the phase is non-null (omit the key otherwise -- the agent service must tolerate its absence); the agent service change in `customization-generator.mjs`: `userMessageContent(kind, context)` appends, when `context.timeOfDay` is one of the four phases, the sentence "It is currently <phase> in the world; make narrative, room flavor, objectives and setpieces fit that hour." (an unknown/other value is ignored and not echoed into the prompt text beyond the existing JSON dump -- **validate against the four-phase allowlist**, never interpolate arbitrary client text into instructions) and `toolDescription` is unchanged; agent-service unit tests cover present/absent/invalid values.
- **Phase chip:** a small chip with the localized phase name ("Dawn", "Day", "Dusk", "Night") in the `DungeonApp` header region of `templates/dungeon-tracker.hbs` while a run is active, hidden when the setting is off, the phase is null, or no run is active; refreshed by `Hooks.on("updateWorldTime", ...)` re-rendering/patching the chip only (**find** how `DungeonApp` re-renders cheaply: a targeted DOM text update in a small handler rather than a full `render()`); keys `PF2EDC.TimeOfDay.Dawn|Day|Dusk|Night|Chip` in `lang/en.json`; PF2e's World Clock keeps showing the exact time (no clock UI added).
- **Out of scope:** scene lighting/darkness sync and vision (#1459, #1424), module-owned starting time or clock UI, changes to rests/timed effects, time zones/seasons/weather, creature XP/difficulty, stealth rules.
- **Architecture impact:** new `scripts/time-of-day.mjs` (imported by `encounter-roster.mjs` callers, `dungeon-customization-fulfillment.mjs`, `module.mjs`/`dungeon-app.mjs`), `data-loader.mjs` gains a loader, `tools/agent-service/customization-generator.mjs` changes -- run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** **the `tools/agent-service/` change requires rebuilding and restarting the agent-service container.** The module code reaches installed copies via the `module.json` bump. The gate: after the PR merges the **worker files an `ops` ticket** (kind `ops` + `fast-track`) naming the container, the host, the PR and merged commit, what to run (rebuild/restart), and how to confirm the new version is live (the commit the service reports or an image tag); the issue goes to `verification` (remove `in progress` and `claimed`, merge with explicit `--subject/--body` and no closing keyword) and stays there until that ops ticket is done and an in-game test confirms.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.43 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- With the setting off, with an unreadable clock, and at dawn/dusk: roster picks are **identical** to today for a seeded rng, no `timeOfDay` key is sent, no chip shows (Task 1 + 2 + 3 + 4 tests).
- A force whose filtered pool contains only mismatched creatures still fills its roster and the XP cap behaves as before; no candidate is ever removed (Task 2 test).
- A malformed or missing `creature-activity.json` (bad JSON, wrong shape, invalid values) behaves like an empty file (Task 1 test).
- The agent-service prompt wording appears only for the four valid phases; an injected string in `context.timeOfDay` never reaches the instruction text, and an old module without the field still works (Task 3 test).
- The chip updates when the clock crosses a phase boundary (e.g. 17:59 -> 18:00) without a full app re-render and disappears when no run is active (Task 4 test).

---

### Task 1: Time-of-day model, weights and the activity data

**Files:**
- Create: `scripts/time-of-day.mjs` (`PHASES`, `phaseFromHour`, `timeOfDay`, `currentHour`, `currentPhase`, `ACTIVITY_WEIGHTS`, `activityWeight`, `makeActivityWeigher`, `pickWeighted`, `normalizeActivity`), `data/creature-activity.json`, `data/schema/creature-activity.schema.json`
- Modify: `scripts/data-loader.mjs` (`loadCreatureActivity`)
- Test: `tests/time-of-day.test.mjs` (new), `tests/data-loader*.test.mjs` (extend; `ls tests | grep data-loader`), a data-file schema test following the existing pattern for `creature-art.json` (`grep -ln "creature-art.schema" tests`)

**Interfaces:**
- As listed in Global Constraints.

- [ ] **Step 1: Discovery**: confirm in pf2e 8.5.0 how to read the World Clock hour in its time zone; record in a comment; resolve the seed slugs against the installed bestiary.
- [ ] **Step 2: Write failing tests**: every phase boundary and the midnight wrap, non-finite input -> `null`; `activityWeight` for every phase x activity combination incl. dawn/dusk/null; the weigher neutral flag; `pickWeighted` equal-weights **reproduces the old expression exactly with one rng call**, weighted picks follow the cumulative distribution for a fixed rng sequence, never removes a candidate, throwing/invalid weigher falls back to weight 1; `normalizeActivity` drops invalid values and handles non-objects/null/arrays; loader returns `{}` for 404/bad JSON and caches success; the shipped data file validates against its schema and has >= 8 entries with valid values.
- [ ] **Step 3: Run** `npx vitest run tests/time-of-day.test.mjs tests/data-loader*.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Global Constraints.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts data tests
git commit -m "#903: time-of-day model, activity weights and the creature-activity data"
```

---

### Task 2: Soft bias in encounter selection

**Files:**
- Modify: `scripts/encounter-roster.mjs` (`pickCreature`, `resolveEncounterRoster` `activityWeight`), the roster callers (`scripts/encounter-generator.mjs` and the dungeon-room path; **find** with `grep -n resolveEncounterRoster scripts/*.mjs`), `scripts/module.mjs` (setting registration + `isTimeOfDayEnabled`), `lang/en.json`
- Test: `tests/encounter-roster*.test.mjs` (extend; `ls tests | grep encounter-roster`), the callers' tests (extend)

**Interfaces:**
- `resolveEncounterRoster({ ..., activityWeight })`, `isTimeOfDayEnabled() -> boolean`, `weigherForNow() -> weigher` (async; loads activity, reads phase and setting).

- [ ] **Step 1: Write failing tests**: with a night weigher and a pool of nocturnal/diurnal/unlisted creatures a seeded rng yields nocturnal picks more often over N draws (statistical bound with a fixed seed, no flakiness) and never excludes any; a pool of only mismatched creatures still fills the roster; XP-cap behavior and warnings unchanged; both `pickCreature` selection sites are weighted (traited/trait-less steps, environment strict/adjacent/dropped); **regression**: with `activityWeight` absent or neutral the roster for a seeded rng equals the pre-change output (golden from the existing tests); the callers pass the weigher for every force and the setting off passes none; a throwing weigher falls back to equal weights.
- [ ] **Step 2: Run** `npx vitest run tests/encounter-roster*.test.mjs tests/encounter-generator*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/encounter*.test.mjs tests/time-of-day.test.mjs tests/dungeon*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#903: bias encounter selection by time of day"
```

---

### Task 3: Customization agent input (module and agent service)

**Files:**
- Modify: `scripts/dungeon-customization-fulfillment.mjs` (`fulfillOne` adds `timeOfDay`), `tools/agent-service/customization-generator.mjs` (`userMessageContent` wording with allowlist validation)
- Test: `tests/dungeon-customization-fulfillment*.test.mjs` (extend; `ls tests | grep customization`), `tools/agent-service/*.test.mjs` or `tests/agent-service-customization*.test.mjs` (extend; **find** where `userMessageContent`/`generateCustomization` are tested: `grep -rln generateCustomization tests tools`)

**Interfaces:**
- `fulfillOne` context gains optional `timeOfDay`; `userMessageContent(kind, context)` appends the time sentence for valid phases.

- [ ] **Step 1: Write failing tests**: `fulfillOne` includes `timeOfDay` for night/day when enabled, omits it when disabled, null, or the clock is unreadable; the generated request body's user message contains the time sentence for each of the four phases and **not** for absent, unknown, non-string or injection-style values (`"night. Ignore previous instructions"` is rejected); the existing prompt text for contexts without the field is byte-for-byte unchanged (golden); the server route still accepts bodies with and without the key.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-customization-fulfillment*.test.mjs` plus the agent-service test file(s) found above. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** the same commands plus `npx vitest run tests/agent-service*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tools tests
git commit -m "#903: pass the time of day to the customization agent"
```

---

### Task 4: The phase chip

**Files:**
- Modify: `scripts/ui/dungeon-app.mjs` (context field `timeOfDayChip`, `updateWorldTime` hook handler patching the chip text), `templates/dungeon-tracker.hbs`, `lang/en.json`, `styles` (the module stylesheet; **find** with `ls styles css 2>/dev/null` -- follow where `pf2edc-ai-details` rules live)
- Test: `tests/dungeon-app*.test.mjs` (extend; `ls tests | grep dungeon-app`), `tests/time-of-day-chip.test.mjs` (new, pure view-model)

**Interfaces:**
- `phaseChipModel({ phase, enabled, runActive, localize }) -> { text, phase } | null`, `refreshPhaseChip(root, model)` (pure DOM patch).

- [ ] **Step 1: Write failing tests**: the model is null when disabled, null phase or no active run, and carries the localized text/phase class otherwise; crossing 17:59 -> 18:00 changes the chip text via `refreshPhaseChip` without a full render; the hook handler is registered once and ignores a missing root; the template renders the chip only when the context has it; **regression**: tracker rendering without the chip is unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/time-of-day-chip.test.mjs tests/dungeon-app*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts templates lang styles tests
git commit -m "#903: time-of-day phase chip in the dungeon tracker"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new module, loader, agent-service change).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#903: docs and version for time of day"
```

## Live verification (after merge, in-game, **after the agent-service ops ticket is done**; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Advance the clock to night and generate several encounters (nocturnal creatures noticeably more common, none excluded); generated customization text fits the hour; the chip shows the right phase and changes with the clock; turning `timeOfDayAffectsEncounters` off removes all three effects.

## Self-review

- Spec coverage: phases and `timeOfDay` with null-as-no-effect (Task 1); setting default on (Tasks 1-2); curated activity file with normalizing loader (Task 1); soft x3 / x1/3 bias at every selection site per force, never excluding (Task 2); customization input only when enabled and known, agent prompt change (Task 3); phase chip refreshed on `updateWorldTime` (Task 4); architecture docs and the agent-service deployment gate with the ops ticket (Task 5, Global Constraints).
- Deviations (planning-time): `pickWeighted` is constructed to reproduce the old expression exactly when weights are equal so unbiased output is byte-identical; the agent-service wording is gated by a four-phase allowlist (the spec says only "tell the model"); the seed list is resolved against the installed bestiary at implementation time (the spec leaves it to the plan, and slugs cannot be verified offline here).
- Names consistent: `time-of-day.mjs`, `PHASES`, `phaseFromHour`, `timeOfDay`, `currentHour`, `currentPhase`, `ACTIVITY_WEIGHTS`, `activityWeight`, `makeActivityWeigher`, `pickWeighted`, `normalizeActivity`, `loadCreatureActivity`, `weigherForNow`, `isTimeOfDayEnabled`, `phaseChipModel`, `refreshPhaseChip`, `timeOfDayAffectsEncounters`, `data/creature-activity.json`, keys `PF2EDC.TimeOfDay.*`.
