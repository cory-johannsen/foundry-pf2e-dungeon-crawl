# Affliction Save Abilities (Poison and Disease Exposure) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Abilities that say "be exposed to `<venom>`" become automatic: Jungle Drake *Spit Venom*, Shriezyx *Flash Web* (Immobilized/Sickened plus numbing toxin), Kurobozu *Steal Breath* (black apoxia). The module resolves the named affliction, applies it as the PF2e system's own `affliction` item on the target, runs the initial save (automatically for AI targets, a prompt for players), rolls recurring saves for AI targets, and integrates with counteract and Treat Poison/Disease.

**Architecture:** A new `expose` outcome kind in #987's grammar (`npc-save-outcome-parse.mjs`) and applier (`save-outcome-effects.mjs`); a pure `scripts/afflictions.mjs` (resolution order, immunity/repeat-exposure rules, stage-from-degree, recurring-save decisions) with the Foundry I/O (`createAffliction`, `rollInitialSave`, `advanceAffliction`) beside it; a reviewed data table `data/npc-afflictions.json` (fixture-hashed) as the fallback definition; recurring-save and counteract/treat hooks on the existing turn and chat-message hooks.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5 (native `affliction` item type with `increase()`/`decrease()`/`createStageMessage()`), Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-affliction-save-abilities-design.md`

## Global Constraints

