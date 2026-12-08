# Generate an Encounter from a Journal Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM-only "Generate encounter" journal header control sends the entry text to a new agent-service route that suggests generator parameters (traits, excluded traits, environments, boss, difficulty hint, each with a one-line reason); the existing Generate Encounter builder opens pre-filled so the GM edits and confirms. Nothing spawns until the GM presses Generate.

**Architecture:** (1) New agent-service route `POST /v1/encounter-suggestion` in `tools/agent-service/encounter-suggestion.mjs`, using the same LiteLLM tool-call path and tiers as `customization-generator.mjs` (tier `fast`; the existing 502-on-failure behavior). (2) New `scripts/journal-encounter.mjs` with a pure mapper (`mapSuggestion`) and the header control, registered in the `ai-history-journal-controls.mjs` style on `getHeaderControlsApplicationV2`. (3) `chooseEncounterForces`/`generateEncounter` accept a `prefill` option so the builder opens pre-filled with reasons shown.

**Tech Stack:** Node ESM (agent service), Foundry v14 ApplicationV2 / DialogV2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-journal-encounter-generation-design.md`

## Global Constraints

- Only the entry text is sent (page text for the viewed page, or all text pages joined for a whole entry), HTML stripped, truncated to 4000 characters; nothing else about the world.
- Route: protected (add `/v1/encounter-suggestion` to `PROTECTED_ROUTES` and dispatch in `server.mjs`); body `{ text: string }`; empty/non-string/over-limit-after-trim-to-zero gives 400; upstream failure gives 502 with `encounter-suggestion: generation failed: ...`, mirroring `handleFlavorCustomization`. Response: `{ traits: [{value, reason}], excludeTraits: [{value, reason}], environments: [{value, reason}], boss: { value: boolean, reason } | null, difficulty: { value, reason } | null }`.
- The service never names creatures and never sets loot (the tool schema has no such fields).
- Mapping (`mapSuggestion(response, { knownTraits, environments })`, pure, in `journal-encounter.mjs`): keep only traits found in `knownTraits` (case-insensitive, normalized to the known spelling), environments in `ENVIRONMENTS` from `scripts/environments.mjs`, difficulty one of `trivial|low|moderate|severe|extreme` (anything else dropped, not clamped to a neighbour), boss boolean; drop duplicates; a trait both included and excluded is dropped from both; return `{ prefill, reasons, dropped }` where `dropped` lists the discarded values for the notice.
- Pre-fill uses the dialog's existing fields: environments checkboxes, difficulty select, and force-1's trait include/exclude and boss flag (the builder confirms where each lives in `buildForcesDialogConfig`/`defaultForce`; if boss has no field in the dialog, drop boss and say so in the PR). Reasons render as a small hint list beside the dialog's header (`PF2EDC.JournalEncounter.*` strings). The builder's budget, party level and pinned-creature rules still decide the roster; the prefill is only initial form values.
- Failure paths (service unset, unreachable, 4xx/5xx, invalid or empty answer, empty/very short text under 20 characters): the builder opens unfilled and the GM sees a localized notice (dropped values listed when mapping dropped any). A re-press while a request is running is ignored.
- Control visible to the GM only, on any journal entry or page (any `JournalEntry` sheet); no job-board format required. The generated encounter is not linked back to the entry.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: new `scripts/journal-encounter.mjs` (imported by `scripts/module.mjs`) and a new route module under `tools/agent-service/`; Task 3 runs `update-architecture-docs` and refreshes `docs/architecture.md`. **Deployment impact:** a new route under `tools/agent-service/`: the container needs a rebuild and restart; the worker files an `ops` ticket (`ops` + `fast-track`, naming the PR, #1719 and the merged commit; `docker compose build agent-service && docker compose up -d agent-service` in `tools/agent-service/`; confirm with a 401 (not 404) from an unauthenticated `POST /v1/encounter-suggestion`), merges with explicit `--subject/--body` and only "Refs #1719", and moves #1719 to `verification` until the ops ticket is done and the owner has generated an encounter from a real entry. The module side deploys with the module.

## Review Focus

- A response containing an unknown trait, an unknown environment or an invalid difficulty drops only those values and lists them (Task 2 test).
- A trait in both include and exclude is dropped from both (Task 2 test).
- Service down, 502, invalid JSON and empty answer each open the builder unfilled with a notice and never spawn (Task 3 test).
- A very short or empty entry opens the builder unfilled with a notice without calling the service (Task 3 test).
- A second press during an in-flight request is ignored (Task 3 test).
- The route rejects a missing bearer token with 401 and an empty `text` with 400 (Task 1 test).

---

### Task 1: Agent-service route

**Files:**
- Create: `tools/agent-service/encounter-suggestion.mjs`, `tests/agent-service-encounter-suggestion.test.mjs`
- Modify: `tools/agent-service/server.mjs` (`PROTECTED_ROUTES`, dispatch, `handleEncounterSuggestion`), `tools/agent-service/README.md`

**Interfaces:**
- Produces: `suggestEncounter(text, { baseUrl, apiKey, timeoutMs, fetchImpl }): Promise<SuggestionResponse>` (LiteLLM chat-completions with a forced `suggest_encounter` tool call, model `fast`, same env vars and timeout default as `generateCustomization`; throws `encounter-suggestion: ...` on non-2xx, missing tool call or bad JSON); `handleEncounterSuggestion(body, res)` in `server.mjs`.

- [x] **Step 1: Write failing tests** (model on `tests/agent-service-server.test.mjs`): 401 without a bearer token; 400 for missing, non-string or whitespace-only `text`; 200 returns the stubbed `suggestEncounter` result; a throwing generator gives 502 with the message; `suggestEncounter` posts model `fast`, a single forced tool `suggest_encounter` whose schema has no creature or loot fields, and parses the tool-call arguments (stub `fetchImpl`); non-2xx, missing tool call and non-JSON arguments each throw.
- [x] **Step 2: Run** `npx vitest run tests/agent-service-encounter-suggestion.test.mjs tests/agent-service-server.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the module and route (copy the request/response handling pattern of `generateWithLiteLLM`; the system prompt tells the model to choose only creature traits, environments, a boss flag and a difficulty fitting the description, each with a one-line reason, and to omit anything the text does not support).
- [x] **Step 4: Run** the same command — Expected: PASS.
- [x] **Step 5: Commit** `git add tools tests && git commit -m "#1719: encounter suggestion route"`

