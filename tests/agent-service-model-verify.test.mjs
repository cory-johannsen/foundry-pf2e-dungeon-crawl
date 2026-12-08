import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  readTierConfig,
  verifyModels,
  createLitellmProbe,
  createProviderProbe,
  createModelVerifier,
  buildModelVerifier,
  startModelVerification,
} from '../tools/agent-service/model-verify.mjs';

const YAML = `model_list:
  # comment
  - model_name: fast
    litellm_params:
      model: openrouter/x:free
      api_key: os.environ/OPENROUTER_API_KEY
  - model_name: reasoning
    litellm_params:
      model: openrouter/x:free
      api_key: os.environ/OPENROUTER_API_KEY
  - model_name: openrouter-fast
    litellm_params:
      model: openrouter/y
      api_key: os.environ/OTHER_KEY
  - model_name: local
    litellm_params:
      model: ollama/z
`;

const NOW = '2026-12-07T10:00:00.000Z';

function deps(over = {}) {
  return {
    tiers: ['fast', 'reasoning'],
    config: readTierConfig(YAML),
    env: (n) => (n === 'OPENROUTER_API_KEY' ? 'k' : undefined),
    probe: vi.fn(async () => ({ ok: true })),
    now: () => NOW,
    liveEnabled: true,
    timeoutMs: 10000,
    ...over,
  };
}

afterEach(() => vi.useRealTimers());

describe('readTierConfig', () => {
  it('maps model_name to its api_key env var, null when absent', () => {
    const cfg = readTierConfig(YAML);
    expect([...cfg.keys()]).toEqual(['fast', 'reasoning', 'openrouter-fast', 'local']);
    expect(cfg.get('fast')).toEqual({ apiKeyEnv: 'OPENROUTER_API_KEY' });
    expect(cfg.get('openrouter-fast')).toEqual({ apiKeyEnv: 'OTHER_KEY' });
    expect(cfg.get('local')).toEqual({ apiKeyEnv: null });
  });
});

describe('verifyModels', () => {
  it('reports ok for every tier when config, env and probe pass', async () => {
    const d = deps();
    const r = await verifyModels(d);
    expect(Object.keys(r)).toEqual(['fast', 'reasoning']);
    expect(r.fast.status).toBe('ok');
    expect(r.reasoning.status).toBe('ok');
    expect(d.probe).toHaveBeenCalledTimes(2);
  });

  it('reports misconfigured when a tier is absent from the config', async () => {
    const r = await verifyModels(deps({ tiers: ['fast', 'missing'] }));
    expect(r.missing.status).toBe('misconfigured');
    expect(r.missing.detail).toContain('missing');
    expect(r.fast.status).toBe('ok');
  });

  it('does not require the LiteLLM key in the agent-service env; the probe decides (#1727)', async () => {
    // docker-compose passes OPENROUTER_API_KEY to the litellm service only, so
    // the agent-service container never has it. The live probe is the real test.
    const d = deps({ env: () => undefined });
    const r = await verifyModels(d);
    expect(r.fast.status).toBe('ok');
    expect(r.reasoning.status).toBe('ok');
    expect(d.probe).toHaveBeenCalledTimes(2);
  });

  it('still reports degraded when the key is absent and the probe fails (#1727)', async () => {
    const r = await verifyModels(deps({ env: () => undefined, probe: async () => ({ ok: false, status: 401 }) }));
    expect(r.fast.status).toBe('degraded');
    expect(r.fast.detail).toContain('401');
  });

  it('with live checks skipped, a missing key no longer fails the config check (#1727)', async () => {
    const r = await verifyModels(deps({ env: () => undefined, liveEnabled: false }));
    expect(r.fast.status).toBe('ok');
  });

  it('treats HTTP 429 as degraded, rate limited, may recover', async () => {
    const r = await verifyModels(deps({ probe: async () => ({ ok: false, status: 429 }) }));
    expect(r.fast.status).toBe('degraded');
    expect(r.fast.detail.startsWith('rate limited, may recover')).toBe(true);
  });

  it('treats HTTP 401 as degraded with the status in the detail', async () => {
    const r = await verifyModels(deps({ probe: async () => ({ ok: false, status: 401 }) }));
    expect(r.fast.status).toBe('degraded');
    expect(r.fast.detail).toContain('401');
  });

  it('treats a rejecting probe as degraded with the message', async () => {
    const r = await verifyModels(deps({ probe: async () => { throw new Error('boom'); } }));
    expect(r.fast.status).toBe('degraded');
    expect(r.fast.detail).toContain('boom');
  });

  it('times out a never-resolving probe after timeoutMs', async () => {
    vi.useFakeTimers();
    const p = verifyModels(deps({ probe: () => new Promise(() => {}), timeoutMs: 10000 }));
    await vi.advanceTimersByTimeAsync(10000);
    const r = await p;
    expect(r.fast.status).toBe('degraded');
    expect(r.fast.detail).toContain('timed out');
  });

  it('skips the probe when liveEnabled is false', async () => {
    const d = deps({ liveEnabled: false });
    const r = await verifyModels(d);
    expect(d.probe).not.toHaveBeenCalled();
    expect(r.fast.status).toBe('ok');
    expect(r.fast.detail).toContain('live check skipped');
  });

  it('stamps checkedAt from now()', async () => {
    const r = await verifyModels(deps());
    expect(r.fast.checkedAt).toBe(NOW);
  });
});

