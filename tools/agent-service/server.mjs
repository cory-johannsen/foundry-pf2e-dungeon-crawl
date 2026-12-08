import { createServer as createHttpServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { resolveProvider, resolveProviderName } from "./providers/index.mjs";
import { generateCustomization } from "./customization-generator.mjs";
import { suggestEncounter } from "./encounter-suggestion.mjs";
import { generateCombatCandidatesWithMeta } from "./candidate-generator.mjs";
import { readEnvOrDotenv } from "./env.mjs";
import { formatRequestLine, parseUpstreamStatus, classifyOutcome } from "./request-log.mjs";

const PROTECTED_ROUTES = new Set(["/v1/combat-decision", "/v1/flavor-customization", "/v1/combat-candidates", "/v1/encounter-suggestion"]);

const REQ_LOG_KEYS = new Set(["upstreamMs", "provider", "tier", "model", "upstreamStatus", "errName"]);

/** #1206: merge the allowlisted, scalar-only facts a handler knows into the
 * per-request record the log line is built from. Anything else (bodies,
 * messages, usage, cost) is dropped here, so it can never reach the line. */
function noteRequestFacts(res, facts) {
  if (!facts || typeof facts !== "object") return;
  const record = (res.reqLog ??= {});
  for (const [key, value] of Object.entries(facts)) {
    if (!REQ_LOG_KEYS.has(key)) continue;
    if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) record[key] = value;
  }
}

function isValidCombatDecisionBody(body) {
  return (
    body &&
    typeof body === "object" &&
    Array.isArray(body.candidates) &&
    body.candidates.length > 0
  );
}

async function handleCombatDecision(body, res) {
  if (!isValidCombatDecisionBody(body)) {
    return sendJson(res, 400, { error: "combat-decision: candidates is required and must be non-empty" });
  }
  let providerName;
  let decide;
  try {
    providerName = resolveProviderName();
    decide = resolveProvider(providerName);
  } catch (err) {
    noteRequestFacts(res, { errName: err?.name });
    return sendJson(res, 500, { error: err.message });
  }
  const startedAt = performance.now();
  let decision;
  try {
    decision = await decide(body);
  } catch (err) {
    noteRequestFacts(res, { errName: err?.name, upstreamStatus: parseUpstreamStatus(err), provider: providerName });
    return sendJson(res, 502, { error: `combat-decision: provider call failed: ${err.message}` });
  }
  // #952: a backward-compatible `meta` -- whatever the provider reported
  // (model/tier/usage/cost) plus the resolved provider name and this
  // server's own wall time around the provider call. Clients that read only
  // candidateId/rationale are unaffected; a malformed provider meta is
  // dropped rather than failing the decision.
  const serverMs = Math.round(performance.now() - startedAt);
  const providerMeta =
    decision?.meta && typeof decision.meta === "object" && !Array.isArray(decision.meta) ? decision.meta : {};
  noteRequestFacts(res, { provider: providerName, upstreamMs: serverMs, model: providerMeta.model, tier: providerMeta.tier });
  return sendJson(res, 200, { ...decision, meta: { ...providerMeta, provider: providerName, serverMs } });
}

function isValidCombatCandidatesBody(body) {
  return body && typeof body === "object" && Array.isArray(body.vocabulary);
}

/** #909: the reasoning-model stage of the maneuver pipeline. Like
 * /v1/flavor-customization, always litellm (via generateCombatCandidates),
 * never resolveProvider() -- Laya can only answer typed choice/score/bool
 * questions, not generate a structured subset of a variable vocabulary.
 * Everything except `vocabulary` is passed through as the decision
 * context. */
async function handleCombatCandidates(body, res) {
  if (!isValidCombatCandidatesBody(body)) {
    return sendJson(res, 400, { error: "combat-candidates: vocabulary is required and must be an array" });
  }
  const { vocabulary, ...context } = body;
  try {
    const { result, meta } = await generateCombatCandidatesWithMeta(context, vocabulary);
    noteRequestFacts(res, { provider: meta?.provider, model: meta?.model, tier: meta?.tier, upstreamMs: meta?.serverMs });
    return sendJson(res, 200, { ...result, meta });
  } catch (err) {
    noteRequestFacts(res, {
      errName: err?.name,
      upstreamStatus: parseUpstreamStatus(err),
      provider: err?.meta?.provider,
      upstreamMs: err?.meta?.serverMs
    });
    const body = { error: `combat-candidates: generation failed: ${err.message}` };
    if (err?.meta) body.meta = err.meta;
    return sendJson(res, 502, body);
  }
}

const KNOWN_KINDS = new Set(["trap", "skill_challenge", "puzzle", "narrative"]);

/** Always calls generateCustomization(), which talks to litellm directly —
 * never resolveProvider() — because Laya cannot generate free text. This
 * route must not become provider-selectable. */
async function handleFlavorCustomization(body, res) {
  const { kind, ...context } = body ?? {};
  if (!KNOWN_KINDS.has(kind)) {
    return sendJson(res, 400, { error: `flavor-customization: kind must be one of ${[...KNOWN_KINDS].join(", ")}` });
  }
  try {
    const result = await generateCustomization(kind, context);
    return sendJson(res, 200, result);
  } catch (err) {
    noteRequestFacts(res, { errName: err?.name, upstreamStatus: parseUpstreamStatus(err) });
    return sendJson(res, 502, { error: `flavor-customization: generation failed: ${err.message}` });
  }
}

/** #1719: suggests encounter-generator parameters from journal text. Like
 * flavor-customization it goes to litellm directly, never resolveProvider(). */
