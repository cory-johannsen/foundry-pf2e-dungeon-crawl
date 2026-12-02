import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createServer } from '../tools/agent-service/server.mjs';
import { resolveProvider } from '../tools/agent-service/providers/index.mjs';
import { generateCombatCandidatesWithMeta } from '../tools/agent-service/candidate-generator.mjs';

// Wraps the real resolveProvider so every existing test (which relies on
// the real litellm.mjs decide() — see the 502 test's real-network-failure
// path below) keeps working unchanged, while individual tests can swap in
// a stub decide() via mockReturnValueOnce for a single call.
vi.mock('../tools/agent-service/providers/index.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    resolveProvider: vi.fn(actual.resolveProvider)
  };
});

// #909: same wrap-the-real-thing approach as resolveProvider above, so the
// /v1/combat-candidates tests can stub a single generator call without a
// real (or deliberately failing) litellm round trip.
vi.mock('../tools/agent-service/candidate-generator.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    generateCombatCandidatesWithMeta: vi.fn(actual.generateCombatCandidatesWithMeta)
  };
});

describe('agent-service server', () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    server = createServer({ apiKey: 'test-key' });
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('GET /v1/health returns 200 with no auth required', async () => {
    const res = await fetch(`${baseUrl}/v1/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ ok: true });
  });

  it('GET /v1/health includes Access-Control-Allow-Origin so a browser can read it', async () => {
    const res = await fetch(`${baseUrl}/v1/health`);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('answers a CORS preflight OPTIONS on a protected route with 204 and no auth required', async () => {
    const res = await fetch(`${baseUrl}/v1/combat-decision`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS');
    expect(res.headers.get('access-control-allow-headers')).toBe('Authorization, Content-Type');
  });

  it('includes Access-Control-Allow-Origin on error responses too (401, 404)', async () => {
    const unauthorized = await fetch(`${baseUrl}/v1/flavor-customization`, { method: 'POST', body: '{}' });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('access-control-allow-origin')).toBe('*');
    const notFound = await fetch(`${baseUrl}/v1/nonexistent`);
    expect(notFound.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('uses an explicit allowedOrigin instead of * when one is configured', async () => {
    const locked = createServer({ apiKey: 'test-key', allowedOrigin: 'https://foundry.example.com' });
    await new Promise((resolve) => locked.listen(0, resolve));
    try {
      const url = `http://127.0.0.1:${locked.address().port}`;
      const preflight = await fetch(`${url}/v1/flavor-customization`, { method: 'OPTIONS' });
      expect(preflight.headers.get('access-control-allow-origin')).toBe('https://foundry.example.com');
      const health = await fetch(`${url}/v1/health`);
      expect(health.headers.get('access-control-allow-origin')).toBe('https://foundry.example.com');
    } finally {
      await new Promise((resolve) => locked.close(resolve));
    }
  });

  it('rejects a protected route with 401 when the Authorization header is missing', async () => {
    const res = await fetch(`${baseUrl}/v1/combat-decision`, { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
  });

  it('rejects a protected route with 401 when the bearer token is wrong', async () => {
    const res = await fetch(`${baseUrl}/v1/combat-decision`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-key' },
      body: '{}'
    });
    expect(res.status).toBe(401);
  });

  it('returns 404 for an unknown route', async () => {
    const res = await fetch(`${baseUrl}/v1/nonexistent`);
    expect(res.status).toBe(404);
  });

  it('rejects a protected route with 401 when the bearer token has the wrong length', async () => {
    // Regression coverage for the constant-time compare: the length-check
    // short-circuit is a separate branch from timingSafeEqual and must
    // also reject (not throw, not crash the handler).
    const res = await fetch(`${baseUrl}/v1/combat-decision`, {
      method: 'POST',
      headers: { Authorization: 'Bearer short' },
      body: '{}'
    });
    expect(res.status).toBe(401);
  });

  it('returns a clean 400 instead of crashing when the request body stream errors on a protected route', async () => {
    // Exercises readBody's rejection path directly by invoking the
    // server's request listener with a fake req that emits 'error' after
    // auth succeeds, since reliably forcing a real socket-level stream
    // error through fetch()/undici is not straightforward in this setup.
    const [listener] = server.listeners('request');

    const req = new EventEmitter();
    req.method = 'POST';
    req.url = '/v1/combat-decision';
    req.headers = { authorization: 'Bearer test-key' };

    let statusCode;
    let responseBody = '';
    const res = {
      writeHead: (status) => {
        statusCode = status;
      },
      end: (chunk) => {
        responseBody = chunk;
      }
    };

    const handled = listener(req, res);
    req.emit('error', new Error('simulated socket error'));
    await handled;

    expect(statusCode).toBe(400);
    expect(JSON.parse(responseBody)).toEqual({ error: 'invalid JSON body' });
  });
});

