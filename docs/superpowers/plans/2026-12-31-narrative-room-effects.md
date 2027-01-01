# Narrative Room Effects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A narrative room's customization can name one effect from a closed list (`treasure`, `friendly_aid`, `ready_foraging`, `exhaustion`); when it does, that effect replaces the Journey Spread effect for the room. The model never mutates game state: trusted code validates the key and `applyRoomEffect` applies it (#615).

**Architecture:** A new import-free leaf `scripts/narrative-room-effects.mjs` holds the vocabulary and the validator. `applyNarrativeCustomization` (`dungeon-runner.mjs`) validates and stores the key on `room.narrative` (and on each choice option). `continueNarrativeRoom` / `chooseNarrativeOption` (`ui/dungeon-app.mjs`) read the key and pass it to `resolveCurrentRoom`, which passes it to `markRoomOutcome` as an override, so the history entry, the hidden-door reveal and `applyRoomEffect` all see the one key. The agent-service schema gains the enum (a pinned copy, because the container image holds only `tools/agent-service`).

**Tech Stack:** Vanilla ES modules, Vitest, the hosted agent service (Node, litellm tool schema).

**Spec:** `docs/superpowers/specs/2026-12-31-narrative-room-effects-design.md`

**Depends on:** nothing unmerged. Milestone 1.1 (the hold is lifted, v1.0.0 is published).

**Deployment impact:** `scripts/` and `tools/agent-service/` change. The release job assigns a version; the agent-service container needs a rebuild and restart to serve the new schema. The reviewer requests an `ops` ticket from the reporter after the merge (restart rule); until the restart the old service returns no `effect` and every room keeps the spread's effect, which is the safe fallback.

**Architecture impact:** new leaf `scripts/narrative-room-effects.mjs`, imported by `dungeon-runner.mjs` and `ui/dungeon-app.mjs`. Task 3 refreshes `docs/architecture.md` prose and the `GROUPS` list in `tools/generate-architecture-graph.mjs` through the `update-architecture-docs` skill; the Mermaid block is generated and never hand-edited.

## Global Constraints

