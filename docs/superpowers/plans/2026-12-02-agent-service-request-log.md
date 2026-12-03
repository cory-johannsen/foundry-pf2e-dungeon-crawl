# Agent Service: One Log Line Per Request Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Write exactly one `key=value` log line per agent-service request (route, status, total ms, upstream ms, provider, tier, model, upstream status, outcome incl. whether a cap aborted or the client hung up), never logging bodies, headers, keys or error text.

**Architecture:** A new pure `tools/agent-service/request-log.mjs` (`formatRequestLine`, `parseUpstreamStatus`, `classifyOutcome`); `createServer` in `tools/agent-service/server.mjs` wraps its request handler: it records the start time, gives each request a facts record on `res` that the route handlers fill (success `meta`, or failure `err.meta` / `err.name` / parsed status), and writes the line once on `finish` (or on `close` when the response never finished -> `client-abort`) through an injectable `log` (default `console.log`).

**Tech Stack:** Node ESM, `node:http`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-agent-service-request-log-design.md`

## Global Constraints

- **Existing facts (verified):** `createServer({ apiKey, allowedOrigin })` (`server.mjs`) builds `createHttpServer(async (req, res) => {...})`, sets `res.allowedOrigin`, answers CORS preflight, `GET /v1/health`, the bearer check (`isAuthorized`), and three protected POST routes via `handleCombatDecision`, `handleCombatCandidates`, `handleFlavorCustomization`; **every response goes through `sendJson(res, status, body)`**; success meta: decision -> `{ ...providerMeta, provider, serverMs }`, candidates -> `meta` from `generateCombatCandidatesWithMeta` (provider/model/tier/serverMs), a failed candidates call carries `err.meta` (`provider`, `serverMs`); decision/candidates/customization failures return 502 with the message embedded in the body (**never log it**); abort shape is `err.name === "TimeoutError"` (30 s `AbortSignal.timeout`); error messages read `...: request failed (502): <body>` and the body may echo prompts; `entrypoint.mjs` logs only the listening line.
- **Line format:** `agent-service: <METHOD> <path> status=<n|-> ms=<total> [upstreamMs=<n>] [provider=<s>] [tier=<s>] [model=<s>] [upstreamStatus=<n>] outcome=<ok|upstream-error|upstream-timeout|invalid|client-abort>`. Always present: method, route (path only, query string stripped, capped at 80 chars), `status` (`-` when no response was sent), `ms` (request received -> `finish`/`close`, integer), `outcome`. Unknown fields are **omitted**, never blank. Every value is a single token: whitespace/control characters replaced by `_`, truncated to 64 chars, and a value containing `=` has it replaced by `_`. Examples (pin these exactly in tests): `agent-service: POST /v1/combat-candidates status=200 ms=18342 upstreamMs=18102 provider=litellm tier=reasoning model=reasoning outcome=ok`; `... status=502 ms=30011 upstreamMs=30004 provider=litellm outcome=upstream-timeout`; `... /v1/combat-decision status=502 ms=912 upstreamMs=905 provider=litellm upstreamStatus=429 outcome=upstream-error`; `... /v1/combat-decision status=- ms=35004 outcome=client-abort`.
- **Outcome rules (`classifyOutcome({ status, errName, finished })`, pure):** not finished -> `client-abort`; status 200/204 -> `ok`; 400/401/404/405 -> `invalid`; `errName === "TimeoutError"` (or `AbortError`) -> `upstream-timeout`; any other status >= 500 -> `upstream-error`; anything else -> `ok` for 2xx/3xx and `invalid` for other 4xx.
- **`parseUpstreamStatus(error)`:** matches `/failed \((\d{3})\)/` in `error?.message` (a string; anything else -> null) and returns **only the number** (100-599) or null; never returns message text.
- **Facts plumbing:** `res.reqLog = { upstreamMs?, provider?, tier?, model?, upstreamStatus?, errName? }`, set through a small helper `noteRequestFacts(res, facts)` in `server.mjs` (merge, ignore non-object, copy only whitelisted keys with string/number values). Handlers call it: decision success (`provider`, `serverMs` -> `upstreamMs`, plus `model`/`tier` from provider meta when strings), decision 502 (`errName`, `upstreamStatus` from `parseUpstreamStatus(err)`, `provider: providerName`), candidates success (`meta.provider/model/tier/serverMs`), candidates failure (`err.name`, `err.meta.provider/serverMs`, parsed status), customization success/failure (errName, status). **No handler edits beyond adding these calls; generators and providers are not touched.**
- **Wrapper:** `createServer({ apiKey, allowedOrigin, log = console.log })`; at handler entry `const startedAt = performance.now()`; register `res.once("finish", emit)` and `res.once("close", emit)`; `emit` is guarded by a `logged` flag so **exactly one line per request** even when both fire; `finished = res.writableFinished` decides client-abort vs finish; the whole `emit` body is in try/catch -> a logging failure is swallowed and never changes a response or throws out of the handler; the status is `res.statusCode` only when headers were sent (`res.headersSent`), else `-`. Covers health, preflight (no line for OPTIONS -- decision: log only non-OPTIONS requests to keep noise low; note in README), 401, 404, invalid JSON (400) with minimal lines.
- **Never logged:** Authorization headers, request bodies, response bodies, error messages, usage/cost, prompts, picks, rationales. Tests assert the captured output never contains the bearer key, a request-body marker or an error-body marker.
- **Out of scope:** request-id header or any module-side change, LiteLLM's logs, metrics/dashboards, a setting to turn the line off.
- **README:** update the log-checking notes (`README.md` near the `logs agent-service` command, ~line 363) with the line format and the `outcome` meanings.
- **Architecture impact:** new import `tools/agent-service/server.mjs` -> `request-log.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 3).
- **Deployment impact: NEEDS REBUILD AND RESTART.** The change is under `tools/agent-service/`, so the agent-service container must be rebuilt and restarted (`docker compose --env-file .env -f tools/agent-service/docker-compose.yml up --build -d agent-service`; LiteLLM is unaffected). **The gate for this plan:** after the PR merges, the worker files an `ops` ticket (labels `ops` + `fast-track`) naming the PR, issue #1206 and the merged commit, the containers/hosts and the command above, and how to confirm it is live (`docker compose ... logs agent-service` shows a per-request line); the worker merges with an explicit `--subject/--body` (no closing keyword), comments the ops ticket number on #1206 and moves #1206 to `verification` until the ops-verifier confirms the new version is live.
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.59 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A client that hangs up mid-request produces one `outcome=client-abort` line with `status=-`, and `finish` + `close` both firing never produces two lines (Task 2 test).
- An upstream error whose message contains the bearer key, a prompt marker or an error body logs only the parsed number (`upstreamStatus=502`) and never any message text (Tasks 1-2 tests).
- 401 (bad/missing token), 404 (unknown route) and invalid JSON each log one minimal line without touching bodies; `GET /v1/health` logs `outcome=ok` (Task 2 test).
- A `TimeoutError` reports `outcome=upstream-timeout` with `upstreamMs` near the cap, and a decision failure before any provider call (provider resolution 500) still logs one line (Task 2 test).
- A throwing `log` function never changes the HTTP response (Task 2 test).

