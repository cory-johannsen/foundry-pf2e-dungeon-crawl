# Affliction Save Abilities (Poison and Disease Exposure) Implementation Plan

> **REVISED 2026-12-04 (owner decision, option 1).** The first version built on the pf2e system's native `affliction` item. pf2e 8.5.0's `AfflictionPF2e` constructor throws in production builds and no pack contains an affliction item, so Tasks 2-5 were rewritten: the module owns a marker effect and runs stage logic and all saves itself. Task 1 (parser) is unchanged and already done on branch `worker-3/1103-affliction-saves` (commit a4eb4c92, unmerged). This deliberately departs from "use the system's own implementation" because the system's implementation is unavailable.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Abilities that say "be exposed to `<venom>`" become automatic: Jungle Drake *Spit Venom* (clean), plus Shriezyx *Flash Web* and Kurobozu *Steal Breath* where their riders are modeled or approved (see Task 3 decision). The module resolves the named affliction from a reviewed table, applies a module-owned **marker effect** on the target, runs the initial save, applies stage conditions/damage itself, and rolls every recurring save (automatically for AI targets, via the player save prompt for player characters). It integrates with counteract and Treat Poison/Disease.

**Architecture:** A new `expose` outcome kind in #987's grammar (Task 1, done) and applier (`save-outcome-effects.mjs`); a pure `scripts/afflictions.mjs` (table loading, resolution, immunity/repeat rules, starting stage, stage-change decision, next-save-due) plus Foundry I/O beside it (marker create/advance/end, stage condition and damage application); a reviewed data table `data/npc-afflictions.json` (fixture-hashed) as the ONLY definition source; recurring saves on the existing turn seams; counteract reuses `scripts/curse.mjs`. Precedent for a module-owned marker effect: `scripts/curse.mjs` (`buildCurseRecord`, flags under `flags.pf2e-dungeon-crawl.curse`) and `scripts/sustained-effects.mjs` (`sustainFlags`).

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5 (`effect` items, conditions, saves), Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-affliction-save-abilities-design.md` (its "native affliction item" decisions 1-3 are superseded by this revision; the owner chose module-owned logic on 2026-12-04, recorded on the issue).

## Global Constraints

- **Existing facts (verified):** `extractOutcomeEffects(text)` (`npc-save-outcome-parse.mjs`) uses `take(RE, build)` per closed pattern; outcome effects are applied by `applyOneEffect`/`applyOutcomeEffects(ctx, effects)` in `save-outcome-effects.mjs` (switch on `effect.kind`); fixture rows are in `tests/fixtures/npc-save-ability-slice.json` (Spit Venom ~1522, Flash Web ~5339, Steal Breath ~9733); `data/` holds reviewed JSON tables with schemas in `data/schema/` (the #984 `data/npc-prose-abilities.json` fixture-hash rule is the model for `data/npc-afflictions.json`); NPC ability saves go through `rollNpcAbilitySave(combatant, target, item, descriptor)` in `dungeon-combat.mjs` (the executor passes `ctx.rollSave`); turn seams: `runSaveOutcomeTurnEnd`/`runSaveOutcomeTurnStart` in `dungeon-combat.mjs`; `scripts/curse.mjs` exports `isCounteractMessage`, `classifyCounteractMessage`, `counteractBeatsCurse`, `removeCurse`, `findCurses`.
- **Outcome kind (Task 1, done):** `{ kind: "expose", affliction: "<name>", slug?, source, saveOnExposure: true }` from `be exposed to <name>`, `becomes <condition> and exposed to <name>`, and the unconditional "Regardless of the result ... exposed to <name>" (every degree). Near-misses stay `reportOnly`.
- **Definition source (table only):** `data/npc-afflictions.json` entries `{ name, slug, traits, level, save: { type, dc }, onset?, maxDuration?, stages: [{ conditions: [{ slug, value? }], damage?: [{ formula, type }], duration, text }], worsensOnRepeat?: boolean, reviewed: { book, textHash } }`, `duration`/`onset`/`maxDuration` in seconds. Author exactly three entries from the real prose on their creatures: Jungle Drake Venom (Jungle Drake *Spit Venom* creature item), Numbing Toxin (Shriezyx), Black Apoxia (Kurobozu). Quote each source text in the PR. Stage lines in the prose ("Stage N ... for X rounds") are the source of truth; where a stage is not expressible as conditions + damage + duration, put it in `text` only and mark the entry `manualStages: true` so the module posts the stage text instead of applying it (and say so in the PR). A stale `textHash` disables the entry and reports it (the #984 rule).
- **Marker effect:** one `effect` item per active affliction on the target, `system.duration.unit: "unlimited"`, name `"<Name> (Stage n)"` / `"<Name> (exposed)"`, description = the current stage text. Module record in `flags.pf2e-dungeon-crawl.affliction = { slug, name, sourceTokenId, exposedAtRound, pending: boolean, stage: number, stageStartedAt: number (worldTime), lastSaveAt: number, onsetUntil?: number, appliedConditions: [{ slug, value }], nextSaveBonus: number }`. NOT tagged `agentSelfEffect` (it must survive combat end). Pending (initial save never resolved) markers are removed at combat end; started ones stay.
- **Stage engine (module-run):** `enterStage(actor, marker, n)` removes the conditions recorded in `appliedConditions`, applies stage n's conditions through the module's existing condition helpers (**discover** the helper save-outcome-effects uses for conditions; do not call raw `toggleCondition` if a helper exists), records them, applies stage n's damage once through the module's existing damage helper (**discover** it; damage on entering a stage and again whenever a recurring save leaves the affliction in a stage), updates marker name/description/flags, and posts one chat line. `endAffliction` removes the applied conditions and the marker. Stage change = recurring save degree: critical success -2, success -1, failure +1, critical failure +2; below stage 1 ends it, above the last stage clamps at the last stage; `maxDuration` elapsed (when defined) ends it.
- **Timing:** world clock (`game.time.worldTime`; PF2e advances it 6 s per combat round). Onset delays stage 1: the marker stays `pending: false, stage: 0` with `onsetUntil`, and the turn seam starts stage 1 once the clock passes it. A recurring save is due when `worldTime >= lastSaveAt + currentStage.duration`.
- **Saves are all module-driven:** initial and recurring saves roll through `rollNpcAbilitySave`-style helper (system statistic, affliction DC) for AI targets; for player-owned targets use the same player save prompt the executor already uses for ability saves (#1094; **discover** its entry point). A prompt that is not answered leaves the marker unchanged and re-prompts at the next turn start. `nextSaveBonus` (Treat Poison/Disease) is added once to the next such save and then cleared.
- **Immunity / repeat exposure:** actor immunity to `poison`/`disease` (per the affliction's traits; read `actor.system.attributes.immunities`) -> post "unaffected", no marker. An existing marker with the same slug is never restarted (post a note) unless the definition has `worsensOnRepeat`, which advances it one stage.
- **Errors:** resolution failure keeps the ability `reportOnly` with the text whispered; a failed save roll leaves the marker and posts "roll again"; hooks never throw into the combat turn; a marker in an unreadable state is skipped, never deleted; a repeat exposure never resets stage or timers.
- **Audit/ratchet:** Spit Venom -> `auto`. Flash Web and Steal Breath move to `auto` only if every part of their text is covered after this work; the bespoke riders (Flash Web: "can't reduce sickened until it Escapes"; Steal Breath: "can't speak", the Requirements adjacency block `parseSaveAbility` refuses) are NOT modeled by this plan. Planner decision: leave those two rows `reportOnly` with a one-line blocker each in the fixture, and the worker files one follow-up ticket per rider (or per a #1097-style `gmNoted` exception if the owner approves it on the issue). Do not widen the all-or-nothing rule. Audit counts and the ratchet constants move for Spit Venom only. The `expose` pieces for the other two still parse and apply when those rows later become `auto`.
- **Out of scope:** sustained effects (#1102), forced movement (#1104), random spell outcomes (#1105), afflictions beyond the three table rows, player-inventory poisons, curse-style afflictions, the bespoke riders above.
- **Architecture impact:** new `scripts/afflictions.mjs`, `data/npc-afflictions.json` (+ schema), imported by `save-outcome-effects.mjs`/`dungeon-combat.mjs`/`module.mjs`; run `update-architecture-docs` in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump above `origin/main`'s at merge time. Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`. Task 1 lives on `worker-3/1103-affliction-saves`; continue from that branch (rebase on `origin/main`).