async function handleEncounterSuggestion(body, res) {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return sendJson(res, 400, { error: "encounter-suggestion: text must be a non-empty string" });
  try {
    return sendJson(res, 200, await suggestEncounter(text));
  } catch (err) {
    noteRequestFacts(res, { errName: err?.name, upstreamStatus: parseUpstreamStatus(err) });
    return sendJson(res, 502, { error: `encounter-suggestion: generation failed: ${err.message}` });
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

/** Every response carries Access-Control-Allow-Origin so a browser (Foundry
 * calls this service via fetch() from a different origin) is allowed to
 * read it. The request handler stashes the resolved origin on `res`, so
 * every sendJson call site gets the header without threading it through. */
function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": res.allowedOrigin ?? "*"
  });
  res.end(JSON.stringify(body));
}

/** Constant-time bearer-token check. Uses `timingSafeEqual` so a wrong
 * guess doesn't leak how many leading characters matched via response
 * timing. `timingSafeEqual` throws on mismatched buffer lengths, so we
 * length-check first — that's safe here because the token's *length*
 * isn't the secret, only its value is. */
function isAuthorized(req, apiKey) {
  const header = req.headers.authorization ?? "";
  const expected = `Bearer ${apiKey}`;
  const headerBuf = Buffer.from(header);
  const expectedBuf = Buffer.from(expected);
  if (headerBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(headerBuf, expectedBuf);
}

/** #1206: write exactly one `key=value` line per request, on `finish`, or on
 * `close` when the response never finished (client hung up -> client-abort).
 * `logged` guards against both events firing. CORS preflight (OPTIONS /v1/*)
 * is deliberately not logged. The whole body is try/catch'd: a broken `log`
 * must never change a response or throw out of the handler. Only allowlisted
 * scalars (method, path, status, timings, `res.reqLog` facts) are read --
 * never headers, bodies or error messages. */
function attachRequestLog(req, res, log) {
  if (req.method === "OPTIONS" && req.url?.startsWith("/v1/")) return;
  const startedAt = performance.now();
  let logged = false;
  const emit = () => {
    if (logged) return;
    logged = true;
    try {
      const facts = res.reqLog ?? {};
      const finished = res.writableFinished === true;
      const status = res.headersSent ? res.statusCode : undefined;
      log(
        formatRequestLine({
          method: req.method,
          path: req.url,
          status,
          ms: performance.now() - startedAt,
          upstreamMs: facts.upstreamMs,
          provider: facts.provider,
          tier: facts.tier,
          model: facts.model,
          upstreamStatus: facts.upstreamStatus,
          outcome: classifyOutcome({ status, errName: facts.errName, finished })
        })
      );
    } catch {
      // Swallowed on purpose; see above.
    }
  };
  // A minimal fake `res` (unit tests invoke the listener directly) has no
  // event API; logging is best-effort and must never break the handler.
  try {
    res.once("finish", emit);
    res.once("close", emit);
  } catch {
    // no event API -> no line
  }
}

/** Creates an unstarted node:http server. `apiKey` is the single shared
 * bearer-token secret this GM's Foundry client authenticates with — see
 * the design spec's "Deployment and ownership model" for why one secret
 * per self-hosted instance is sufficient (no multi-tenant isolation
 * needed). Routes are registered here in Task 2 (health, auth gate) and
 * extended by Task 3 (/v1/combat-decision) and Task 4
 * (/v1/flavor-customization).
 *
 * `allowedOrigin` is the CORS Access-Control-Allow-Origin value sent on
 * every response: AGENT_SERVICE_ALLOWED_ORIGIN if set, else `*`. `*` is
 * safe here because auth is a bearer token in a header, not a cookie. */
export function createServer({
  apiKey,
  allowedOrigin = readEnvOrDotenv("AGENT_SERVICE_ALLOWED_ORIGIN") || "*",
  log = console.log,
  // #1656: startup model verification; an omitted verifier reports no models.
  modelVerifier = { get: () => null, check: async () => null }
}) {
  return createHttpServer(async (req, res) => {
    res.allowedOrigin = allowedOrigin;
    attachRequestLog(req, res, log);

    // CORS preflight — answered before the auth gate, since a browser's
    // preflight OPTIONS never carries the Authorization header.
    if (req.method === "OPTIONS" && req.url?.startsWith("/v1/")) {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": allowedOrigin,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type"
      });
      return res.end();
    }

    const healthUrl = req.method === "GET" ? new URL(req.url, "http://x") : null;
    if (healthUrl?.pathname === "/v1/health") {
      // #1656: never let the verifier break the health route.
      let models = null;
      try {
        models = healthUrl.searchParams.get("recheck") === "1"
          ? await modelVerifier.check({ force: true })
          : modelVerifier.get();
      } catch {
        models = null;
      }
      return sendJson(res, 200, { ok: true, models: models ?? null });
    }

    if (PROTECTED_ROUTES.has(req.url) && req.method === "POST") {
      if (!isAuthorized(req, apiKey)) return sendJson(res, 401, { error: "unauthorized" });
      let body;
      try {
        const raw = await readBody(req);
        body = JSON.parse(raw || "{}");
      } catch {
        // Covers both a malformed JSON body and a request-stream error
        // (e.g. the client aborts mid-upload) — readBody's rejection
        // lands here too, so neither can escape as an unhandled
        // rejection inside the request handler.
        return sendJson(res, 400, { error: "invalid JSON body" });
      }
      if (req.url === "/v1/combat-decision") {
        return handleCombatDecision(body, res);
      }
      if (req.url === "/v1/flavor-customization") {
        return handleFlavorCustomization(body, res);
      }
      if (req.url === "/v1/combat-candidates") {
        return handleCombatCandidates(body, res);
      }
      if (req.url === "/v1/encounter-suggestion") {
        return handleEncounterSuggestion(body, res);
      }
    }

    return sendJson(res, 404, { error: "not found" });
  });
}