describe('createLitellmProbe', () => {
  it('posts a one-token ping to /chat/completions with the bearer key', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    const probe = createLitellmProbe({ baseUrl: 'http://l/v1', apiKey: 'sekret', fetchImpl });
    const signal = new AbortController().signal;
    expect(await probe('fast', { signal })).toEqual({ ok: true, status: 200 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://l/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer sekret');
    expect(init.signal).toBe(signal);
    expect(JSON.parse(init.body)).toEqual({
      model: 'fast',
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
    });
  });

  it('returns the HTTP status for a failed response', async () => {
    const probe = createLitellmProbe({
      baseUrl: 'http://l/v1',
      fetchImpl: async () => ({ ok: false, status: 429 }),
    });
    expect(await probe('fast', { signal: undefined })).toEqual({ ok: false, status: 429 });
  });
});

describe('createProviderProbe', () => {
  it('probes laya at its /v1/predict endpoint with its key', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 401 }));
    const env = (n) => ({ LAYA_BASE_URL: 'http://laya', LAYA_API_KEY: 'k' })[n];
    const probe = createProviderProbe('laya', { env, fetchImpl });
    expect(await probe('laya', {})).toEqual({ ok: false, status: 401 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://laya/v1/predict');
    expect(init.headers.Authorization).toBe('Bearer k');
  });

  it('reports an unknown provider as a failed probe', async () => {
    const probe = createProviderProbe('nope', { env: () => undefined, fetchImpl: vi.fn() });
    expect((await probe('nope', {})).ok).toBe(false);
  });
});

