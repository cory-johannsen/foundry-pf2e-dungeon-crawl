# A Reviewed Basic-Save Burst Family (Sacred Salvo First) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hash-pinned reviewed table of basic-save burst abilities (a chosen centre within range, a basic save, one or more damage lines, an optional trait-limited second line, a burst that shrinks with the troop's segment count), with an audit tool that decides which of the ~70 candidate abilities the table fully covers, and Sacred Salvo as the first row.

**Architecture:** The #2846 area-degree family is the pattern: `data/npc-basic-burst-saves.json`, a pure `scripts/npc-basic-burst.mjs` (validation, matching, `burstFeetFor`, `damageLinesFor`), an execute module `scripts/npc-basic-burst-execute.mjs` with a `core` deps bag, and the same four one-line wiring points in `dungeon-combat.mjs`. A new `tools/audit-basic-burst-saves.mjs` scans the pack.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest, node tools.

**Spec:** `docs/superpowers/specs/2026-12-21-basic-burst-save-family-design.md` (Refs #3481, #3270, #3385, #3271, #2530).

**Depends on:** nothing blocking. #3385's `areaDamageOptionsFor` is not merged: pass the literal `["area-damage"]` in the same `rollOptions` slot now (#3385's scan guard will require the helper later; swap then).

## Global Constraints

- **Sacred Salvo** (Orc Skullcrushers, 2 actions; read every number from the pack text, never from memory): a burst, distance 10 within 50 feet, 3d6 bludgeoning plus 1d6 vitality damage **to undead**, Reflex DC 22 basic; when the troop is reduced to 2 or fewer segments the burst is distance 5. Both damage lines carry `area-damage`.
- The row schema is exactly the spec's: `{ name, descriptionHash, rangeFeet, burst: [{ feet, whenSegmentsAtMost? }], save: { type, dc }, damage: [{ formula, type, onlyTraits? }], options }`; whole-or-nothing and hash-pinned (`descriptionHash` from `npc-prose-table.mjs`): a changed text disables the row.
- A troop is one creature (#2530): the centre, range and targets use the troop's combatant; `troopSegments(actor)` (`troop-segments.mjs:424`) only decides the burst size (null segments = the larger burst).
- A second damage line applies only to a target whose live `system.traits.value` (an **Array**; live and compendium shape alike) includes one of the line's `onlyTraits`. Each line's damage is halved/doubled by the save as basic.
- Rows are written **only** for texts the audit marks fully covered; an ability with a condition on failure, a rider, or a second line not limited by a trait stays "not covered" in the audit with a reason. Abilities with a condition on failure belong to the existing non-basic burst family.
- `dungeon-combat.mjs` is frozen (#2388): only the four one-line wiring points of the #2846 pattern (import, table load, vocabulary entry, execute dispatch) and one `*_CORE` const; no logic. Run the source-pin tests after the edit. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| actor traits | `system.traits.value` an Array of slugs (`troop`, `undead`) | same | #2846 / troop-segments.mjs:42 |
| troop thresholds | derived `system.attributes.hp.thresholds` Array; `troopSegments(actor)` returns 4, 3 or 2 or null | pack Orc Skullcrushers (`troop`, thresholds in the Troop Defenses text) | troop-segments.mjs:401-430 |
| ability item | `type: "action"`, `system.description.value` HTML with `@Damage[3d6[bludgeoning]]`, `@Check[reflex|dc:22|basic]`, and the burst phrase | the pack text, read at implementation | pack scan |
| area candidates | `computeConePlacements`-style placement for cones (`npc-area-degree-execute.mjs`); for a burst the centre is a creature or point within range, chosen to catch the most foes and no ally | n/a | #1063 `executePointAreaSave` (dungeon-combat.mjs:9515), `creaturesInShapeAt` |

## Review Focus

- A 10-foot burst at 3 or more segments and 5 feet at 2 or fewer (and at an unreadable segment count, the larger).
- The undead target takes 3d6 plus 1d6 and a living target only 3d6, each halved on a success, doubled on a critical failure, none on a critical success.
- The `area-damage` option reaches `applyDamage` for each line (a swarm with area-damage weakness takes it).
- A burst centred where it catches an ally is not offered; no centre within range catching a foe means no candidate.
- A changed text disables the row; the audit marks an ability with a failure condition "not covered".
- The troop acts as one creature: the offered candidate and the executed burst use the troop's combatant, not a segment actor.

## File Structure

- Create `data/npc-basic-burst-saves.json`, `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `tools/audit-basic-burst-saves.mjs`, `tests/npc-basic-burst.test.mjs`, `tests/npc-basic-burst-execute.test.mjs`, `tests/audit-basic-burst-saves.test.mjs`, a fixture `tests/fixtures/npc-basic-burst-slice.json` (pack slice, like `npc-area-degree-slice.json`).
- Modify `scripts/dungeon-combat.mjs` (the four one-line points and one `BASIC_BURST_CORE` const), `tools/generate-architecture-graph.mjs` GROUPS, `docs/architecture.md`.

---

### Task 1: The audit tool and the first-batch decision

**Files:** Create `tools/audit-basic-burst-saves.mjs`, `tests/audit-basic-burst-saves.test.mjs`, `tests/fixtures/npc-basic-burst-slice.json`.

**Interfaces:**
- Produces: `parseBurstAbility(html): { rangeFeet, burstFeet, save: {type, dc}, damage: [{formula, type, onlyUndead?}], segmentShrink: {feet, whenSegmentsAtMost}|null, rest: string } | null` and `classify(parsed): { covered: boolean, reason: string|null }` (not covered for any text remaining after removing the matched phrases that mentions a condition, a rider, or a second damage line with no trait limit); a CLI that lists every NPC action in `~/pf2e-data/packs/pf2e` matching a "burst ... within N feet ... basic ... save ... damage" shape with name, parsed fields and the verdict, as a table and as JSON.

- [ ] **Step 1: Write the failing tests** (the fixture slice holds the real pack JSON of Sacred Salvo, one plain burst, one segment-shrink burst, and one with a failure condition): Sacred Salvo parses to range 50, burst 10 shrinking to 5 at 2 segments, Reflex DC 22, lines `3d6 bludgeoning` and `1d6 vitality` limited to undead, covered; the plain burst is covered; the condition-on-failure ability is `covered: false` with a reason naming the condition; text that no longer matches returns null.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/audit-basic-burst-saves.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the parser and classifier as pure exported functions and the CLI; run it against `~/pf2e-data/packs/pf2e` and **record the table of the ~70 abilities and the covered/not-covered verdicts in the PR body**. Choose the first batch: Sacred Salvo plus up to four covered abilities (two plain, two segment-shrink), named in the PR body.
- [ ] **Step 4: Run to verify pass:** the same file. Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3481): audit the basic-save burst abilities"`.

### Task 2: The family: table, module, wiring, rows

**Files:** Create `data/npc-basic-burst-saves.json`, `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `tests/npc-basic-burst.test.mjs`, `tests/npc-basic-burst-execute.test.mjs`; Modify `scripts/dungeon-combat.mjs`.

**Interfaces:**
- Produces (npc-basic-burst.mjs): `BASIC_BURST_FAMILY = "basicBurst"`; `validateBasicBurstTable(raw)` (`{ entries, problems }`, a bad or duplicate row dropped); `loadBasicBurstTable()`, `getBasicBurstTable()`, `setBasicBurstTable(entries)`; `basicBurstEntryFor(item, table = getBasicBurstTable())` (name + hash); `burstFeetFor(row, segments): number` (the smallest `feet` whose `whenSegmentsAtMost` is >= `segments`; the unconditional entry otherwise); `damageLinesFor(row, targetActor): Array<{formula, type}>` (lines whose `onlyTraits` is absent or intersects the target's traits Array).
- Produces (npc-basic-burst-execute.mjs): `basicBurstEntries(combat, combatant, item, entry, actionsRemaining, core): Promise<Candidate[]>` (at most one: the centre within `rangeFeet` catching the most foes and no ally, using `core`'s area helpers as `executePointAreaSave` does); `executeBasicBurst(combat, combatant, item, candidate, core): Promise<{ performed, text?, gmNote? }>` (re-resolves live, rolls each damage line once per ability, each target rolls its own save through `core.rollSave`, applies per-target `damageLinesFor` through `core.applyBasicSaveDamage` with `{ rollOptions: ["area-damage"] }`).

- [ ] **Step 1: Write the failing tests** (live-shaped Orc Skullcrushers troop actor: `type: "npc"`, `system.traits.value` an Array with `troop`, derived thresholds as `troopSegments` reads them; targets: an undead NPC and a living NPC with Array traits): `burstFeetFor` is 10 at 3 or 4 segments and 5 at 2; the undead target gets both lines, the living only 3d6; a success halves and a critical failure doubles each line, a critical success none; the applier receives `rollOptions: ["area-damage"]` for each line; no centre within 50 ft catching a foe and no ally returns no entry; a centre that would catch an ally is skipped for the next best; the troop's own combatant (not a segment actor) is the caster; a changed hash matches no row; an unsupported table row (a `burst` with no unconditional entry) is dropped with a problem.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/npc-basic-burst.test.mjs tests/npc-basic-burst-execute.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** both modules after reading `npc-area-degree.mjs` and `npc-area-degree-execute.mjs` (copy the shape: table loader, entry lookup, `core` bag) and the point-area helpers (`creaturesInShapeAt`, the area-spell candidates in `agent-candidates.mjs` for choosing a centre scored against allies). Add the four one-line wiring points to `dungeon-combat.mjs` exactly as #2846's (lines ~634-635 imports, ~5008 load, ~5257 vocabulary entry, ~13007 dispatch) plus `const BASIC_BURST_CORE = Object.freeze({ ... })` beside `AREA_DEGREE_CORE` listing existing function names only. Write the rows from Task 1's batch into `data/npc-basic-burst-saves.json` with hashes computed from the pack text (never typed from memory): Sacred Salvo first; the `note` states the audit tool and that a changed text disables a row.
- [ ] **Step 4: Run to verify pass:** the two new test files, the existing `tests/npc-area-degree*.test.mjs`, the source-pin tests that `readFileSync` `dungeon-combat.mjs` (keep pinned lines verbatim) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3481): the basic-save burst family and Sacred Salvo"`.

### Task 3: Docs and the live check

**Files:** Modify `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

- [ ] **Step 1:** `update-architecture-docs`: `npc-basic-burst.mjs` and `npc-basic-burst-execute.mjs` imported by `dungeon-combat.mjs`; the audit tool; GROUPS and prose; no Mermaid edit.
- [ ] **Step 2: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** an Orc Skullcrushers troop at full strength against an undead and a living party creature: Sacred Salvo bursts 10 ft centred within 50 ft, the undead takes the extra 1d6 vitality; reduce the troop to 2 segments and the burst is 5 ft.
- [ ] **Step 3: Commit** `git commit -m "docs(#3481): architecture note for the basic-save burst family"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 2); the ticket goes to `verification`. The remaining covered rows follow as data-only PRs; File requests to the reporter after the audit, only when the dispatcher says.

## Self-review

- Spec coverage: the reviewed family and schema (Task 2); the pure module with `burstFeetFor` and `damageLinesFor` (Task 2); the executor with the `area-damage` option (Task 2); the audit tool first, rows only for fully covered texts, first batch chosen from its output (Task 1); a troop is one creature (Task 2 tests); abilities with failure conditions or untrait-limited second lines left out and reported (Task 1); the five spec tests (Tasks 1-2).
- Left to code reads at implementation: the exact area-candidate helpers for choosing a burst centre with an ally check, and the contents of the `BASIC_BURST_CORE` bag (every name must already exist in `dungeon-combat.mjs`).
- Types: `parseBurstAbility`, `classify`, `validateBasicBurstTable`, `basicBurstEntryFor`, `burstFeetFor`, `damageLinesFor`, `basicBurstEntries`, `executeBasicBurst`, `BASIC_BURST_FAMILY` are named the same in every task.
