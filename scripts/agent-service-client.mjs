/**
 * Thin fetch wrapper Foundry's own client-side module code calls directly
 * against a GM's self-hosted tools/agent-service instance — replaces the
 * old foundry-rest relay round trip poll.mjs/mcp-server.mjs used to reach
 * an external process. No Foundry API access here; this file only talks
 * HTTP to the hosted service.
 */

// Slightly longer than the service's own 30s upstream timeout, so the
// service's clear 502 normally arrives first; this only fires if the
// service itself is unresponsive.
const CLIENT_TIMEOUT_MS = 35000;

async function postJson(baseUrl, path, body, { apiKey, fetchImpl = fetch, timeoutMs = CLIENT_TIMEOUT_MS }) {
  // Strip one trailing slash so a configured "https://host/" doesn't yield
  // "https://host//v1/..." (which the service 404s).
  const url = `${baseUrl.replace(/\/$/, "")}${path}`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs ?? CLIENT_TIMEOUT_MS),
  });
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(`agent-service-client: ${path} failed (${res.status}): ${payload?.error ?? "unknown error"}`);
  }
  return payload;
}

/** `timeoutMs` (#931) overrides the default client timeout for one call --
 * the NPC reaction decision waits at most 5 s, not the turn decision's 35 s. */
export async function fetchCombatDecision({ baseUrl, apiKey, context, fetchImpl, timeoutMs }) {
  return postJson(baseUrl, "/v1/combat-decision", context, { apiKey, fetchImpl, timeoutMs });
}

export async function fetchFlavorCustomization({ baseUrl, apiKey, kind, context, fetchImpl }) {
  return postJson(baseUrl, "/v1/flavor-customization", { kind, ...context }, { apiKey, fetchImpl });
}

/** #909: the reasoning-model candidate stage -- `vocabulary` is the
 * Foundry-enumerated list of legal options this turn; the response's
 * `picks` are re-validated against it by the caller. */
export async function fetchCombatCandidates({ baseUrl, apiKey, context, vocabulary, fetchImpl, timeoutMs }) {
  return postJson(baseUrl, "/v1/combat-candidates", { ...context, vocabulary }, { apiKey, fetchImpl, timeoutMs });
}
