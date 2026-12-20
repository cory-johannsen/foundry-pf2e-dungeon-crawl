# Choice-Effect Audit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A regenerable audit of every pf2e 8.7.2 effect carrying a `ChoiceSet` or `GrantItem`, classified into allowed / candidate / out of scope with reasons, a ratchet test that fails when a new effect appears without a status, and a once-per-actor `console.debug` naming the feats the AI vocabulary hid for a choice. Nothing is added to `CHOICE_EFFECT_ALLOWLIST`.

**Architecture:** A pure classifier `tools/lib/choice-effect-classify.mjs`; the CLI `tools/audit-choice-effects.mjs` (modelled on `tools/audit-toggle-marked-effects.mjs`: `pf2eDataDirOrExit`, `readPackDocs`) writes `tests/fixtures/choice-effects-audit.json`; a ratchet test replaces the 8.5.0 fixture checks of `tests/choice-granted-item-effects-coverage.test.mjs`; a small pure module `scripts/hidden-choice-log.mjs` is called by one line at the `isUnsafeSelfEffect` skip in `scripts/combat-leaves-4.mjs` (~line 782; no code in `scripts/dungeon-combat.mjs`, #2388).

**Tech Stack:** Node ESM, Vitest, `tools/lib/pf2e-data-dir.mjs`, `tools/lib/pf2e-pack-docs.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-20-choice-effect-audit-design.md` (#3147)

**Depends on:** PR #3145 (#3134: `CHOICE_EFFECT_ALLOWLIST` with `arcane-cascade`, `restrictChoices`) merged. Task 1 needs only `main` plus that; the `allowed` status list is read from `CHOICE_EFFECT_ALLOWLIST` at audit time, so re-run the tool after #3145/#3146 land.

## Global Constraints

- Measured by the specifier on 8.7.2 (re-measure in Task 1 and stop and message the planner if they differ materially): 645 effects with a `ChoiceSet` or `GrantItem` rule (216 feat, 161 spell, 252 equipment, 16 other); 116 linked from a feat or action; 79 of those have only a `ChoiceSet` and a duration that is not hours or days (so `isUnsafeSelfEffect` hides them for the choice alone); 49 of the 79 are action feats the AI could use (1 to 3 actions, or free); 14 effects named "Stance:", of which 9 are `ChoiceSet`-only (Arcane Cascade, Intensified Element, Assume Earth's Mantle, Devrin's Cunning, Fane's Fourberie, Masquerade of Seasons, Strategist, Thermal Nimbus, Twinned Defense) and 5 `GrantItem` (Bullet Dancer, Defy Hell, Duelist's Form, Golden Erinys, Kaiju).
- Classification per effect (deterministic): hiding reason (`ChoiceSet`, `GrantItem`, duration hours/days, no rules); choice shape (`fixed-list` of N options, `query` over items or weapons, `needs-target`); source (`action-feat` of 1-3 actions or free, `stance`, `passive`, `reaction`, `spell`, `equipment`, `other`); status: `allowed` (a slug in `CHOICE_EFFECT_ALLOWLIST`, or the targeted `unfazed-assessment`: today Arcane Cascade, Intensified Element, Hunt Runelord, Divine Weapon, Come and Get Me, Unfazed Assessment), `candidate: list`, `candidate: query`, or `out of scope` with a reason string.
- Spell and equipment effects with choice sets are listed with status `out of scope` (the AI vocabulary does not offer them as feat actions); `GrantItem`-only stances are listed with their gate (`GrantItem`), not decided.
- The ratchet: every effect of the current data must have a status in the committed fixture; a new effect without one fails the test with its name, so the list cannot rot (the pattern of `tests/choice-granted-item-effects-coverage.test.mjs`).
- The log: when the AI vocabulary is built (`buildFeatVocabulary` path that calls `isUnsafeSelfEffect`), one `console.debug` per actor per session lists the feats hidden for a choice with the reason, one line, no chat output; once-per-actor memory is a module-level `Set` of actor ids (cleared nowhere; a world reload resets it).
- Per-feat allowlist entries are NOT made here: each `candidate` becomes its own reviewed entry, ticketed by the reporter after the audit lands (say so in the PR body).
- Runtime change (`tools/`, `tests/`, a small `scripts/` debug line): world reload for the debug line. No `module.json` version edits; targeted tests only. Locally the audit tool reads packs once and needs `~/pf2e-data` at 8.7.2.

## Live data shape (per field)

| Field | Shape | How checked |
|---|---|---|
| effect rules | pack JSON `system.rules` Array; a `ChoiceSet` rule has `choices` (Array of `{ value, label }`, or an object `{ ownedItems, ... }`/`{ config }`/`{ query }`) and `flag`; a live document carries the same under `system.rules` | `legalChoices`/`isInterpretableChoiceSet` in `scripts/feat-effect-choices.mjs`; the tool's unit slice has one of each |
| feat link | a feat's `system.rules`/description links its effect by `@UUID[Compendium.pf2e.feat-effects.Item.<id>]`; `system.actions.value` (1-3 or null) and `system.actionType.value` (`action`, `reaction`, `free`, `passive`) | Task 1 reads real feats; a live feat's `system.actionType.value` is the same string |
| duration | `system.duration { value, unit, expiry }` | `isUnsafeChoiceEffect` |

Fixtures use live document shapes (an effect's `system.rules` as a live document carries them, a feat's `system.actions` and `actionType`) beside the compendium JSON.

## Review Focus

- The classifier is deterministic: the same slice always yields the same rows (sorted by name). Task 1.
- A new 8.7.2-style effect with no status fails the ratchet with its name. Task 2.
- The six `allowed` feats are marked `allowed` and nothing else is. Task 2.
- The debug line fires once per actor, names the feat and the reason, and does not fire for allowed feats or non-choice hides. Task 3.

---

### Task 1: The classifier and the tool

**Files:**
- Create: `tools/lib/choice-effect-classify.mjs`, `tools/audit-choice-effects.mjs`
- Test: `tests/choice-effect-classify.test.mjs`

**Interfaces:**
- Produces: `classifyChoiceEffect(effectDoc, { feat, allowedSlugs }): { name, slug, hide: string[], shape: "fixed-list"|"query"|"needs-target"|null, source: string, status: string, reason?: string }`; `buildChoiceEffectAudit(docs, { allowedSlugs }): { source, counts, rows }` (rows sorted by name); CLI `PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-choice-effects.mjs` writes the fixture.

- [x] **Step 1: Write the failing tests:** a fixture slice of six docs (a fixed-list `ChoiceSet` effect, a query `ChoiceSet`, a `GrantItem`-only, an hours-duration effect, a passive feat's effect, a stance effect) yields exactly the expected rows and statuses; a slug in `allowedSlugs` is `allowed`; ordering is stable; counts match; the live-shaped doc (`system.rules` as the live document, `system.actions.value`, `system.actionType.value`) classifies the same as the compendium shape.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/choice-effect-classify.test.mjs`. **Step 3: Implement** the classifier (pure) and the CLI (reads `feat-effects`, `feats`, `spell-effects`, `equipment-effects` and the other effect packs through `readPackDocs`; resolves each effect's linking feat by its `@UUID`; `allowedSlugs` from `CHOICE_EFFECT_ALLOWLIST` plus `unfazed-assessment`). **Step 4:** run the CLI against `~/pf2e-data`, compare with the Global Constraints' counts (645 / 116 / 79 / 49 / 14 stances); if they differ stop and message the planner. **Step 5: Run** the unit test, PASS. **Commit** `feat(#3147): an audit tool for choice effects`.

### Task 2: The fixture and the ratchet

**Files:**
- Create (generated): `tests/fixtures/choice-effects-audit.json`
- Modify: `tests/choice-granted-item-effects-coverage.test.mjs` (read the new fixture: `audit.rows` keyed by `name`; keep each existing test's intent; the "every other effect that grants an item stays unsafe" test reads `grantItemUuids`: keep that field in the new rows), delete `tests/fixtures/choice-granted-item-effects-audit.json` (stale 8.5.0) once nothing reads it (`grep -rn "choice-granted-item-effects-audit" tests tools scripts`)
- Test: `tests/choice-effects-audit-ratchet.test.mjs` (create), `tests/choice-granted-item-effects-coverage.test.mjs`

- [x] **Step 1: Write the failing tests:** (a) every effect of the live 8.7.2 data (skipped locally without a checkout, failing under `CI` like #2197's test; reuse its helper if `tools/lib/pf2e-description-hashes.mjs` has merged, else `checkPf2eDataDir`) has a row with a status, so adding a doctored extra effect to the input makes it fail naming the effect; (b) exactly the six allowed feats have `status: "allowed"` and each matches a `CHOICE_EFFECT_ALLOWLIST` slug or `unfazed-assessment`; (c) the committed fixture equals a fresh regeneration from the data (so it cannot go stale silently); (d) the existing coverage-test assertions still hold on the new fixture.
- [x] **Step 2: Run to verify failure. Step 3:** Generate the fixture with the tool; update the coverage test; remove the old fixture. **Step 4: Run** both files, PASS. **Commit** `feat(#3147): the choice-effect audit fixture and its ratchet`.

### Task 3: The debug line

**Files:**
- Create: `scripts/hidden-choice-log.mjs`
- Modify: `scripts/combat-leaves-4.mjs` (one line at the `isUnsafeSelfEffect` skip near line 782: call `noteHiddenForChoice(actor, item, rules, duration)` before `continue`)
- Test: `tests/hidden-choice-log.test.mjs`

**Interfaces:**
- Produces: `noteHiddenForChoice(actor, item, rules, duration, deps?: { debug, seen }): boolean` (true when it logged): logs `#3147: <actor name> has <feat name> hidden from the AI: its effect asks for a choice (<reason>)` once per actor and feat; logs nothing when the rules hold no `ChoiceSet` (a hide for another reason) or the feat is on `CHOICE_EFFECT_ALLOWLIST`.

- [x] **Step 1: Write the failing tests:** a hidden feat with a `ChoiceSet` logs once and a second call for the same actor and feat does not; a different actor logs again; a hidden feat without `ChoiceSet` and an allowlisted feat log nothing; the line names the feat, the actor and the reason (list/query/GrantItem).
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the file plus the existing vocabulary tests (`tests/dungeon-combat-choice-self-effects.test.mjs`), PASS. **Commit** `feat(#3147): log the feats hidden for a choice`.

### Task 4: Docs and gate

- [x] **Step 1:** Run `update-architecture-docs` (new `scripts/hidden-choice-log.mjs`, imported by `combat-leaves-4.mjs`; the tool imports `scripts/feat-effect-choices.mjs`).
- [x] **Step 2 (tests run and green; PR, automerge, label moves and live check: skipped: PR left to the worker; live gate left to the ops-verifier):** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs` and `tests/dungeon-combat-reexports.test.mjs`; green. PR "Refs #3147, stays open" (no closing keyword), automerge with explicit `--subject/--body`; the PR body says nothing is allow-listed and lists the candidate counts so the reporter can ticket them; #3147 to `in review`, then `verification` (the ops-verifier confirms the debug line appears once for a scratch AI character's hidden stance in the zz scope; no other live check). Deployment impact: `scripts/` debug line needs a world reload.

## Self-review

Spec design 1 Task 1; 2 Task 1-2; 3 Task 2; 4 Task 3; 5 Global Constraints. Testing paragraph: Tasks 1-3. Architecture: Task 4 Step 1.

## Review notes

- Spell and equipment effects are listed, not decided (spec owner-review point: not covering them as candidates).
- The 645/116/79/49 counts are the specifier's measurements; Task 1 re-measures before relying on them.