- **Existing facts (verified):** `extractOutcomeEffects(text)` (`npc-save-outcome-parse.mjs`) uses `take(RE, build)` per closed pattern and returns `{ effects, remaining, invalid }` semantics -- a new pattern is added the same way (the all-or-nothing rule still applies to the leftover text); outcome effects are applied by `applyOneEffect`/`applyOutcomeEffects(ctx, effects)` in `save-outcome-effects.mjs` (switch on `effect.kind`; effects are tagged `agentSelfEffect` via `hasAgentFlags`); the fixture rows are in `tests/fixtures/npc-save-ability-slice.json` (Spit Venom ~1522: "must succeed at a @Check[reflex|dc:24] save or be exposed to jungle drake venom", recharge 1d6 rounds; Flash Web ~5339 (Shriezyx); Steal Breath ~9733 (Kurobozu), `expected` currently null/`reportOnly`); `data/` holds reviewed JSON tables with schemas in `data/schema/` (the #984 `data/npc-prose-abilities.json` fixture-hash rule is the model for `data/npc-afflictions.json`); turn hooks: `Hooks.on("pf2e.endTurn", ...)` and `updateCombat` handlers in `module.mjs`, with `runSaveOutcomeTurnEnd`/`runSaveOutcomeTurnStart` in `dungeon-combat.mjs`.
- **Outcome kind (spec):** `{ kind: "expose", affliction: "<name>", slug?, source: "sourceItem" | "compendium" | "table", saveOnExposure: true }`. Closed patterns: `be exposed to <name>`, `becomes <condition> and exposed to <name>` (the condition part parses through the existing condition grammar), and `Regardless of the result of its save, the creature is exposed to <name>` (an unconditional `expose` on **every** degree; Steal Breath). Everything else parses through existing grammars; a near-miss stays `reportOnly`. Add the kind to the grammar header comment and `describeOutcomeEffect` ("exposed to jungle drake venom").
- **Resolution order (`resolveAffliction(sourceActor, name, deps)`):** (1) an item on the source actor whose name matches `<name>` case-insensitively (also try `"<name>"` with a trailing "Venom"/"Toxin" stripped/added) and whose `type === "affliction"` or that carries the `poison`/`disease` trait; (2) the pf2e compendium index for the same name (**discover** the pack: afflictions live in `pf2e.bestiary-effects`/`pf2e.equipment-srd` poisons; search by type `affliction` first); copy `toObject()`; (3) `data/npc-afflictions.json` entry `{ name, traits, save: { type, dc }, onset, maxDuration?, stages: [{ conditions, damage, duration }], worsensOnRepeat?: boolean, reviewed: { book, textHash } }` -- seed it only for names that neither lookup resolves (**discover** which of Jungle Drake Venom, numbing toxin, black apoxia resolve against the installed packs, and author exactly the unresolved ones from their real texts; record that in the PR); (4) unresolved -> the ability stays `reportOnly` with the verbatim text whispered, and the audit lists the blocker. A table entry whose `textHash` no longer matches is disabled and reported (the #984 rule; test it).
- **Affliction item fields:** **discover** against PF2e 8.5 data (`system.stage`, `system.stages[]` with `conditions`, `damage`, `duration`, `system.onset`, `system.save`, `system.maxDuration`, `system.traits`; read a real affliction item in the system pack and its `increase()`/`decrease()` methods) and build the copy accordingly; origin = the source (`flags.pf2e.origin` as the module's other effects set it), `agentSelfEffect` tag is **not** applied to the affliction (it must survive combat end per the spec) -- instead tag `flags.pf2e-dungeon-crawl.affliction = { sourceTokenId, exposedAtRound, pending: true }`; `pending` is cleared once the initial save resolves, and **pending** (never-started) exposures are removed at combat end.
- **Applying exposure (spec):** after the ability's own save (when it has one) on the degrees that say "exposed": (a) **immune** -> post "unaffected" and stop (`isImmuneToAffliction(actor, traits)`: actor immunities include `poison`/`disease` or the specific trait; read `actor.system.attributes.immunities`); (b) **repeat exposure** -> an existing affliction with the same slug is never restarted (post a note), unless the definition has `worsensOnRepeat`, in which case the module calls `increase()`; (c) create the affliction at `stage 0`/pending; (d) **initial save**: AI-controlled target -> roll the affliction's save through the system's statistic (`actor.saves[type].roll`-style, with the affliction DC; reuse the module's save helper `rollNpcAbilitySave(combatant, source, item, { save, dc, traits, rollOptions })`) then `startingStage({ degree, definition })`: success/critical success -> no affliction (delete the pending item), failure -> stage 1, critical failure -> stage 2 when the definition has a stage 2 else 1; **PF2e initial-save timing**: onset delays stage 1 -- set the affliction's own onset/duration fields and let the system's stage timing run (do not simulate the delay); player-controlled target -> whisper owner and GM a chat card with the system's save prompt (the card the system posts via `createStageMessage()`-style or a plain `@Check[...]` enricher button) and leave the pending item for the system/GM to advance; (e) the ability's other pieces (Immobilized, Sickened, can't speak) apply through the normal helpers on the same use.
- **Recurring saves (AI targets only):** `onAfflictionTurn(combat, combatant, deps)` on the affected combatant's turn change (the existing `runSaveOutcomeTurnEnd` seam, so no new hook registration) rolls the recurring save through the system for each non-pending affliction **whose stage duration has elapsed** (use the affliction's own `system.onset`/stage `duration` plus the world clock; **discover** whether the system exposes "next save due" -- if not, compare `game.time.worldTime` with a `flags...affliction.lastSaveAt` the module writes), then `decideStageChange(degree) -> { increase: 0 | 1 | 2, decrease: 0 | 1 | 2 }`: failure +1, critical failure +2, success -1, critical success -2; call `item.increase()`/`decrease()` that many times; the system applies the new stage's conditions/damage. Player characters are never touched. An affliction survives combat end (outside combat the same function runs from the rest/exploration clock: **discover** the module's time-advance hook, grep `worldTime|updateWorldTime` in `scripts/`, and call `onAfflictionTurn` for each actor with a live affliction; if no clean seam exists, document that out-of-combat recurring saves are the system's prompts and keep AI-in-combat only).
- **Counteract / treat integration:** if #1096's `classifyCounteractMessage`/`counteractBeatsCurse` (`scripts/curse.mjs`) has merged, extend its target match so a counteract aimed at an **affliction** item (`counteractLevel`/`counteractDC` from the affliction's level and save DC) removes it on success; if not merged, implement a minimal `classifyCounteractMessage` here behind the same name in `afflictions.mjs` and leave a comment for #1096's worker to unify. Treat Poison/Disease: read the system's skill-action chat message (`flags.pf2e.context.options` containing `action:treat-poison`/`action:treat-disease`, outcome from `context.outcome`) and apply the rules: success +2 circumstance (critical success +4, critical failure -2 per the action's own text) to the target's **next** save against that affliction, recorded as `flags...affliction.nextSaveBonus` and consumed by the recurring-save roll; unrecognized results are ignored and logged.
- **Display:** the AI action-history usage line (#953 -- grep the usage-record builder, `buildUsageRecord`/`recordNpcAbilityUse`, in `dungeon-combat.mjs`) gets a one-sentence summary "exposed X to `<name>`: stage n, next save in ..."; the effect row is the system's affliction rendering (no custom UI).
- **Errors:** resolution failures keep the ability `reportOnly`; a failed save roll leaves the pending item and posts "roll again"; counteract/treat parse failures are ignored and logged; hooks never throw into the combat turn; an affliction in an unreadable state is skipped, never deleted; a repeat exposure never resets stage or duration (unless `worsensOnRepeat`).
- **Audit/ratchet:** Spit Venom, Flash Web and Steal Breath rows move to `auto` in the slice fixture (Steal Breath keeps its adjacency requirement: the actor must be adjacent to a living Paralyzed/Slowed/Stunned/Unconscious creature -- **discover** whether the existing requirement parsing handles it, else add a reviewed `targetFilter`); audit counts and the ratchet constants move up.
- **Out of scope:** sustained effects (#1102), forced movement and zone-plus-save (#1104), random spell outcomes (#1105), authoring afflictions beyond the table's reviewed entries, player-inventory poison items, curse-style afflictions.
- **Architecture impact:** new `scripts/afflictions.mjs`, `data/npc-afflictions.json` (+ schema), imported by `save-outcome-effects.mjs`/`dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.28 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A target immune to poison is unaffected and gets no affliction item; a target already carrying the venom is not restarted and its stage is unchanged (Task 3 tests).
- A successful initial save leaves **no** leftover pending affliction item, and a critical failure starts at stage 2 only when that stage exists (Task 3 test).
- Recurring saves never touch player characters, never run for a pending affliction, and never raise a stage past the last defined stage (Task 4 test).
- An unresolved venom name keeps the ability `reportOnly` and says why; a table entry with a stale text hash is disabled (Task 2 tests).
- Pending (never-started) exposures are removed at combat end while a started affliction stays (Task 3/4 test).

---

### Task 1: The `expose` outcome kind in the grammar

**Files:**
- Modify: `scripts/npc-save-outcome-parse.mjs` (patterns, header comment, `describeOutcomeEffect`), `tests/fixtures/npc-save-ability-slice.json` (expectations: filled in Task 3 once application exists; here only the parser tests)
- Test: `tests/npc-save-outcome-parse.test.mjs` (extend)

**Interfaces:**
- New effect `{ kind: "expose", affliction: string, source: "sourceItem" | "compendium" | "table", saveOnExposure: true }`; `source` is `"sourceItem"` at parse time (the resolver refines it). `extractOutcomeEffects` returns it for the three closed patterns; an unconditional "Regardless of the result" yields an `expose` for **every** degree.

- [ ] **Step 1: Write failing tests**: Spit Venom's failure block -> `expose` "jungle drake venom"; Flash Web's "become Immobilized and exposed to numbing toxin" -> condition plus `expose`; Steal Breath's "Regardless of the result ... exposed to black apoxia" -> `expose` on all four degrees; a near-miss ("is exposed to the elements", "exposed to" with no noun) stays `reportOnly` (invalid); `describeOutcomeEffect` text; **regression**: existing grammar tests unchanged.
- [ ] **Step 2: Run** `npx vitest run tests/npc-save-outcome-parse.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the patterns with `take(...)`, keeping the affliction name lazy-matched up to the sentence end (use the real texts as the fixtures).
- [ ] **Step 4: Run** `npx vitest run tests/npc-save-outcome-parse.test.mjs tests/npc-ability-parse*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1103: parse 'exposed to <affliction>' outcomes"
```

---

### Task 2: Resolving the affliction and the reviewed table

**Files:**
- Create: `scripts/afflictions.mjs`, `data/npc-afflictions.json`, `data/schema/npc-afflictions.schema.json`
- Test: `tests/afflictions-resolve.test.mjs` (new)

**Interfaces:**
- `resolveAffliction(sourceActor, name, { index, getDocument, table }) -> Promise<{ source: "sourceItem" | "compendium" | "table", data } | null>`, `loadAfflictionTable(raw) -> entries` (validates, disables a stale `textHash`), `isImmuneToAffliction(actor, traits) -> boolean`, `startingStage({ degree, definition }) -> number | null` (null = no affliction), `decideStageChange(degree) -> { increase, decrease }` (pure; used in Task 4).

- [ ] **Step 1: Discovery**: against the installed packs determine which of Jungle Drake Venom, numbing toxin and black apoxia resolve (record in the PR); read a real affliction item for the field list.
- [ ] **Step 2: Write failing tests**: source-item hit (case-insensitive), compendium hit, table fallback, unresolved -> null; table validation and stale-hash disabling; `isImmuneToAffliction` (poison immunity true, unrelated immunity false, malformed actor false); `startingStage` mapping (success -> null, failure 1, critical failure 2 only with a stage 2); `decideStageChange` matrix.
- [ ] **Step 3: Run** `npx vitest run tests/afflictions-resolve.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces; author only the unresolved table rows from their real texts.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts data tests
git commit -m "#1103: affliction resolver with a reviewed fallback table"
```

---

### Task 3: Applying exposure and the initial save

**Files:**
- Modify: `scripts/afflictions.mjs` (`applyExposure`, `createAffliction`, `rollInitialSave`, `cleanupPendingExposures`), `scripts/save-outcome-effects.mjs` (`expose` case in `applyOne`), `scripts/dungeon-combat.mjs` (executor supplies `ctx.rollSave`/`isAgentControlled`; combat-end cleanup calls `cleanupPendingExposures`; usage-line summary), `tests/fixtures/npc-save-ability-slice.json` (the three rows -> `auto`)
- Test: `tests/afflictions-apply.test.mjs` (new), `tests/dungeon-combat-npc-save-outcomes.test.mjs` (extend)

**Interfaces:**
- `applyExposure(ctx, effect) -> Promise<string>` (summary for the usage line), `createAffliction(target, data, source) -> Promise<item>`, `rollInitialSave(ctx, item, definition) -> Promise<{ degree, stage }>`, `cleanupPendingExposures(actor) -> Promise<number>`.

- [ ] **Step 1: Write failing tests**: immunity short-circuit (no item created); repeat exposure no restart (and `worsensOnRepeat` calls `increase`); pending creation with the module flag; AI initial save by degree (success deletes the pending item, failure -> stage 1, critical failure -> stage 2/1); player target -> a prompt whisper and the item left pending; a thrown save leaves the item and posts "roll again"; Flash Web applies Immobilized and Sickened plus the exposure on one use; Steal Breath's unconditional exposure applies on every degree and its adjacency requirement filters candidates; combat-end cleanup removes pending items only; usage-line summary text; **regression**: abilities without `expose` unchanged; audit ratchet counts.
- [ ] **Step 2: Run** `npx vitest run tests/afflictions-apply.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (run the field-discovery from Global Constraints for `createAffliction`).
- [ ] **Step 4: Run** `npx vitest run tests/afflictions*.test.mjs tests/save-outcome*.test.mjs tests/npc-save*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1103: expose targets to afflictions with an automatic initial save for AI targets"
```

---

### Task 4: Recurring saves for AI targets

**Files:**
- Modify: `scripts/afflictions.mjs` (`onAfflictionTurn`, `nextSaveDue`), `scripts/dungeon-combat.mjs` (`runSaveOutcomeTurnEnd` calls it; out-of-combat clock seam if discovered)
- Test: `tests/afflictions-recurring.test.mjs` (new)

**Interfaces:**
- `onAfflictionTurn(combat, combatant, deps) -> Promise<{ rolled: number }>` (never throws), `nextSaveDue(item, worldTime) -> boolean`.

- [ ] **Step 1: Write failing tests**: a due recurring save failure raises the stage by 1 (critical failure by 2, clamped at the last stage), success lowers it by 1 (critical success by 2, and the affliction ends below stage 1 -- PF2e: reducing below stage 1 ends it, **verify** the system's `decrease()` behavior and assert it); not-yet-due afflictions are skipped; pending afflictions are skipped; player characters are never touched; `nextSaveBonus` from Task 5 is consumed once; a throwing roll is logged and does not stop other afflictions; the out-of-combat seam test (if a seam exists).
- [ ] **Step 2: Run** `npx vitest run tests/afflictions-recurring.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/afflictions*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1103: recurring affliction saves and stage changes for AI targets"
```

---

### Task 5: Counteract and Treat Poison/Disease integration

**Files:**
- Modify: `scripts/afflictions.mjs` (`classifyAfflictionCounteract`, `handleAfflictionMessage`, `applyTreatResult`), `scripts/module.mjs` (register one `createChatMessage` listener, GM client only; **if #1096's listener exists, extend it instead of adding a second one**)
- Test: `tests/afflictions-counteract-treat.test.mjs` (new), `tests/fixtures/affliction-message-shapes.json`

**Interfaces:**
- `handleAfflictionMessage(message, deps) -> Promise<"removed" | "treated" | "ignored">`, `treatBonus(degree) -> number` (success +2, critical success +4, critical failure -2, failure 0).

- [ ] **Step 1: Discovery**: capture real counteract and Treat Poison/Disease chat messages (fixtures) and record the flag paths in a comment.
- [ ] **Step 2: Write failing tests**: a counteract success against an affliction item removes it (rank/level/DC from the affliction, `counteractOutcome` rule), failure leaves it, a non-affliction target is ignored; Treat Poison success writes `nextSaveBonus` +2 (critical +4, critical failure -2); unrecognised messages are ignored and logged; non-GM clients do nothing.
- [ ] **Step 3: Run** `npx vitest run tests/afflictions-counteract-treat.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces.
- [ ] **Step 5: Run** `npx vitest run tests/afflictions*.test.mjs tests/counteract*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1103: counteract and Treat Poison/Disease integration for afflictions"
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

Merge with an explicit `--subject/--body` (no closing keyword). A jungle drake's Spit Venom on an AI creature (initial save, stage change, recurring saves) and on a player character (the save prompt, no auto-roll); a counteract removing the affliction; an immune target ignoring it; Flash Web immobilizing and exposing; a repeat exposure not restarting the affliction.

## Self-review

- Spec coverage: `expose` kind and its three patterns (Task 1); resolution order and reviewed table with hash disabling (Task 2); immunity, repeat exposure, pending creation, initial save for AI/player (Task 3); recurring saves and stage changes (Task 4); counteract and treat (Task 5); display line (Task 3); other "exposed to" abilities (Flash Web, Steal Breath: Tasks 1/3); error handling throughout; ratchet (Task 3, 6).
- Deviations (planning-time): affliction items are **not** agent-tagged (they must outlive combat) -- a module flag marks pending exposures instead; out-of-combat recurring saves depend on a discovered clock seam and are otherwise left to the system's prompts; the counteract path reuses #1096's classifier when merged, with a minimal local one otherwise.
- Names consistent: `afflictions.mjs`, `resolveAffliction`, `loadAfflictionTable`, `isImmuneToAffliction`, `startingStage`, `decideStageChange`, `applyExposure`, `createAffliction`, `rollInitialSave`, `cleanupPendingExposures`, `onAfflictionTurn`, `nextSaveDue`, `classifyAfflictionCounteract`, `handleAfflictionMessage`, `applyTreatResult`, `treatBonus`, `nextSaveBonus`, `data/npc-afflictions.json`, `expose`.
