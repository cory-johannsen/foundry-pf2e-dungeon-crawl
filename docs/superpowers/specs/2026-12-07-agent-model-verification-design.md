# Agent Service: Verify Models at Startup (Configuration and Access)

**Issue:** #1656 — verify each model the agent service is configured to use, to confirm the configuration is valid and the service can reach the model.

**Builds on:** `tools/agent-service/server.mjs` (`GET /v1/health`), `tier-selection.mjs` (`fast` and `reasoning` tiers), `litellm-config.yaml`, `providers/index.mjs` (`resolveProvider`), `validate-decision-model.mjs` (manual capability validation), `scripts/module.mjs` (`postAgentLoopStatus`), #966 (heuristic fallback when a tier fails).

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; startup check, levels 1 and 2, warn-only).

## Summary

At agent-service startup, each tier that requests name is verified for configuration (level 1) and access (level 2). The result is cached, logged and exposed on the health route. The module's GM client reads it once at world load and whispers a warning if any tier is not ok. Nothing is blocked.

## Intent and why

A misconfigured or unreachable model only shows up when a combat turn fails and falls back to the heuristic (the #966 failure). The GM should learn it before play, with the reason.

## Goals, non-goals, anti-goals

- **Goals:** a startup verdict per in-scope model; a clear reason on failure; a GM warning at world load; a re-check after a fix.
- **Non-goals:** a tool-calling capability probe (stays the manual `validate-decision-model.mjs`); blocking a run; checking inert config entries; a persistent banner.
- **Anti-goals:** a repeated paid or rate-limited probe on every world load; a check that can take the service down.

## Approaches

- **A. Agent-service startup, cached, re-run on demand (chosen).** Earliest, cheapest, one live call per tier per start.
- **B. First AI turn of each combat.** Accurate at the moment of need, but slow and the failure shows mid-fight. Rejected.
- **C. Every world load, live.** Always fresh but repeats paid or rate-limited calls. Rejected.

## Design

1. **Scope.** The tiers requests name (`fast`, `reasoning`), plus the model of any non-LiteLLM provider selected through `providers/index.mjs`. Inert `litellm-config.yaml` entries are skipped.
2. **Level 1, configuration.** The tier exists in `litellm-config.yaml` and the environment variable its `api_key` reads is set; failure is `misconfigured`.
3. **Level 2, access.** One live call per tier through the real request path, a tiny prompt with `max_tokens` about 1 and a timeout (about 10 seconds); failure is `degraded` with the HTTP status or error as detail. A rate limit (429) is `degraded` with "rate limited, may recover". `AGENT_VERIFY_LIVE=0` skips this level.
4. **Result.** `{ [tier]: { status: "ok" | "degraded" | "misconfigured", detail, checkedAt } }`, cached in memory and logged at startup. If the check itself throws, the service stays up and reports `degraded` with the error.
5. **Health route.** `GET /v1/health` still returns `{ ok: true }` and adds `models`. `?recheck=1` bypasses the cache.
6. **World load.** The GM client reads `models` once. If any tier is not `ok` it whispers one message to the GM naming the tier and reason and saying combats fall back to the heuristic until fixed. It says nothing when all is ok or the service is not configured.
7. **Status command.** `postAgentLoopStatus` requests a re-check and reports each tier's status.
8. **Never blocks.** A failed check changes no gameplay.

## Error handling and edge cases

- Service unreachable at world load: the existing unreachable message applies; no models report.
- A tier removed from the config between checks: reported `misconfigured`.
- A re-check while one is running returns the running one's result.

## Testing

- Pure verifier with injected env and probe: missing tier, missing key, probe ok, 429, other HTTP error, timeout, check throwing.
- `AGENT_VERIFY_LIVE=0` skips the probe and reports level 1 only.
- Health route returns `{ok: true}` plus `models`; `?recheck=1` re-runs; caching otherwise.
- Module: whisper only when a tier is not ok; nothing when all ok or unconfigured; status command shows each tier.

## Architecture impact

A new `tools/agent-service/model-verify.mjs`, imported from `server.mjs` or `entrypoint.mjs`, plus a module-side call at world load. The plan runs `update-architecture-docs` and refreshes `docs/architecture.md`.

## Deployment impact

Changes under `tools/agent-service/`: the agent-service container needs a rebuild and restart. The worker files an `ops` ticket after merge. The module side deploys with the module.

## Specifier's calls (marked for owner review)

- The probe prompt, timeout and the `?recheck=1` parameter name.
- A 429 is `degraded`, not `misconfigured`.
- The service stays up if the check throws.

## Left to the builder

Where the world-load call lives; message strings; test doubles for the provider probe.