## Review Focus

- A target immune to poison is unaffected and gets no marker; a target already carrying the venom is not restarted and its stage is unchanged (Task 3 tests).
- A successful initial save leaves **no** leftover marker or conditions; a critical failure starts at stage 2 only when that stage exists (Task 3 test).
- Changing stage removes the previous stage's conditions before applying the next (no stacked leftovers), and ending the affliction removes them all (Task 3 tests).
- Recurring saves never run for a pending marker or before the stage duration has elapsed, never raise past the last stage, and a player's unanswered prompt changes nothing (Task 4 tests).
- An unresolved venom name keeps the ability `reportOnly` and says why; a table entry with a stale text hash is disabled (Task 2 tests).
- Pending exposures are removed at combat end while a started affliction stays with its conditions (Task 3 test).

---

### Task 1: The `expose` outcome kind in the grammar

**Files:**
- Modify: `scripts/npc-save-outcome-parse.mjs` (patterns, header comment, `describeOutcomeEffect`), `tests/fixtures/npc-save-ability-slice.json` (expectations: filled in Task 3 once application exists; here only the parser tests)
- Test: `tests/npc-save-outcome-parse.test.mjs` (extend)

**Interfaces:**
- New effect `{ kind: "expose", affliction: string, source: "sourceItem" | "compendium" | "table", saveOnExposure: true }`; `source` is `"sourceItem"` at parse time (the resolver refines it). `extractOutcomeEffects` returns it for the three closed patterns; an unconditional "Regardless of the result" yields an `expose` for **every** degree.