describe('POST /v1/combat-decision', () => {
  let server;
  let baseUrl;
  const originalProvider = process.env.PF2EDC_AGENT_PROVIDER;
  const originalKey = process.env.LITELLM_API_KEY;

  beforeEach(async () => {
    process.env.PF2EDC_AGENT_PROVIDER = 'litellm';
    process.env.LITELLM_API_KEY = 'test-litellm-key';
    server = createServer({ apiKey: 'test-key' });
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (originalProvider === undefined) delete process.env.PF2EDC_AGENT_PROVIDER;
    else process.env.PF2EDC_AGENT_PROVIDER = originalProvider;
    if (originalKey === undefined) delete process.env.LITELLM_API_KEY;
    else process.env.LITELLM_API_KEY = originalKey;
  });

  it('returns 400 when candidates is missing', async () => {
    const res = await fetch(`${baseUrl}/v1/combat-decision`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ self: {}, opponents: [], roundNumber: 1 })
    });
    expect(res.status).toBe(400);
  });

  it('returns 502 with a clear error when the upstream provider fails', async () => {
    // No real litellm call happens in this test: PF2EDC_AGENT_PROVIDER
    // resolves to the real litellm.mjs decide(), which reads
    // LITELLM_API_KEY from the environment set in beforeEach and calls
    // the real http://litellm:4000/v1 endpoint via the real global
    // fetch — that call fails in this sandboxed test environment (no
    // network access / invalid key), which is exactly the failure path
    // this test wants to exercise: a real upstream failure surfacing as a
    // clean 502, not an unhandled rejection or a hung request.
    const res = await fetch(`${baseUrl}/v1/combat-decision`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        self: { name: 'Yamaraj', hp: 40, conditions: [] },
        opponents: [],
        candidates: [{ id: 'endTurn', summary: 'End turn' }],
        roundNumber: 1
      })
    });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBeTruthy();
  });

  it('returns 200 with the provider decision passed through unmodified', async () => {
    const stubDecide = vi.fn().mockResolvedValue({ candidateId: 'endTurn', rationale: 'test rationale' });
    resolveProvider.mockReturnValueOnce(stubDecide);

    const res = await fetch(`${baseUrl}/v1/combat-decision`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        self: { name: 'Yamaraj', hp: 40, conditions: [] },
        opponents: [],
        candidates: [{ id: 'endTurn', summary: 'End turn' }],
        roundNumber: 1
      })
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    // #952: candidateId/rationale pass through unmodified; the only addition
    // is the backward-compatible `meta` object.
    expect(body).toEqual({
      candidateId: 'endTurn',
      rationale: 'test rationale',
      meta: { provider: 'litellm', serverMs: expect.any(Number) },
    });
  });

  const decisionRequest = () =>
    fetch(`${baseUrl}/v1/combat-decision`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        self: { name: 'Yamaraj', hp: 40, conditions: [] },
        opponents: [],
        candidates: [{ id: 'endTurn', summary: 'End turn' }],
        roundNumber: 1
      })
    });

  it('adds the resolved provider name and the server-side wall time as meta (#952)', async () => {
    process.env.PF2EDC_AGENT_PROVIDER = 'openrouter';
    const stubDecide = vi.fn(
      () => new Promise((resolve) => setTimeout(() => resolve({ candidateId: 'endTurn', rationale: undefined }), 25))
    );
    resolveProvider.mockReturnValueOnce(stubDecide);

    const res = await decisionRequest();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.candidateId).toBe('endTurn');
    expect(body.meta.provider).toBe('openrouter');
    expect(body.meta.serverMs).toBeGreaterThanOrEqual(20);
  });

  it('merges provider/serverMs into a provider-supplied meta rather than overwriting it (#952)', async () => {
    const stubDecide = vi.fn().mockResolvedValue({
      candidateId: 'endTurn',
      rationale: 'r',
      meta: { model: 'openrouter/x', tier: 'fast', usage: { totalTokens: 10 }, provider: 'spoofed' }
    });
    resolveProvider.mockReturnValueOnce(stubDecide);

    const body = await (await decisionRequest()).json();

    expect(body.meta).toEqual({
      model: 'openrouter/x',
      tier: 'fast',
      usage: { totalTokens: 10 },
      provider: 'litellm',
      serverMs: expect.any(Number)
    });
  });

  it('ignores a malformed provider meta instead of failing the decision (#952)', async () => {
    const stubDecide = vi.fn().mockResolvedValue({ candidateId: 'endTurn', rationale: 'r', meta: 'nonsense' });
    resolveProvider.mockReturnValueOnce(stubDecide);

    const res = await decisionRequest();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meta).toEqual({ provider: 'litellm', serverMs: expect.any(Number) });
  });

  it('leaves the 502 error body unchanged (no meta) when the provider throws (#952)', async () => {
    const stubDecide = vi.fn().mockRejectedValue(new Error('upstream down'));
    resolveProvider.mockReturnValueOnce(stubDecide);

    const res = await decisionRequest();

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'combat-decision: provider call failed: upstream down' });
  });
});

