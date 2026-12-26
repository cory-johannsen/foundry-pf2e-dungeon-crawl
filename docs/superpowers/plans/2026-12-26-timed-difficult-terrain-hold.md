# Basic-Burst Timed Difficult Terrain and Hold (Take Root) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A reviewed basic-burst row can create a timed difficult-terrain Region at the burst centre (`zone`) and hold a creature that fails its save in it as Immobilized until it Escapes or the Region ends (`hold`); Lomori Sprout's Take Root is the first row.

**Architecture:** Two optional row fields, validated in `scripts/npc-basic-burst.mjs` and run by `scripts/npc-basic-burst-execute.mjs` through injected core deps (`createZone`, `markHeld`), reusing `createZone` (`prose-zones.mjs`) and the Solidify Mist marker `SOLIDIFY_MARKER` (`area-move.mjs`); release is the existing `deleteRegion` hook, and the Escape candidate's wording takes a `subject` from the marker.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-timed-difficult-terrain-hold-design.md` (Refs #3718, #3094, #1104, #984, #3647, #3649).

**Depends on:** the basic-burst family on `main` (#3647 to #3653 have merged; confirm with `git log origin/main -- scripts/npc-basic-burst.mjs` before starting). Shares the validator, executor and `BASIC_BURST_CORE` line with any open basic-burst PR, so rebase on `main`.

## Global Constraints

- **`zone`** on a row: `{ difficult: true, durationSeconds: 60 }`, exactly those keys; `durationSeconds` a positive integer. Created BEFORE the saves, burst-shaped at the burst centre (`shape` from the row's burst, `distanceFeet` the burst radius), through the injected `core.createZone(item, spec)` (no combat-core import). Terrain params mean plain difficult terrain for every movement mode (the exact shape is Task 1's finding).
- **Zone failure:** if the zone cannot be created, nothing is spent, no save is rolled, and the GM gets the Solidify Mist style whisper ("... the difficult-terrain zone could not be created, so the action was not spent; resolve it by hand").
- **`hold`** is a rider (in the #3649 `riders` vocabulary, on `fail` and `criticalFailure`): `{ hold: { condition: "immobilized", escapeDC: <integer>, subject: <string> } }`, valid only on a row that has `zone`. A creature that really gains Immobilized (the applier's text names it; not negated, not already held) gets the marker `{ zoneRegionId, escapeDC, sourceId, endsWhen: ["escape","zoneEnds"], subject }` on its token under `SOLIDIFY_MARKER`. A creature already Immobilized by something else gets no marker, so this effect cannot free it.
- **Release:** the existing `deleteRegion` hook frees every creature held by the Region ("automatically Escape"); the Escape candidate rolls against the marker's DC and its wording uses the marker's `subject` ("the roots"), defaulting to "the mist" so Solidify Mist reads exactly as today.
- **Take Root row** (from the pack text, hash-pinned with `descriptionHash` computed by a throwaway script, never typed): `rangeFeet 60`, burst 5 ft, Reflex DC 20 basic, 4d4 bludgeoning with `area-damage`, `zone { difficult: true, durationSeconds: 60 }`, `hold` (escapeDC 20, subject "the roots") on failure and critical failure, `gmNote` keeps "plants itself" and the on-the-ground requirement. Changed pack text keeps it a GM card.
- **Left out:** Lomori Sprout's other abilities; a hold from any source other than a zone; #3094 (Cleansing Earth) stays its own ticket.
- `dungeon-combat.mjs` gets no logic (frozen, #2388); the `BASIC_BURST_CORE` line gains the two new deps only. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| terrain behavior | `system` of a Terrain behavior: `{ kind, difficult: number, levels?: { <mode>: number }, appliesToModes?, ... }` | n/a | terrain.mjs:60-89, prose-zones.mjs buildZoneRegionData |
| zone region | `createZone` returns `{ regionId }`; flag `zone.expiresAtWorldTime` | n/a | prose-zones.mjs:163 |
| hold marker | token flag `solidifyMistHold`: `{ zoneRegionId, escapeDC, sourceId, endsWhen }` | n/a | area-move.mjs:607 |
| Take Root | pack item `rage-of-elements-bestiary/lomori-sprout.json` (Take Root, 2 actions, `area-damage`) | same | Task 1 |
| rider text | the applier's returned string names applied conditions comma-joined | n/a | area-move.mjs:~660 (`String(applied).split(", ")`) |

## Review Focus

- A burst creates exactly one Region with the 1-minute expiry and difficult terrain for land (and the other modes).
- A failed or critically failed save gives Immobilized plus the marker bound to the Region; a success gives neither.
- A creature already Immobilized by the mist keeps its marker and gets none.
- Removing the Region frees the held creature; the DC 20 Escape roll also frees it; the Escape wording says "the roots", and Solidify Mist still says "the mist".
- A zone-creation failure spends nothing, rolls nothing and whispers; changed Take Root text keeps it a GM card; a `hold` on a row with no `zone` is a validator problem.

## File Structure

- Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, `scripts/burst-riders.mjs` (the `hold` kind), `scripts/area-move.mjs` (Escape `subject` from the marker), `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, the `BASIC_BURST_CORE` line in `scripts/dungeon-combat.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.
- Tests: extend the `npc-basic-burst*` tests, `burst-riders` tests and the area-move tests; add `tests/npc-basic-burst-zone.test.mjs`.

---

### Task 1: Confirm the terrain shape and the real Take Root item

**Files:** none (read-only; results go in the PR body and the Live data shape table).

- [ ] **Step 1: Read** `scripts/terrain.mjs`, `terrain-modes.mjs` (`zone.levels`, `difficultExtra`) and `prose-zones.mjs` `buildZoneRegionData`: record the exact `terrain` object that means plain difficult terrain for every mode (the existing difficult-terrain rows' params, e.g. Solidify Mist's `zone`, are the precedent; `difficult: 1` and/or `levels: { land: 1, climb: 1, ... }`), and whether a mode with `difficult: false` in `MODE_RULES` (fly, swim, burrow) is meant to be affected. Read Take Root's text in the pack and compute its `descriptionHash` with a throwaway script.
- [ ] **Step 2: Live check (ops-verifier, read-only):** a scratch Region built from that terrain object makes a land creature pay difficult terrain (`terrainAt` returns `difficulty 1`).

### Task 2: The `zone` field and its executor

**Files:** Modify `scripts/npc-basic-burst.mjs`, `scripts/npc-basic-burst-execute.mjs`, the `BASIC_BURST_CORE` line; Test `tests/npc-basic-burst-zone.test.mjs`.

**Interfaces:**
- Produces: row field `zone: { difficult: true, durationSeconds }`; `zoneProblems(zone, where)`; core dep `createZone(item, spec): Promise<{ regionId }>` (throws); the executor returns the region id to the rider step.

- [ ] **Step 1: Write the failing tests** (the real Take Root item on an unlinked Lomori Sprout; Regions as the scene returns them): a burst creates one Region with a 60 s expiry and the Task 1 terrain; a zone failure rolls no save, deals no damage, spends nothing and whispers; a row without `zone` behaves exactly as today; the validator rejects unknown zone keys, a non-positive duration and `zone` without `difficult`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/npc-basic-burst-zone.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the validator branch and the executor step (before the saves, after the no-victims no-op check); add `createZone` to `BASIC_BURST_CORE` as a one-line call-through to the existing zone helper.
- [ ] **Step 4: Run to verify pass.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3718): basic-burst timed difficult-terrain zone"`.

### Task 3: The `hold` rider, release and the Take Root row

**Files:** Modify `scripts/burst-riders.mjs`, `scripts/npc-basic-burst-execute.mjs`, `scripts/area-move.mjs`, `data/npc-basic-burst-saves.json`, `tools/audit-basic-burst-saves.mjs`, the `BASIC_BURST_CORE` line; Test the rider, executor, area-move and `tests/npc-basic-burst-zone.test.mjs`.

**Interfaces:**
- Consumes: Task 2's region id.
- Produces: rider kind `hold`; core dep `markHeld(victim, marker)`; `escapeMistCandidates` / `executeEscapeMist` wording from `marker.subject` (default "the mist").

- [ ] **Step 1: Write the failing tests:** a failed or critical failure gives Immobilized plus the marker bound to the Region id with `endsWhen ["escape","zoneEnds"]`; a success gives neither; a creature already Immobilized gets no marker and keeps the mist's; a throwing `markHeld` whispers the GM and leaves Immobilized; deleting the Region frees the held creature (`freeTokensOfZone`); a DC 20 Escape success frees it with "Escapes the roots"; Solidify Mist's wording is unchanged; `hold` without `zone` is a validator problem; the Take Root row validates, its hash matches the real pack text, changed text disables it; the audit tool marks Take Root fully covered.
- [ ] **Step 2: Run to verify failure:** the same files. Expected: FAIL.
- [ ] **Step 3: Implement** the `hold` kind (validator and rider split so the degree applier is untouched), the `markHeld` call-through, the `subject` wording and the Take Root row with the computed hash.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/combat-module-cycles.test.mjs`, `tests/npc-basic-burst*.test.mjs`, the source-pin tests that `readFileSync` `dungeon-combat.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the basic-burst paragraph (`zone`, `hold`) and `GROUPS` if an import changed; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Lomori Sprout on the ground uses Take Root against two scratch creatures: one Region with a 1-minute expiry; the failing creature is Immobilized with the marker; the successful one is not; the AI's held creature offers "Escape the roots"; advancing the world clock 60 s removes the Region and frees the held creature.
- [ ] **Step 7: Commit** `git commit -m "feat(#3718): basic-burst hold rider and Take Root"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: `zone` with the zone-failure rule (Task 2); `hold` with the already-Immobilized rule (Task 3); release by the existing hook and Escape wording (Task 3); the Take Root row hash-pinned (Task 3); the terrain shape confirmed first (Task 1); #3094 and other Sprout abilities left out; the six spec tests (Tasks 2-3).
- Found beyond the spec: the basic-burst features of #3647 to #3653 have merged, so this builds on a validated rider vocabulary; Escape's `subject` option already exists in `executeEscapeMist`, so only the candidate's name and summary need the marker's subject.
- Left to code reads at implementation: Task 1's exact terrain object, how `escapeMistCandidates` text becomes subject-aware without changing the mist's wording, and the `BASIC_BURST_CORE` line's current shape.
- Types: `zone`, `hold`, `zoneProblems`, `createZone`, `markHeld`, `subject` are named the same in every task.