describe('createModelVerifier', () => {
  const OK = { fast: { status: 'ok', detail: 'reachable', checkedAt: NOW } };

  it('starts empty, caches, and returns the cache for a non-forced check', async () => {
    const run = vi.fn(async () => OK);
    const v = createModelVerifier({ run });
    expect(v.get()).toBeNull();
    expect(await v.check()).toBe(OK);
    expect(await v.check()).toBe(OK);
    expect(v.get()).toBe(OK);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('single-flights concurrent forced checks', async () => {
    let release;
    const run = vi.fn(() => new Promise((r) => { release = () => r(OK); }));
    const v = createModelVerifier({ run });
    const a = v.check({ force: true });
    const b = v.check({ force: true });
    release();
    expect(await a).toBe(OK);
    expect(await b).toBe(OK);
    expect(run).toHaveBeenCalledTimes(1);
    const c = v.check({ force: true });
    release();
    await c;
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('turns a throwing run into degraded tiers without rejecting', async () => {
    const v = createModelVerifier({
      run: async () => { throw new Error('kaput'); },
      tiers: ['fast', 'reasoning'],
      now: () => NOW,
    });
    const r = await v.check();
    expect(r.fast).toEqual({ status: 'degraded', detail: 'verification failed: kaput', checkedAt: NOW });
    expect(r.reasoning.status).toBe('degraded');
    expect(v.get()).toBe(r);
  });
});

describe('buildModelVerifier (entrypoint wiring)', () => {
  const baseDeps = (over = {}) => ({
    readConfig: () => YAML,
    env: (n) => ({ OPENROUTER_API_KEY: 'k' })[n],
    providerName: () => 'litellm',
    litellmProbe: vi.fn(async () => ({ ok: true })),
    providerProbe: vi.fn(async () => ({ ok: true })),
    now: () => NOW,
    ...over,
  });

  it('verifies fast and reasoning only (inert entries never checked)', async () => {
    const d = baseDeps();
    const r = await buildModelVerifier(d).check();
    expect(Object.keys(r)).toEqual(['fast', 'reasoning']);
    expect(d.litellmProbe).toHaveBeenCalledTimes(2);
    expect(d.providerProbe).not.toHaveBeenCalled();
  });

  it('honours AGENT_VERIFY_LIVE=0 (level 1 only)', async () => {
    const d = baseDeps({ env: (n) => ({ OPENROUTER_API_KEY: 'k', AGENT_VERIFY_LIVE: '0' })[n] });
    const r = await buildModelVerifier(d).check();
    expect(d.litellmProbe).not.toHaveBeenCalled();
    expect(r.fast.detail).toContain('live check skipped');
  });

  it('also verifies a non-litellm provider, keyed by its name', async () => {
    const d = baseDeps({ providerName: () => 'laya' });
    const r = await buildModelVerifier(d).check();
    expect(Object.keys(r)).toEqual(['fast', 'reasoning', 'laya']);
    expect(r.laya.status).toBe('ok');
    expect(d.providerProbe).toHaveBeenCalledTimes(1);
  });

  it('re-reads the config each check so a removed tier becomes misconfigured', async () => {
    let text = YAML;
    const v = buildModelVerifier(baseDeps({ readConfig: () => text }));
    expect((await v.check()).reasoning.status).toBe('ok');
    text = YAML.replace('model_name: reasoning', 'model_name: gone');
    expect((await v.check({ force: true })).reasoning.status).toBe('misconfigured');
  });

  it('degrades every tier when the config cannot be read', async () => {
    const r = await buildModelVerifier(baseDeps({ readConfig: () => { throw new Error('ENOENT'); } })).check();
    expect(r.fast.status).toBe('degraded');
    expect(r.fast.detail).toContain('ENOENT');
  });
});

describe('startModelVerification', () => {
  it('does not await the check and logs one line per tier', async () => {
    const lines = [];
    let release;
    const verifier = { check: () => new Promise((r) => { release = () => r({
      fast: { status: 'ok', detail: 'reachable', checkedAt: NOW },
      reasoning: { status: 'degraded', detail: 'HTTP 401', checkedAt: NOW },
    }); }) };
    const p = startModelVerification(verifier, (l) => lines.push(l));
    expect(lines).toEqual([]);
    release();
    await p;
    expect(lines).toEqual([
      'agent-service: model fast: ok reachable',
      'agent-service: model reasoning: degraded HTTP 401',
    ]);
  });

  it('catches and logs an error instead of rejecting', async () => {
    const lines = [];
    await startModelVerification({ check: async () => { throw new Error('bad'); } }, (l) => lines.push(l));
    expect(lines).toEqual(['agent-service: model verification failed: bad']);
  });
});