### Task 2: Mapper and builder prefill

**Files:**
- Create: `scripts/journal-encounter.mjs` (mapper section), `tests/journal-encounter.test.mjs`
- Modify: `scripts/encounter-forces-dialog.mjs` (`chooseEncounterForces`/`buildForcesDialogConfig` accept `prefill`, show reasons), `scripts/encounter-generator.mjs` (`generateEncounter` accepts and forwards `prefill`), `lang/en.json`, `tests/encounter-forces-dialog.test.mjs` (pure helper cases)

**Interfaces:**
- Produces: `mapSuggestion(response, { knownTraits, environments }): { prefill: { traits: string[], excludeTraits: string[], environments: string[], boss: boolean | null, difficulty: string | null }, reasons: Array<{ field, value, reason }>, dropped: string[] }`; `stripHtml(html): string`; `truncateText(text, max = 4000): string`; the `prefill` option shape above on `chooseEncounterForces({..., prefill})` and `generateEncounter({..., prefill})` (ignored when `skipThemeDialog`).

- [ ] **Step 1: Write failing tests** per the Review Focus (unknown trait/environment/difficulty dropped and listed, include/exclude conflict, duplicates, case normalization, boss passthrough, empty response gives all-empty prefill, truncation at 4000 and HTML stripping), plus a pure test that the dialog's initial-value helper turns a `prefill` into the checked environments, selected difficulty and force-1 trait lists.
- [ ] **Step 2: Run** `npx vitest run tests/journal-encounter.test.mjs tests/encounter-forces-dialog.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the mapper and the dialog/generator prefill plumbing; the default (no prefill) behavior must be byte-identical (existing dialog tests unchanged).
- [ ] **Step 4: Run** the same command plus `npx vitest run tests/encounter-generator*.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git add scripts lang tests && git commit -m "#1719: suggestion mapper and builder prefill"`

### Task 3: Journal control, notices, docs

**Files:**
- Modify: `scripts/journal-encounter.mjs` (control + `generateFromJournal`), `scripts/module.mjs` (import + `safeRegister("registerJournalEncounterControl", ...)`), `lang/en.json` (`PF2EDC.JournalEncounter.*`: control label, too-short, unreachable, invalid, dropped-values, reasons header), `docs/architecture.md` (via `update-architecture-docs`), `module.json`
- Test: `tests/journal-encounter.test.mjs`

**Interfaces:**
- Consumes: Task 1's route, Task 2's `mapSuggestion`, `stripHtml`, `truncateText`, `generateEncounter({ prefill })`.
- Produces: `buildJournalEncounterControls({ document, isGM, deps }): Array<control>` (empty for non-GM; one `{ action: "pf2edc-journal-encounter", icon, label, onClick }` otherwise, deduplicated by `action` like the AI-history controls); `generateFromJournal(sheet, deps): Promise<void>` (reads the viewed page text or all text pages, short-circuits under 20 characters, POSTs `{ text }` to `${agentServiceUrl}/v1/encounter-suggestion` with the bearer key, maps, then calls `generateEncounter({ prefill })`; every failure path calls `generateEncounter()` unfilled after the notice; an in-flight guard ignores a second press); `registerJournalEncounterControl(Hooks, deps)` on `getHeaderControlsApplicationV2`.

- [ ] **Step 1: Write failing tests** with injected deps: control absent for a non-GM and present once for a GM across two renders; happy path calls `generateEncounter` with the mapped prefill; each failure path (url unset, fetch rejects, 502, invalid JSON, empty answer) opens unfilled with the right notice and spawns nothing; text under 20 characters skips the fetch; second press while pending is ignored; dropped values appear in the notice.
- [ ] **Step 2: Run** `npx vitest run tests/journal-encounter.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the control and registration, modelled on `registerJournalDownloadControls` in `scripts/ai-history-journal-controls.mjs`; read the agent-service URL and key with the same settings `postAgentLoopStatus`/`agent-service-client.mjs` use.
- [ ] **Step 4: Run** `npx vitest run` — Expected: PASS (full suite).
- [ ] **Step 5: Run the `update-architecture-docs` skill**, bump `module.json` (patch) after re-reading `origin/main`'s, then commit `git add -A scripts tests lang docs module.json && git commit -m "#1719: generate encounter from a journal entry"`

### Planner decisions (spec was silent)

- The route name is `/v1/encounter-suggestion`, tier `fast`, timeout from `LITELLM_TIMEOUT_MS`; truncation 4000 characters; minimum useful text 20 characters.
- A difficulty outside the five known tiers is dropped rather than clamped (the spec says "clamping the difficulty hint": here that means constraining to the known set; an unknown value never becomes a neighbouring tier).
- Boss is dropped (with a note in the PR) if the builder dialog has no boss field.
- A live check applies: after the ops ticket, the owner generates an encounter from a real job-board entry; #1719 sits at `verification` until then.
