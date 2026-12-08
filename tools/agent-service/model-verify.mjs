// #1656: startup verification of the models the agent service requests.
// Level 1 (configuration): the tier exists in litellm-config.yaml and the env
// var its api_key reads is set. Level 2 (access): one tiny live call through
// the real request path. Warn-only: nothing here blocks or exits.

import { readFileSync } from "node:fs";
import { readEnvOrDotenv } from "./env.mjs";
import { nodeFetch } from "./node-fetch.mjs";

export const LITELLM_TIERS = ["fast", "reasoning"];
const DEFAULT_TIMEOUT_MS = 10000;

/** Reads `model_list` of litellm-config.yaml: model_name -> the env var its
 * `api_key: os.environ/NAME` names. A tiny line parser limited to this file's
 * shape (the image installs no YAML dependency). */
export function readTierConfig(yamlText) {
  const config = new Map();
  let current = null;
  for (const raw of yamlText.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trimEnd();
    const name = line.match(/^\s*-\s*model_name:\s*(\S+)\s*$/);
    if (name) {
      current = { apiKeyEnv: null };
      config.set(name[1], current);
      continue;
    }
    const key = line.match(/^\s*api_key:\s*os\.environ\/(\S+)\s*$/);
    if (key && current) current.apiKeyEnv = key[1];
  }
  return config;
}

function withTimeout(probe, tier, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, error: `timed out after ${timeoutMs} ms` });
    }, timeoutMs);
  });
  const call = Promise.resolve()
    .then(() => probe(tier, { signal: controller.signal }))
    .catch((err) => ({ ok: false, error: err?.message ?? String(err) }));
  return Promise.race([call, timeout]).finally(() => clearTimeout(timer));
}

async function verifyOne(tier, { config, env, probe, liveEnabled, timeoutMs }) {
  const entry = config.get(tier);
  if (!entry) return { status: "misconfigured", detail: `tier "${tier}" is not in litellm-config.yaml` };
  // No env-var presence check (#1727): LiteLLM owns these keys and
  // docker-compose passes them to the litellm service, not this container, so
  // their absence here says nothing. The live probe is the real test.
  if (!liveEnabled) return { status: "ok", detail: "configuration ok (live check skipped)" };
  const res = await withTimeout(probe, tier, timeoutMs);
  if (res.ok) return { status: "ok", detail: "reachable" };
  if (res.status === 429) return { status: "degraded", detail: "rate limited, may recover (HTTP 429)" };
  if (res.status) return { status: "degraded", detail: `HTTP ${res.status}` };
  return { status: "degraded", detail: res.error ?? "request failed" };
}

/** Result: { [tier]: { status: "ok"|"degraded"|"misconfigured", detail, checkedAt } } */
export async function verifyModels({
  tiers,
  config,
  env,
  probe,
  now = () => new Date().toISOString(),
  liveEnabled = true,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  const entries = await Promise.all(
    tiers.map(async (tier) => {
      const verdict = await verifyOne(tier, { config, env, probe, liveEnabled, timeoutMs });
      return [tier, { ...verdict, checkedAt: now() }];
    }),
  );
  return Object.fromEntries(entries);
}

/** The LiteLLM chat/completions call exactly as providers/litellm.mjs makes
 * it (same env vars LITELLM_BASE_URL / LITELLM_API_KEY, same nodeFetch), cut
 * down to a one-token ping. */
export function createLitellmProbe({
  baseUrl = readEnvOrDotenv("LITELLM_BASE_URL") ?? "http://litellm:4000/v1",
  apiKey = readEnvOrDotenv("LITELLM_API_KEY"),
  fetchImpl = nodeFetch,
} = {}) {
  return async (tier, { signal } = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: tier, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }),
      signal,
    });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status };
  };
}