---

### Task 1: Pure formatter, parser and classifier

**Files:**
- Create: `tools/agent-service/request-log.mjs`
- Test: `tests/agent-service-request-log.test.mjs` (new)

**Interfaces:**
- Produces `formatRequestLine(fields) -> string`, `parseUpstreamStatus(error) -> number | null`, `classifyOutcome({ status, errName, finished }) -> string`.

- [x] **Step 1: Write failing tests**: the four example lines byte-exact; unknown fields omitted; whitespace/newline/`=` stripped and truncation at 64; `parseUpstreamStatus` for `request failed (502): body` -> 502, other text/null/non-string -> null, never message text; `classifyOutcome` truth table incl. client-abort and TimeoutError.
- [x] **Step 2: Run** `npx vitest run tests/agent-service-request-log.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints (no imports; pure).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools tests
git commit -m "#1206: pure request-log formatter"
```

---

### Task 2: Server wrapper and handler facts

**Files:**
- Modify: `tools/agent-service/server.mjs` (`log` option, wrapper, `noteRequestFacts`, handler calls)
- Test: `tests/agent-service-server.test.mjs` (extend; use an injected `log` and the existing server-start helpers)

**Interfaces:**
- Consumes: Task 1. Produces `createServer({ ..., log })`.

- [x] **Step 1: Write failing tests (injected `log`)**: exactly one line per request for ok decision, ok candidates, upstream-error (stub provider throwing `request failed (429)`), upstream-timeout (`TimeoutError`), 400, 401, 404, health; client disconnect mid-request -> `client-abort`; the captured output never contains the bearer key, a request-body marker or an error-body marker; a throwing `log` leaves the response intact; OPTIONS preflight logs nothing.
- [x] **Step 2: Run** `npx vitest run tests/agent-service-server.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints.
- [x] **Step 4: Run** `npx vitest run tests/agent-service*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools tests
git commit -m "#1206: one log line per agent-service request"
```

---

### Task 3: README, docs and version

**Files:**
- Modify: `tools/agent-service/README.md`, `docs/architecture.md`, `module.json`

- [x] **Step 1:** Add the line format and outcome meanings to the README's log-checking notes.
- [x] **Step 2:** Run the `update-architecture-docs` skill (new edge `server.mjs` -> `request-log.mjs`).
- [x] **Step 3:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [x] **Step 4: Run** the full suite `npx vitest run`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add tools docs module.json
git commit -m "#1206: README, architecture docs and version"
```

## Live verification (after the ops ticket's container rebuild, in-game; #1206 stays `verification`)

`docker compose --env-file .env -f tools/agent-service/docker-compose.yml logs agent-service` shows one line per request; a deliberately slow candidates call shows `outcome=upstream-timeout` near the cap; a module-side hang-up shows `client-abort`.

## Self-review

- Spec coverage: line format and outcomes (Task 1); pure parser that logs only the number (Task 1); wrapper with one line on finish/close and swallowed log failures (Task 2); minimal lines for 400/401/404/health (Task 2); injectable `log` (Task 2); README (Task 3); architecture docs (Task 3); deployment gate with ops ticket (Global Constraints).
- Deviations (planning-time): OPTIONS preflight is not logged (the spec lists no line for it); `classifyOutcome` and `noteRequestFacts` are named helpers; values are token-sanitized with `=` replaced.
- Names consistent: `formatRequestLine`, `parseUpstreamStatus`, `classifyOutcome`, `noteRequestFacts`, `res.reqLog`, `log` option, outcomes `ok|upstream-error|upstream-timeout|invalid|client-abort`.