- [x] **Step 1: Write failing tests**: Spit Venom's failure block -> `expose` "jungle drake venom"; Flash Web's "become Immobilized and exposed to numbing toxin" -> condition plus `expose`; Steal Breath's "Regardless of the result ... exposed to black apoxia" -> `expose` on all four degrees; a near-miss ("is exposed to the elements", "exposed to" with no noun) stays `reportOnly` (invalid); `describeOutcomeEffect` text; **regression**: existing grammar tests unchanged.
- [x] **Step 2: Run** `npx vitest run tests/npc-save-outcome-parse.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the patterns with `take(...)`, keeping the affliction name lazy-matched up to the sentence end (use the real texts as the fixtures).
- [x] **Step 4: Run** `npx vitest run tests/npc-save-outcome-parse.test.mjs tests/npc-ability-parse*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1103: parse 'exposed to <affliction>' outcomes"
```

---

### Task 2: The reviewed table and pure affliction logic

**Files:**
- Create: `scripts/afflictions.mjs` (pure part), `data/npc-afflictions.json`, `data/schema/npc-afflictions.schema.json`
- Test: `tests/afflictions-logic.test.mjs` (new)

**Interfaces:**
- `loadAfflictionTable(raw, { hashOf }) -> { entries: Map<slug, def>, disabled: [{ slug, reason }] }` (validates against the schema shape, disables an entry whose `reviewed.textHash` no longer matches the source text it hashes).
- `resolveAffliction(name, table) -> def | null` (case-insensitive on `name` and `slug`; tolerates a trailing "Venom"/"Toxin" difference: "jungle drake venom" matches "Jungle Drake Venom"; "numbing toxin" matches; "black apoxia" matches).
- `isImmuneToAffliction(actor, traits) -> boolean` (poison/disease or the specific trait in `system.attributes.immunities`; malformed actor -> false).
- `startingStage({ degree, definition }) -> number | null` (success/critical success -> null; failure 1; critical failure 2 when `stages[1]` exists else 1; **the degree is the affliction's own initial save**).
- `decideNextStage({ stage, degree, stageCount }) -> number` (0 = ends): critical success -2, success -1, failure +1, critical failure +2, clamped to `stageCount`.
- `nextSaveDue(record, def, worldTime) -> boolean` (false when pending, in onset, or the stage has no duration; true when `worldTime >= lastSaveAt + stage.duration`; true when `maxDuration` elapsed counts as "end now" via `hasExpired(record, def, worldTime)`).
- `buildMarkerRecord({ def, sourceTokenId, round, worldTime }) -> record` (pending exposure with the Global Constraints shape).

- [x] **Step 1: Author the table**: read the three source abilities' real text (fixture rows and the creature items in the installed packs) and write the three entries; compute `textHash` with the same helper `data/npc-prose-abilities.json` uses. Record the quoted source text in the PR.
- [x] **Step 2: Write failing tests**: table validation (missing save DC, bad stage list rejected), stale-hash disabling, `resolveAffliction` hits for the three names (case/suffix tolerance) and a null for an unknown name; `isImmuneToAffliction` (poison immunity true, unrelated false, malformed false); `startingStage` matrix; `decideNextStage` matrix including ends-below-1 and clamp; `nextSaveDue` (pending false, in-onset false, before duration false, at duration true, `maxDuration` expiry); `buildMarkerRecord` shape.
- [x] **Step 3: Run** `npx vitest run tests/afflictions-logic.test.mjs`. Expected: FAIL.
- [x] **Step 4: Implement** per Interfaces.
- [x] **Step 5: Run** the same command. Expected: PASS.
- [x] **Step 6: Commit**
```bash
git add scripts data tests
git commit -m "#1103: reviewed affliction table and pure stage logic"
```

---

### Task 3: Marker effect, stage engine and initial save

**Files:**
- Modify: `scripts/afflictions.mjs` (I/O part: `applyExposure`, `createMarker`, `enterStage`, `endAffliction`, `rollAfflictionSave`, `cleanupPendingExposures`), `scripts/save-outcome-effects.mjs` (`expose` case in `applyOneEffect`), `scripts/dungeon-combat.mjs` (executor supplies `ctx.rollSave`/`isAgentControlled`/player prompt; combat-end cleanup calls `cleanupPendingExposures`; usage-line summary), `tests/fixtures/npc-save-ability-slice.json` (Spit Venom -> `auto`; Flash Web and Steal Breath keep `reportOnly` with a blocker note per Global Constraints)
- Test: `tests/afflictions-apply.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs` (extend)

**Interfaces:**
- `applyExposure(ctx, effect) -> Promise<string>` (summary for the usage line), `createMarker(target, def, source) -> Promise<effectItem>`, `enterStage(actor, marker, stage, deps) -> Promise<void>`, `endAffliction(actor, marker, deps) -> Promise<void>`, `rollAfflictionSave(ctx, actor, def, record) -> Promise<{ degree } | null>` (null = unanswered/failed), `cleanupPendingExposures(actor) -> Promise<number>`.

- [x] **Step 1: Write failing tests** (stub the actor, effect creation, condition and damage helpers): immunity short-circuit creates nothing; repeat exposure creates nothing and leaves the stage (and with `worsensOnRepeat` advances one); pending marker creation carries the module flags and is not agent-tagged; AI initial save by degree (success removes the marker and applies no conditions; failure -> stage 1 conditions and damage applied and recorded in `appliedConditions`; critical failure -> stage 2 when defined, else 1); an onset stage-0 marker waits with `onsetUntil`; `enterStage` removes the previous stage's recorded conditions before applying the new ones; `endAffliction` removes all recorded conditions and the marker; a `manualStages` entry posts the stage text and applies nothing; a player target gets the save prompt, the marker stays pending, and the result resumes through the same code path; a thrown save leaves the marker and posts "roll again"; Spit Venom through the executor ends with the marker and stage 1 on a failed Reflex plus failed initial save; combat-end cleanup removes pending markers only; usage-line summary text; **regression**: abilities without `expose` unchanged; audit ratchet counts.
- [x] **Step 2: Run** `npx vitest run tests/afflictions-apply.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces and the Global Constraints stage engine (run the helper discovery for conditions, damage and the player prompt first; record the helpers used in the PR).
- [x] **Step 4: Run** `npx vitest run tests/afflictions*.test.mjs tests/save-outcome*.test.mjs tests/npc-save*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1103: module-owned affliction marker, stage engine and initial save"
```

