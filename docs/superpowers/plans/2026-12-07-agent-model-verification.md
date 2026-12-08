# Agent Service Model Verification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** At agent-service startup verify each tier requests name (`fast`, `reasoning`) for configuration (level 1) and access (level 2), cache and log the verdict, expose it on `GET /v1/health` as `models`, and whisper a warning to the GM at world load when any tier is not ok. Warn-only: nothing is ever blocked.

**Architecture:** New `tools/agent-service/model-verify.mjs` with a pure verifier (`verifyModels(deps)`, injected config reader, env and probe) and a cached runner (`createModelVerifier(deps)` with single-flight re-check). `server.mjs` takes it as an injectable `modelVerifier` option, starts a check from `entrypoint.mjs` at boot, and extends the health route. The module side adds a once-per-world-load whisper and extends `postAgentLoopStatus`.

**Tech Stack:** Node ESM (agent service), Foundry module JS, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-agent-model-verification-design.md`

## Global Constraints

- Result shape: `{ [tier]: { status: "ok" | "degraded" | "misconfigured", detail: string, checkedAt: ISO string } }`; tiers verified: `fast` and `reasoning`, plus the model of a non-LiteLLM provider when `resolveProviderName()` is not `litellm` (keyed by that provider name). Inert `litellm-config.yaml` entries (`openrouter-fast`, `openrouter-reasoning`) are never checked.
- Level 1: the tier's `model_name` exists in `litellm-config.yaml` AND the env var named by its `api_key: os.environ/NAME` is set (via `readEnvOrDotenv`); else `misconfigured` with the missing name in `detail`. A tier removed from the config reports `misconfigured` on the next check.
- Level 2: one live call per tier through the real request path (the LiteLLM `/chat/completions` call as `providers/litellm.mjs` makes it, using `nodeFetch`), tiny prompt, `max_tokens: 1`, timeout 10000 ms; failure is `degraded` with the HTTP status or error message as `detail`; HTTP 429 gives `degraded` with detail beginning `rate limited, may recover`. `AGENT_VERIFY_LIVE=0` skips level 2 (level 1 only, `detail` says "live check skipped").
- If the check itself throws, the service stays up and reports every tier `degraded` with the error; a startup check never delays `listen()` (run it without awaiting) and never exits the process.
- `GET /v1/health` returns `{ ok: true, models }` (models is `null` until the first check finishes); `GET /v1/health?recheck=1` re-runs and awaits; concurrent re-checks share the running promise. The existing exact-URL match for `/v1/health` must keep working with the query string, and the route stays unauthenticated as today.
- Module: the whisper is GM-only, once per world load, only when `agentServiceUrl` is set, the service is reachable and at least one tier is not `ok`; text names each failing tier and reason and says combats fall back to the heuristic until fixed. Nothing is said when all ok, unconfigured or unreachable. `postAgentLoopStatus` adds one line per tier (and requests `?recheck=1`). Strings localized under `PF2EDC.Dungeon.Combat.AgentModel*` in `lang/en.json`.
- Patch bump `module.json` above `origin/main`'s at merge. Architecture impact: new `tools/agent-service/model-verify.mjs` (imported by `server.mjs`/`entrypoint.mjs`); Task 3 runs `update-architecture-docs` and refreshes `docs/architecture.md`. **Deployment impact:** changes under `tools/agent-service/`: the agent-service container needs a rebuild and restart; the worker files an `ops` ticket after merge (kind `ops`, `fast-track`, naming the PR, #1656 and the merged commit, `docker compose build agent-service && docker compose up -d agent-service` in `tools/agent-service/`, confirm with `GET /v1/health` returning `models`), merges with explicit `--subject/--body` and "Refs #1656" only, and moves #1656 to `verification` until the ops ticket is done and the owner sees no warning (or the real reason) at world load. The module side deploys with the module.

## Review Focus

- A missing API key env var reports `misconfigured` naming the variable, without making a network call (Task 1 test).
- A 429 is `degraded` with "rate limited, may recover", not `misconfigured` (Task 1 test).
- A probe that hangs times out at 10 s instead of delaying startup or the health route (Task 1 test with a never-resolving probe and fake timers).
- A second `?recheck=1` while one runs shares its result and issues one probe per tier (Task 2 test).
- The module says nothing when the service is unreachable or unconfigured, and whispers once, not on every refresh (Task 3 test).

---

### Task 1: Pure verifier

**Files:**
- Create: `tools/agent-service/model-verify.mjs`, `tests/agent-service-model-verify.test.mjs`

**Interfaces:**
- Produces: `readTierConfig(yamlText): Map<tierName, { apiKeyEnv: string | null }>` (reads only `model_name` and `litellm_params.api_key: os.environ/NAME` of `model_list`; use the YAML parser the agent service already depends on if one exists, otherwise a small line parser limited to this file's shape); `verifyModels({ tiers, config, env, probe, now, liveEnabled, timeoutMs }): Promise<Result>` where `probe(tier, { signal }): Promise<{ ok: boolean, status?: number, error?: string }>` and `env(name): string | undefined`.

- [x] **Step 1: Write failing tests** (injected config/env/probe): all ok; tier absent from config -> misconfigured; key env unset -> misconfigured naming it and the probe is NOT called; probe `{ok:false,status:429}` -> degraded, detail starts "rate limited, may recover"; `{ok:false,status:401}` -> degraded with "401"; probe rejects -> degraded with the message; never-resolving probe -> degraded "timed out" after `timeoutMs` (fake timers); `liveEnabled:false` -> no probe call, status ok with "live check skipped"; `checkedAt` equals `now()`.
- [x] **Step 2: Run** `npx vitest run tests/agent-service-model-verify.test.mjs` — Expected: FAIL.
- [x] **Step 3: Implement** the two functions in `model-verify.mjs`; the default `probe` factory `createLitellmProbe({ baseUrl, apiKey, fetchImpl })` posts `{ model: tier, messages: [{role:"user",content:"ping"}], max_tokens: 1 }` to `${baseUrl}/chat/completions` exactly as `providers/litellm.mjs` builds its request (same env vars `LITELLM_BASE_URL`, `LITELLM_API_KEY`); for a non-litellm provider, read how that provider module reaches its model and probe it the same way (one tiny request, same timeout), recording the choice in a comment.
- [x] **Step 4: Run** the test — Expected: PASS.
- [x] **Step 5: Commit** `git add tools/agent-service/model-verify.mjs tests/agent-service-model-verify.test.mjs && git commit -m "#1656: agent model verifier"`

### Task 2: Cached runner, health route, startup

**Files:**
- Modify: `tools/agent-service/model-verify.mjs`, `tools/agent-service/server.mjs` (`createServer` gains `modelVerifier` option; the health route), `tools/agent-service/entrypoint.mjs`, `tools/agent-service/README.md` (health `models`, `AGENT_VERIFY_LIVE`), `tests/agent-service-server.test.mjs`, `tests/agent-service-model-verify.test.mjs`

**Interfaces:**
- Consumes: Task 1's `verifyModels`.
- Produces: `createModelVerifier({ run }): { get(): Result | null, check({ force }): Promise<Result> }` (single-flight; `check()` without `force` returns the cache when present); `createServer({ apiKey, ..., modelVerifier })` where an omitted verifier behaves as `{ get: () => null, check: async () => null }` so existing server tests are unchanged.

- [ ] **Step 1: Write failing tests**: runner caches and single-flights (two concurrent `check({force:true})` call `run` once); `run` throwing yields every tier `degraded` with the error and does not reject; server `GET /v1/health` returns `{ ok: true, models: null }` with no verifier and `{ ok:true, models }` with a stub; `?recheck=1` calls `check({force:true})` and returns its result; the route still answers `{ok:true}` if the verifier throws.
- [ ] **Step 2: Run** `npx vitest run tests/agent-service-model-verify.test.mjs tests/agent-service-server.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the runner and the route change (parse `req.url` with `new URL(req.url, "http://x")`; keep the exact pathname match); in `entrypoint.mjs` build the real verifier (config from `litellm-config.yaml` next to the entrypoint or the path the Dockerfile copies it to, confirming the Dockerfile ships it and adding a `COPY` if not), call `check()` without awaiting after `listen`, and log one line per tier (`agent-service: model <tier>: <status> <detail>`), catching and logging any error.
- [ ] **Step 4: Run** `npx vitest run tests/agent-service-*.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `git add tools tests && git commit -m "#1656: model verification on startup and health route"`

### Task 3: Module whisper, status command, docs

**Files:**
- Modify: `scripts/module.mjs` (`postAgentLoopStatus`, a `ready` call), a new small pure module `scripts/agent-model-status.mjs` (`formatModelWarning(models): string | null`, `formatModelStatusLines(models): string[]`), `lang/en.json`, `docs/architecture.md` (via the `update-architecture-docs` skill), `module.json`, `tests/agent-model-status.test.mjs`

**Interfaces:**
- Consumes: the `models` field of `GET /v1/health`.
- Produces: `formatModelWarning(models)` returns null when `models` is null/empty or every tier is `ok`, else one localized-key-driven message listing each failing tier and detail; `formatModelStatusLines(models)` returns one `"<tier>: <status> (<detail>)"` line per tier.

- [ ] **Step 1: Write failing tests** for the two formatters (null models, all ok, one degraded, one misconfigured, two failing tiers) and, in the same file, a stubbed-`game` test that the world-load function whispers once when a tier is degraded, not when all ok, not when the fetch fails or the URL is empty, and not for non-GM users.
- [ ] **Step 2: Run** `npx vitest run tests/agent-model-status.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** the formatters, `announceAgentModels()` (GM only; fetch `${baseUrl}/v1/health`; whisper to GM ids as `postAgentLoopStatus` does), `Hooks.once("ready", announceAgentModels)` in `module.mjs`, and the `postAgentLoopStatus` extension (fetch with `?recheck=1`, append the status lines to the existing whisper); add the `PF2EDC.Dungeon.Combat.AgentModel*` lang keys; refresh `docs/architecture.md` with `update-architecture-docs`.
- [ ] **Step 4: Run** `npx vitest run` — Expected: PASS (full suite, nothing else regresses).
- [ ] **Step 5: Bump** `module.json` (patch) after re-reading `origin/main`'s, then commit `git add -A scripts tests lang docs module.json && git commit -m "#1656: GM warning for unverified agent models"`

### Planner decisions (spec was silent)

- The startup check runs without blocking `listen()`; `models` is `null` until it finishes, and the module treats `null` as "say nothing".
- The module world-load whisper lives in a new pure helper file `scripts/agent-model-status.mjs` to keep `module.mjs` thin.
- A non-LiteLLM provider is probed through its own request path (builder reads the provider module); the result is keyed by the provider name.