// Non-LiteLLM providers: probed through the same endpoint and auth their
// providers/*.mjs decide() uses, with a minimal one-candidate question, so a
// bad key or dead endpoint shows up as an HTTP status. The result is keyed by
// the provider name. Only the status matters; the answer body is ignored.
const MINIMAL_QUESTION = {
  state: { self: {}, opponents: [], roundNumber: 1 },
  questions: {
    candidate: {
      type: "choice",
      instructions: "ping",
      criteria: { endTurn: "End turn" },
    },
  },
};

export function createProviderProbe(
  name,
  { env = readEnvOrDotenv, fetchImpl = nodeFetch } = {},
) {
  return async (_tier, { signal } = {}) => {
    let url;
    let key;
    let body = MINIMAL_QUESTION;
    if (name === "laya") {
      url = `${env("LAYA_BASE_URL") ?? "https://laya.johannsen.cloud"}/v1/predict`;
      key = env("LAYA_API_KEY");
    } else if (name === "openrouter") {
      url = "https://openrouter.ai/api/alpha/decisions";
      key = env("OPEN_ROUTER_API_KEY") ?? env("OPENROUTER_API_KEY");
      body = {
        model: env("OPEN_ROUTER_DECISION_MODEL") ?? "perplexity/pplx-decider-v1.3:free",
        ...MINIMAL_QUESTION,
      };
    } else {
      return { ok: false, error: `no probe for provider "${name}"` };
    }
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status };
  };
}

/** Cached, single-flight runner. `check()` returns the cache when present;
 * `check({ force: true })` re-runs, and concurrent forced checks share the
 * running promise. A throwing `run` never rejects: every tier is reported
 * `degraded` with the error. */
export function createModelVerifier({
  run,
  tiers = LITELLM_TIERS,
  now = () => new Date().toISOString(),
}) {
  let cache = null;
  let inflight = null;
  const execute = async () => {
    try {
      cache = await run();
    } catch (err) {
      const detail = `verification failed: ${err?.message ?? String(err)}`;
      cache = Object.fromEntries(tiers.map((t) => [t, { status: "degraded", detail, checkedAt: now() }]));
    }
    return cache;
  };
  return {
    get: () => cache,
    check({ force = false } = {}) {
      if (inflight) return inflight;
      if (cache && !force) return Promise.resolve(cache);
      inflight = execute().finally(() => {
        inflight = null;
      });
      return inflight;
    },
  };
}

/** The real verifier: tiers fast + reasoning from litellm-config.yaml, plus
 * the selected provider when it is not litellm. The config is re-read on each
 * check so a tier removed between checks reports misconfigured. Every
 * dependency is injectable; the defaults are the production wiring. */
export function buildModelVerifier({
  readConfig = () => readFileSync(new URL("./litellm-config.yaml", import.meta.url), "utf8"),
  env = readEnvOrDotenv,
  providerName = () => "litellm",
  litellmProbe = createLitellmProbe(),
  providerProbe,
  now = () => new Date().toISOString(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const tiers = [...LITELLM_TIERS];
  const run = async () => {
    const config = readTierConfig(readConfig());
    const provider = providerName();
    const extra = provider !== "litellm" ? provider : null;
    if (extra) config.set(extra, { apiKeyEnv: null });
    const probeProvider = providerProbe ?? createProviderProbe(provider);
    return verifyModels({
      tiers: extra ? [...tiers, extra] : tiers,
      config,
      env,
      probe: (tier, opts) => (tier === extra ? probeProvider(tier, opts) : litellmProbe(tier, opts)),
      now,
      liveEnabled: env("AGENT_VERIFY_LIVE") !== "0",
      timeoutMs,
    });
  };
  return createModelVerifier({ run, tiers, now });
}

/** Starts a check without delaying the caller and logs one line per tier.
 * Never rejects. Returns the promise so tests can await it. */
export function startModelVerification(verifier, log = console.log) {
  return verifier
    .check()
    .then((result) => {
      for (const [tier, v] of Object.entries(result ?? {})) {
        log(`agent-service: model ${tier}: ${v.status} ${v.detail}`);
      }
    })
    .catch((err) => log(`agent-service: model verification failed: ${err?.message ?? String(err)}`));
}