---

### Task 4: Recurring saves

**Files:**
- Modify: `scripts/afflictions.mjs` (`onAfflictionTurn`), `scripts/dungeon-combat.mjs` (`runSaveOutcomeTurnEnd`/`runSaveOutcomeTurnStart` call it; out-of-combat clock seam only if one cleanly exists: **discover** by grepping `worldTime|updateWorldTime` in `scripts/`, else document that out-of-combat recurring saves resume at the next combat turn)
- Test: `tests/afflictions-recurring.test.mjs` (new)

**Interfaces:**
- `onAfflictionTurn(combat, combatant, deps) -> Promise<{ rolled: number, ended: number }>` (never throws). For each non-pending marker on the combatant's actor: start stage 1 when `onsetUntil` has passed; end the affliction when `hasExpired`; when `nextSaveDue`, roll via `rollAfflictionSave` (AI automatic; player via the prompt), consume `nextSaveBonus`, compute `decideNextStage`, then `enterStage` or `endAffliction`, and update `lastSaveAt`.

- [ ] **Step 1: Write failing tests**: a due failure raises the stage by 1 (critical failure by 2, clamped at the last stage) and re-applies conditions via `enterStage`; success lowers by 1 and a success from stage 1 ends the affliction (conditions removed); critical success from stage 2 ends it; not-yet-due markers are skipped; pending markers are skipped; onset passing starts stage 1; `maxDuration` expiry ends it; `nextSaveBonus` is applied once then cleared; a player's unanswered prompt leaves the stage and `lastSaveAt` unchanged; a throwing roll is logged and does not stop the other afflictions; stage damage reapplies for the new stage; the out-of-combat seam test only if a seam exists.
- [ ] **Step 2: Run** `npx vitest run tests/afflictions-recurring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/afflictions*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1103: recurring affliction saves driven by the module"
```