describe('POST /v1/flavor-customization', () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    server = createServer({ apiKey: 'test-key' });
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('returns 400 when kind is missing', async () => {
    const res = await fetch(`${baseUrl}/v1/flavor-customization`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: 'a1' })
    });
    expect(res.status).toBe(400);
  });

  it('returns 400 for an unknown kind', async () => {
    const res = await fetch(`${baseUrl}/v1/flavor-customization`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'not-a-real-kind' })
    });
    expect(res.status).toBe(400);
  });
});

describe('POST /v1/combat-candidates', () => {
  let server;
  let baseUrl;
  const vocabulary = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }];

  function post(body, apiKey = 'test-key') {
    return fetch(`${baseUrl}/v1/combat-candidates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  }

  beforeEach(async () => {
    server = createServer({ apiKey: 'test-key' });
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('rejects a body with no vocabulary array', async () => {
    const res = await post({ context: {} });
    expect(res.status).toBe(400);
  });

  it('returns 401 without a valid bearer token', async () => {
    const res = await post({ vocabulary }, 'wrong-key');
    expect(res.status).toBe(401);
  });

  it('returns 200 with the generator result plus meta, splitting vocabulary from the rest of the body as context', async () => {
    const picks = { picks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' }] };
    const meta = { provider: 'litellm', model: 'reasoning', tier: 'reasoning', serverMs: 12 };
    generateCombatCandidatesWithMeta.mockResolvedValueOnce({ result: picks, meta });
    const res = await post({ self: { id: 'atk' }, roundNumber: 2, vocabulary });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...picks, meta });
    expect(generateCombatCandidatesWithMeta).toHaveBeenLastCalledWith({ self: { id: 'atk' }, roundNumber: 2 }, vocabulary);
  });

  it('returns 502 when the generator throws', async () => {
    generateCombatCandidatesWithMeta.mockRejectedValueOnce(new Error('boom'));
    const res = await post({ self: {}, vocabulary });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toMatch(/combat-candidates: generation failed: boom/);
    expect(body).not.toHaveProperty('meta');
  });

  it('puts the failure meta in the 502 body when the rejection carries one', async () => {
    const err = Object.assign(new Error('boom'), { meta: { provider: 'litellm', serverMs: 7 } });
    generateCombatCandidatesWithMeta.mockRejectedValueOnce(err);
    const res = await post({ self: {}, vocabulary });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toMatch(/boom/);
    expect(body.meta).toEqual({ provider: 'litellm', serverMs: 7 });
  });
});
