# Agent Service: One Log Line Per Request

**Issue:** #1206 — log each request (route, tier/provider, duration, upstream status, whether a cap aborted) in `tools/agent-service`.

**Builds on:** `tools/agent-service/server.mjs` (`createServer`, the three protected routes), `candidate-generator.mjs` / `customization-generator.mjs` / `providers/*` (the upstream calls and their `meta`), #952 (decision `meta`), #1009 (candidates `meta`). Related: #1204 (20 s candidates cap in the module), #1205 (fallback timer phases), #1207 (setup-time measurement).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

The agent-service container logs only "listening on :8787", and LiteLLM logs only completion lines. When an AI turn falls back to the heuristic there is no way to tell whether the delay was module-side setup, the service, LiteLLM or the upstream model. This spec adds **one `key=value` log line per request**, written when the response finishes or the client disconnects, with the route, HTTP status, total duration, upstream duration, provider, tier, model, upstream status and an `outcome` that says whether a cap aborted the call. It never logs request or response bodies, headers, keys or error text.

## Investigation findings

Confirmed against the repo.

- **Today's logging.** `entrypoint.mjs` logs only `agent-service: listening on :<port>`. No handler logs.
- **Request flow.** `createServer` handles CORS preflight, `GET /v1/health`, and three protected `POST` routes (`/v1/combat-decision`, `/v1/flavor-customization`, `/v1/combat-candidates`) behind a bearer check. Every response goes through `sendJson`.
- **Facts already available.** On success the combat routes carry `meta` (`provider`, `model`, `tier`, `serverMs`, usage). A failed candidates call carries `err.meta` (`provider`, `serverMs`).
- **Timeout shape.** The generators and providers abort with `AbortSignal.timeout(30 s)` (`LITELLM_COMBAT_CANDIDATES_TIMEOUT_MS` and friends), so a cap abort is `err.name === "TimeoutError"`.
- **Upstream status is only in the message text.** Errors read `…: request failed (502): <body>`. The body can echo the upstream's error output, which can contain the prompt, so **the message must never be logged**; only a parsed status number and a category may be.
- **Client aborts are invisible today.** When the module's 35 s client timeout hangs up first, the server never notices, which is the "service versus module" question this ticket exists to answer.

## Resolved decisions

1. **Format (owner):** one `key=value` text line, not JSON.
2. **Scope (proposed, approved):** the protected routes and `/v1/health` get a line; 401, 404 and invalid-JSON responses get a minimal line without bodies.
3. **Upstream status (proposed, approved):** a small pure parser extracts the numeric status from the thrown error and logs only that number; the generators and providers are not edited.
4. **No setting (proposed, approved):** always on; it adds one line per request and nothing sensitive.
5. **Out of scope (proposed, approved):** a request-id header, LiteLLM's own logs, metrics and dashboards.

## Approaches considered

- **A wrapper in `server.mjs` plus a pure formatter module (chosen).** One place, no edits to the five generators and providers, easy to test.
- **Log inside each generator and provider.** Closest to the upstream call, but five places to keep consistent and easy to leak a message.
- **A request-id header from the module for correlation.** Useful, but it needs module changes and timestamps plus routes already line up. Deferred.

## Design

### Line format

```
agent-service: POST /v1/combat-candidates status=200 ms=18342 upstreamMs=18102 provider=litellm tier=reasoning model=reasoning outcome=ok
agent-service: POST /v1/combat-candidates status=502 ms=30011 upstreamMs=30004 provider=litellm outcome=upstream-timeout
agent-service: POST /v1/combat-decision status=502 ms=912 upstreamMs=905 provider=litellm upstreamStatus=429 outcome=upstream-error
agent-service: POST /v1/combat-decision status=- ms=35004 outcome=client-abort
```

- **Always present:** method, route, `status` (`-` when no response was sent), total `ms` (request received to response finish or disconnect), `outcome`.
- **`outcome`:** `ok`, `upstream-error`, `upstream-timeout`, `invalid` (400, 401, 404), or `client-abort`.
- **When known:** `upstreamMs` (the existing `serverMs`, so total minus upstream is the service's own overhead), `provider`, `tier`, `model`, `upstreamStatus`.
- Values are single tokens with no spaces or newlines; unknown values are omitted, not blank.

### Mechanism

- A new pure module `tools/agent-service/request-log.mjs` exports `formatRequestLine(fields)` and `parseUpstreamStatus(error)`.
- `createServer` wraps the request handler: it records the start time, lets handlers attach facts to a per-request record (the success `meta`, or the failure's `err.meta`, `err.name` and parsed status), and writes the line once, on the response `finish` event, or on `close` if the response never finished (`client-abort`).
- `parseUpstreamStatus(error)` matches a three-digit status after "failed" in `error.message` and returns only that number, or null. Nothing else from the message is logged.
- `createServer` takes an injectable `log` function (default `console.log`) so tests can capture lines.
- Authorization headers, request bodies, response bodies and error messages never reach the formatter.

## Error handling

- A logging failure is swallowed: it must never change a response or throw out of the handler.
- A request that errors before any handler fact is known still gets a line with route, status, `ms` and `outcome`.
- Exactly one line per request, even when both `finish` and `close` fire.

## Testing

- **Formatter and parser (pure):** the example lines above; omission of unknown fields; spaces and newlines stripped from values; `parseUpstreamStatus` returns a number for "request failed (502)" messages and null otherwise, and never returns message text.
- **Server (injected `log`):** exactly one line per request for ok, upstream-error, upstream-timeout (a `TimeoutError`), invalid (400, 401, 404) and health; a client that disconnects mid-request gives `outcome=client-abort`; the captured output never contains the bearer key, a request-body marker or an error-body marker.
- **Live verification (after the container restart):** `docker compose … logs agent-service` shows a line per request; a deliberately slow candidates call shows `upstream-timeout` near the cap.

## Architecture impact

Adds `tools/agent-service/request-log.mjs`, imported by `tools/agent-service/server.mjs`. The plan runs the `update-architecture-docs` skill in the same PR.

## Deployment impact

**Needs a rebuild and restart.** The change is under `tools/agent-service/`, so the agent-service container must be rebuilt and restarted to take effect (LiteLLM is unaffected). After the PR merges, the worker files an `ops` ticket naming the PR, the original ticket and the merged commit, and the original ticket moves to `verification` until the new version is confirmed live.

## Out of scope

- A request-id header, or any module-side change, for correlating requests with module logs.
- LiteLLM's own logs, metrics and dashboards.
- A setting to turn the line off.
- Logging prompts, picks, rationales, token usage or costs.

## Left to the plan

The exact `status` placeholder and token escaping; how the per-request record is passed to the handlers; whether `usage` and cost belong on the line (this spec says no); updating the README's log-checking notes.