---

### Task 5: Counteract and Treat Poison/Disease

**Files:**
- Modify: `scripts/afflictions.mjs` (`findAfflictions`, `afflictionCounteractTarget`, `handleAfflictionMessage`, `treatBonus`), `scripts/module.mjs` (one `createChatMessage` listener, GM client only; **if #1096's listener from `curse.mjs` is registered there, extend it instead of adding a second one**)
- Test: `tests/afflictions-counteract-treat.test.mjs` (new), `tests/fixtures/affliction-message-shapes.json`

**Interfaces:**
- `findAfflictions(actor) -> marker[]` (effects carrying `flags.pf2e-dungeon-crawl.affliction`, mirrors `findCurses`), `handleAfflictionMessage(message, deps) -> Promise<"removed" | "treated" | "ignored">` (reuses `isCounteractMessage`/`classifyCounteractMessage`/`counteractBeatsCurse` from `curse.mjs`, with the counteract rank from the definition's `level` and the DC from `save.dc`; removal goes through `endAffliction`), `treatBonus(degree) -> number` (critical success +4, success +2, failure 0, critical failure -2, as the action's own text says).

- [ ] **Step 1: Discovery**: capture real counteract and Treat Poison/Disease chat messages (fixtures) and record the flag paths in a comment; reuse `curse.mjs`'s counteract fixtures where they apply.
- [ ] **Step 2: Write failing tests**: a counteract success against a marker removes it and its conditions (via `endAffliction`), a failure leaves it, a message targeting a non-affliction effect or a curse is ignored by this handler; Treat Poison success writes `nextSaveBonus` +2 (critical success +4, critical failure -2) on the matching marker; unrecognized messages are ignored and logged; non-GM clients do nothing.
- [ ] **Step 3: Run** `npx vitest run tests/afflictions-counteract-treat.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces.
- [ ] **Step 5: Run** `npx vitest run tests/afflictions*.test.mjs tests/counteract*.test.mjs tests/curse*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1103: counteract and Treat Poison/Disease for module afflictions"
```

---
### Task 6: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new `afflictions.mjs`, the data table and their importers); add one sentence on affliction exposure to the save-ability paragraph.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1103: docs and version for affliction save abilities"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A jungle drake's Spit Venom on an AI creature (initial save, marker, stage conditions and damage, recurring saves, stage change, ending) and on a player character (the save prompt, nothing auto-rolled); a counteract removing the affliction and its conditions; an immune target ignoring it; a repeat exposure not restarting it; the affliction surviving combat end with its conditions while a never-started exposure is removed.

## Self-review

- Spec coverage: `expose` kind (Task 1, done); table-only resolution with hash disabling (Task 2); immunity, repeat exposure, marker creation, stage engine, initial save for AI/player (Task 3); recurring saves and stage changes (Task 4); counteract and treat (Task 5); display line (Task 3); other "exposed to" abilities: parse and apply covered, their bespoke riders left `reportOnly` and ticketed (explicit deviation from the spec's "all extras in scope", forced by text nothing models).
- Deviations: module-owned marker and stage logic instead of the system's affliction item (owner decision 2026-12-04); table is the only definition source because no pack or creature item has machine-readable stages; players' recurring saves are module-prompted rather than system-driven; Flash Web and Steal Breath stay `reportOnly` pending their riders.
- Names consistent: `afflictions.mjs`, `loadAfflictionTable`, `resolveAffliction`, `isImmuneToAffliction`, `startingStage`, `decideNextStage`, `nextSaveDue`, `hasExpired`, `buildMarkerRecord`, `applyExposure`, `createMarker`, `enterStage`, `endAffliction`, `rollAfflictionSave`, `cleanupPendingExposures`, `onAfflictionTurn`, `findAfflictions`, `handleAfflictionMessage`, `treatBonus`, `nextSaveBonus`, `data/npc-afflictions.json`, `expose`.