- Do not edit `module.json` / `modules/art/module.json` (#2386). `scripts/dungeon-combat.mjs` is frozen; not touched.
- Vocabulary, exactly: rewards `treasure`, `friendly_aid`, `ready_foraging`; cost `exhaustion`. Every key is one `applyRoomEffect` already applies (`ui/dungeon-app.mjs` ~381); no new game rule. `lost_gear`, `reduced_travel_time`, `extra_travel_time`, `restless_night` are NOT in the vocabulary.
- Per archetype: `ally` takes `friendly_aid` only; `choice` takes one reward key on one option and `exhaustion` on the other; `lore` and `goal` take none.
- An invalid, missing or wrong-archetype directive is not an error: it is dropped and the room keeps the spread's effect exactly as today.
- The room's own effect REPLACES the spread's (owner, 2026-12-31): one effect per room, never both. Players see the option `label` and `consequence` only; the effect is announced by the notification `applyRoomEffect` already posts.
- The duplicate-resolve guard (#152) is untouched: a second resolve of the same room applies nothing.
- The agent-service result is untrusted: it is validated in module code, never applied as sent.
- Live Foundry reads and writes belong to the ops-verifier (zz scratch scope), never the worker.
- Local tests: targeted only, `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`, plus the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`).

## Live data shape

| Field | Live shape | How checked | Fixture |
|---|---|---|---|
| `room.narrative` | object in run state: `archetype` (`lore`/`ally`/`choice`/`goal`), `name`, `summary`, `playerDescription`, `revealText`, `npcName`, `npcHook`, `options` (null or an array of two `{ label, consequence }`), `suggestedObjective`, `customization: { status }` | `ensureNarrativeState` and `applyNarrativeCustomization` in `dungeon-runner.mjs` (~1400-1550) | the run-state fixture of `tests/dungeon-runner.test.mjs` plus one room with a customized narrative |
| History entry | `{ roomId, kind, outcome, resolvedAt, effectKey }`, appended once per room by `markRoomOutcome` | `markRoomOutcome` ~387 | a state with and without an entry |
| Effect key | a plain string: `applyRoomEffect`'s switch cases | `ui/dungeon-app.mjs` 381-470 | each of the four keys |
| Agent-service result | JSON from the tool call: the `narrative` schema's properties, any of them possibly absent or of the wrong type | `generateWithLiteLLM` | a result with a bad enum value and one with `effect: 7` |

## Review Focus

- **A hallucinated or wrong-typed `effect`** (an unknown string, a number, `lost_gear`, an array) changes nothing: the room keeps the spread's effect.
- **A choice whose two options both carry a reward, both `exhaustion`, or only one key** keeps no option effects at all (both dropped), never a half-applied pair.
- **A directive on a `lore` or `goal` room** is dropped.
- **Double resolve** (two clicks on Continue) applies the room's effect once.
- **A spread that would have revealed a hidden door** (`reduced_travel_time`) on a room whose own effect replaces it reveals nothing and unseals nothing, and the history records the key actually applied.

---

## File Structure

- Create `scripts/narrative-room-effects.mjs` (leaf, no imports) and `tests/narrative-room-effects.test.mjs`.
- Modify `scripts/dungeon-runner.mjs` (`applyNarrativeCustomization`, `markRoomOutcome`) with `tests/dungeon-runner.test.mjs`.
- Modify `scripts/ui/dungeon-app.mjs` (`resolveCurrentRoom`, `continueNarrativeRoom`, `chooseNarrativeOption`) and the test file that covers them (`grep -ln "continueNarrativeRoom\|chooseNarrativeOption\|resolveCurrentRoom" tests/*.test.mjs`).
- Modify `tools/agent-service/customization-generator.mjs` with `tests/agent-service-customization-generator.test.mjs`.
- Docs: `docs/architecture.md`, `tools/generate-architecture-graph.mjs` `GROUPS`.

### Task 1: The leaf, persistence and the runner override

**Files:** Create `scripts/narrative-room-effects.mjs`, `tests/narrative-room-effects.test.mjs`; Modify `scripts/dungeon-runner.mjs`, `tests/dungeon-runner.test.mjs`.

**Interfaces:**
- Produces in the leaf: `NARRATIVE_REWARD_EFFECTS = ["treasure", "friendly_aid", "ready_foraging"]`, `NARRATIVE_COST_EFFECTS = ["exhaustion"]`, `NARRATIVE_EFFECT_KEYS` (all four), `isNarrativeEffectKey(key): boolean`.
- `validateNarrativeEffects(archetype: string, { effect?: unknown, options?: unknown }): { effect: string | null, options: Array<{ label, consequence, effect?: string }> | null }`: `ally`: `effect` kept only when it is `"friendly_aid"`; `choice`: `options` kept with each `effect` only when there are exactly two options and exactly one has a reward key and the other a cost key, otherwise every option's `effect` is removed (label and consequence are untouched); any other archetype: `effect` null and option effects removed; unknown or non-string values are dropped. Pure, never throws.
- `applyNarrativeCustomization(sceneId, roomId, { ..., effect, options })`: runs the validator on the incoming values and stores `narrative.effect` (string or null) and the validated `options`; a customization with no `effect` leaves `narrative.effect` null. Existing fields and the #167 wholesale-`options` rule are unchanged.
- `markRoomOutcome({ sceneId, succeeded }, { ..., effectOverride = null })`: when `effectOverride` is a vocabulary key, the room has `room.narrative` and `succeeded` is true, `effectKey` is the override, `revealTravelTimeEffect` is skipped (no reveal), and the history entry records the override; in every other case the code path is today's.

- [ ] **Step 1: Write the failing tests:** leaf: the four keys and their reward/cost split are exact; `isNarrativeEffectKey` is false for `lost_gear`, `reduced_travel_time`, `extra_travel_time`, `restless_night`, `""`, `7`, `null`; `validateNarrativeEffects("ally", { effect: "friendly_aid" })` keeps it and `effect: "treasure"` is dropped; `"choice"` with `[treasure, exhaustion]` and `[exhaustion, ready_foraging]` keeps both effects, with `[treasure, friendly_aid]`, `[exhaustion, exhaustion]`, one key missing, three options, a non-array, or an unknown key on one option removes every option effect and keeps labels; `"lore"` and `"goal"` drop both; no input is mutated. Runner: `applyNarrativeCustomization` on an ally room stores `narrative.effect` `"friendly_aid"`, on a lore room with `effect: "treasure"` stores null, on a choice room stores the validated options; a customization without `effect` leaves `effect` null and the other fields as before. `markRoomOutcome` with `effectOverride: "exhaustion"` on a narrative room returns that `effectKey`, records it in history, and a hidden-edge state that the spread's `reduced_travel_time` would have revealed is unchanged; with an unknown override, on a non-narrative room, or `succeeded: false` the result equals the no-override call; a second call on the same room returns `effectKey: null` (#152).
- [ ] **Step 2:** `npx vitest run tests/narrative-room-effects.test.mjs tests/dungeon-runner.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the `applyNarrativeCustomization` change and the `markRoomOutcome` option at the named signatures (the override replaces the value `resolveRoomOutcome` would give; `revealTravelTimeEffect` is then not called).
- [ ] **Step 4:** Run the Step 2 command plus `tests/dungeon-customization-fulfillment.test.mjs`, `tests/narrative-mechanics.test.mjs` and the scan guards. Expected: PASS. **Commit.**

### Task 2: Apply the room's own effect

**Files:** Modify `scripts/ui/dungeon-app.mjs`; Test the existing file(s) for `continueNarrativeRoom`/`chooseNarrativeOption` (find with the grep in File Structure) or a new `tests/narrative-room-effect-resolve.test.mjs`.

**Interfaces:**
- Consumes Task 1's `isNarrativeEffectKey` and `markRoomOutcome` option.
- `resolveCurrentRoom(succeeded, { scene, effectOverride = null })` passes `effectOverride` to `markRoomOutcome`; everything after (`applyRoomEffect(effectKey, ...)`, the clock advance) is unchanged.
- `continueNarrativeRoom(sceneId, objective)` passes `room.narrative.effect` (when it is a vocabulary key) as the override; `chooseNarrativeOption(sceneId, optionIndex)` passes `room.narrative.options[optionIndex].effect`. No override for a room with no stored key.

- [ ] **Step 1: Write the failing tests** (the module's own doubles for `markRoomOutcome` and `applyRoomEffect` as the existing tests use): an ally room with `effect: "friendly_aid"` resolves through `continueNarrativeRoom` with `friendly_aid` applied once and the spread's key never applied; a choice room picking option 0 (`treasure`) applies `treasure`, picking option 1 (`exhaustion`) applies `exhaustion`, and the objective is still set from the picked option's `consequence`; a narrative room with no stored key applies the spread's key exactly as before; a stored key that is not in the vocabulary (a hand-edited state) is ignored; a double click applies once.
- [ ] **Step 2:** Run the new or changed test file. Expected: FAIL.
- [ ] **Step 3: Implement** the three signatures above in `ui/dungeon-app.mjs`; no other caller of `resolveCurrentRoom` changes (the default is `null`).
- [ ] **Step 4:** Run the Step 2 file, `tests/dungeon-runner.test.mjs`, and the scan guards. Expected: PASS. **Commit.**

### Task 3: The agent-service schema, docs and gate

**Files:** Modify `tools/agent-service/customization-generator.mjs`, `tests/agent-service-customization-generator.test.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

**Interfaces:**
- The `narrative` schema gains `effect: { type: "string", enum: [the four keys] }` (top level, for `ally`) and `effect` with the same enum inside each `options` item (not in `required` at either place). The service imports nothing from `scripts/` (the image holds only `tools/agent-service`): the enum is a literal pinned by a test.
- The `narrative` tool description keeps the "flavor text" guidance and replaces "Never invent mechanics" with: only the listed effect keys may be chosen, as follows: `ally` sets `effect` to `friendly_aid`; `choice` gives exactly one option a reward key (`treasure`, `friendly_aid`, `ready_foraging`) and the other `exhaustion`; `lore` and `goal` set no effect. The other kinds' descriptions are unchanged.

- [ ] **Step 1: Write the failing tests:** the schema's `effect` enum (top level and in `options` items) equals `NARRATIVE_EFFECT_KEYS` imported from the leaf, in both directions; `effect` is not required anywhere; the `narrative` description names all four keys and does not name `lost_gear`, `reduced_travel_time` or `extra_travel_time`; the `trap`, `skill_challenge`, `puzzle` and `treasure` schemas and descriptions are deep-equal to today's; a request still posts one `customize` tool with `tool_choice` forced.
- [ ] **Step 2:** `npx vitest run tests/agent-service-customization-generator.test.mjs tests/agent-service-server.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the schema and description change in `customization-generator.mjs`.
- [ ] **Step 4: Architecture docs** through the `update-architecture-docs` skill: the new leaf, its two importers, and the pinned-copy relationship to `tools/agent-service/`, in `docs/architecture.md` prose and the `GROUPS` entry; never the generated graph block. Run `grep -ln "generate-architecture-graph" tests/*.test.mjs` and those tests.
- [ ] **Step 5:** Run the Step 2 files, Task 1 and 2 files and the whole-`scripts/` scan guards once. Expected: PASS. **Commit.**

## Gate

- Targeted tests and the scan guards green; a room without a stored effect behaves byte-for-byte as today.
- **Deployment impact:** the release job versions the merge; the agent-service container must be rebuilt and restarted to serve the new schema: after the merge the reviewer asks the reporter for the `ops` ticket (restart rule). Until then nothing breaks: no `effect` arrives and the spread's effect applies.
- **Architecture impact:** prose and `GROUPS` refreshed in the same PR (Task 3 Step 4).
- **Verifier (ops-verifier, zz scratch scope, `noRewards`, `holdAi`), after the restart:** (1) one request to the service's `/v1/flavor-customization` with kind `narrative`, archetype `ally` and one with `choice`: the result carries only vocabulary keys; (2) on a scratch dungeon with a customized ally room and choice room, resolve each: the room's own effect is applied once and announced, the spread's is not, and the history entry carries the applied key. A scratch run whose generator returned no `effect` is a gap for the dispatcher (the fallback is then the only thing checked).

## Self-review

- **Spec coverage:** vocabulary and leaf (Task 1); per-archetype rules and the drop-to-fallback validator (Task 1 tests); generator schema and tool description (Task 3); persistence next to the flavor fields (Task 1); replace-not-stack, history records the key used, #152 guard (Tasks 1 and 2); player-facing text unchanged, effect announced by `applyRoomEffect`'s notification (Task 2 uses it as is); tests first on the live run-state shape (Live data shape and every task).
- **Departures from the spec (sent to the specifier):** the override goes into `markRoomOutcome`, not only into `resolveCurrentRoom`'s `applyRoomEffect` call. The spread's `reduced_travel_time` or `extra_travel_time` mutates the hidden-edge graph inside `markRoomOutcome` before `resolveCurrentRoom` runs, so replacing only the applied key would reveal a door that is never unsealed; overriding inside `markRoomOutcome` also makes the history record the key used, as the spec requires. The consequence of "replace" is that such a room's spread reveal does not happen. The generator's enum is a pinned literal (the spec left this to the planner); validation lives in the module-side leaf, so the service result is never trusted.
- **Type consistency:** `NARRATIVE_EFFECT_KEYS`, `isNarrativeEffectKey`, `validateNarrativeEffects` (Task 1) are what Tasks 2 and 3 use; `effectOverride` is the one option name in `markRoomOutcome` and `resolveCurrentRoom`; `narrative.effect` and `options[i].effect` are the stored names.
- **Risk:** a model that always picks the same reward makes choice rooms predictable; the validator only enforces one reward plus one cost, by the spec.
