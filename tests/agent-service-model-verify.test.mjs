import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  readTierConfig,
  verifyModels,
  createLitellmProbe,
  createProviderProbe,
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

  it('names the unset api key env var and makes no probe call', async () => {
    const d = deps({ env: () => undefined });
    const r = await verifyModels(d);
    expect(r.fast.status).toBe('misconfigured');
    expect(r.fast.detail).toContain('OPENROUTER_API_KEY');
    expect(d.probe).not.toHaveBeenCalled();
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
