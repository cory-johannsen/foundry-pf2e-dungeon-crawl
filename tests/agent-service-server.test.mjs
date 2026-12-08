import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createServer } from '../tools/agent-service/server.mjs';
import { resolveProvider } from '../tools/agent-service/providers/index.mjs';
import { generateCombatCandidatesWithMeta } from '../tools/agent-service/candidate-generator.mjs';
import { generateCustomization } from '../tools/agent-service/customization-generator.mjs';
import http from 'node:http';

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

// #1206: same wrap-the-real-thing approach, so the request-log tests can stub
// a single customization call.
vi.mock('../tools/agent-service/customization-generator.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    generateCustomization: vi.fn(actual.generateCustomization)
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
    expect(body).toEqual({ ok: true, models: null });
  });

  describe('#1656 model verification on /v1/health', () => {
    const models = { fast: { status: 'degraded', detail: 'HTTP 401', checkedAt: 't' } };
    let vServer;
    let vUrl;
    let verifier;

    beforeEach(async () => {
      verifier = {
        get: vi.fn(() => models),
        check: vi.fn(async () => ({ fast: { status: 'ok', detail: 'reachable', checkedAt: 't2' } })),
      };
      vServer = createServer({ apiKey: 'test-key', log: () => {}, modelVerifier: verifier });
      await new Promise((resolve) => vServer.listen(0, resolve));
      vUrl = `http://127.0.0.1:${vServer.address().port}`;
    });

    afterEach(async () => {
      await new Promise((resolve) => vServer.close(resolve));
    });

    it('returns the cached models', async () => {
      const res = await fetch(`${vUrl}/v1/health`);
      expect(await res.json()).toEqual({ ok: true, models });
      expect(verifier.check).not.toHaveBeenCalled();
    });

    it('?recheck=1 forces a re-check and returns its result', async () => {
      const res = await fetch(`${vUrl}/v1/health?recheck=1`);
      expect(res.status).toBe(200);
      expect((await res.json()).models.fast.status).toBe('ok');
      expect(verifier.check).toHaveBeenCalledWith({ force: true });
    });

    it('still answers ok if the verifier throws', async () => {
      verifier.get.mockImplementation(() => { throw new Error('x'); });
      verifier.check.mockRejectedValue(new Error('y'));
      const plain = await fetch(`${vUrl}/v1/health`);
      expect(await plain.json()).toEqual({ ok: true, models: null });
      const re = await fetch(`${vUrl}/v1/health?recheck=1`);
      expect(await re.json()).toEqual({ ok: true, models: null });
    });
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

// #1206: exactly one key=value log line per request, never any secret/body/error text.
describe('agent-service request log (#1206)', () => {
  const KEY = 'SECRET-BEARER-KEY-123';
  const BODY_MARKER = 'REQUEST-BODY-MARKER-XYZ';
  const ERR_MARKER = 'ERROR-BODY-MARKER-QRS';
  const FORBIDDEN = [KEY, BODY_MARKER, ERR_MARKER, 'Bearer', 'Authorization', 'rationale', 'prompt'];
  let server;
  let baseUrl;
  let lines;
  const originalProvider = process.env.PF2EDC_AGENT_PROVIDER;

  beforeEach(async () => {
    process.env.PF2EDC_AGENT_PROVIDER = 'litellm';
    lines = [];
    server = createServer({ apiKey: KEY, log: (line) => lines.push(line) });
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    if (originalProvider === undefined) delete process.env.PF2EDC_AGENT_PROVIDER;
    else process.env.PF2EDC_AGENT_PROVIDER = originalProvider;
  });

  const post = (path, body, token = KEY) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
  const decisionBody = { note: BODY_MARKER, self: {}, opponents: [], candidates: [{ id: 'endTurn', summary: BODY_MARKER }], roundNumber: 1 };
  const oneLine = async () => {
    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 30));
    expect(lines).toHaveLength(1);
    expect(lines[0].split('\n')).toHaveLength(1);
    for (const bad of FORBIDDEN) expect(lines[0]).not.toContain(bad);
    return lines[0];
  };

  it('logs one ok line for a decision, with provider and upstreamMs from meta', async () => {
    resolveProvider.mockReturnValueOnce(async () => ({
      candidateId: 'endTurn', rationale: 'rationale text',
      meta: { model: 'fast', tier: 'quick', usage: { total_tokens: 99 }, cost: 0.5 }
    }));
    const res = await post('/v1/combat-decision', decisionBody);
    expect(res.status).toBe(200);
    const line = await oneLine();
    expect(line).toMatch(/^agent-service: POST \/v1\/combat-decision status=200 ms=\d+ upstreamMs=\d+ provider=litellm tier=quick model=fast outcome=ok$/);
    expect(line).not.toMatch(/usage|cost|token/i);
  });

  it('logs one ok line for candidates with provider/tier/model/upstreamMs from meta', async () => {
    generateCombatCandidatesWithMeta.mockResolvedValueOnce({
      result: { picks: [{ rationale: 'rationale text' }] },
      meta: { provider: 'litellm', model: 'reasoning', tier: 'reasoning', serverMs: 18102 }
    });
    const res = await post('/v1/combat-candidates', { vocabulary: [{ slug: BODY_MARKER }] });
    expect(res.status).toBe(200);
    const line = await oneLine();
    expect(line).toMatch(/^agent-service: POST \/v1\/combat-candidates status=200 ms=\d+ upstreamMs=18102 provider=litellm tier=reasoning model=reasoning outcome=ok$/);
  });

  it('logs upstream-error with only the parsed status when the error text holds the bearer key and bodies', async () => {
    resolveProvider.mockReturnValueOnce(async () => {
      throw new Error(`litellm: request failed (429): ${ERR_MARKER} Bearer ${KEY} prompt ${BODY_MARKER}`);
    });
    const res = await post('/v1/combat-decision', decisionBody);
    expect(res.status).toBe(502);
    const line = await oneLine();
    expect(line).toMatch(/^agent-service: POST \/v1\/combat-decision status=502 ms=\d+ provider=litellm upstreamStatus=429 outcome=upstream-error$/);
  });

  it('logs upstream-timeout for a TimeoutError on candidates, using err.meta', async () => {
    const err = new Error(`request failed (502): ${ERR_MARKER} ${KEY}`);
    err.name = 'TimeoutError';
    err.meta = { provider: 'litellm', serverMs: 30004 };
    generateCombatCandidatesWithMeta.mockRejectedValueOnce(err);
    const res = await post('/v1/combat-candidates', { vocabulary: [{ slug: 'x' }] });
    expect(res.status).toBe(502);
    const line = await oneLine();
    expect(line).toMatch(/^agent-service: POST \/v1\/combat-candidates status=502 ms=\d+ upstreamMs=30004 provider=litellm upstreamStatus=502 outcome=upstream-timeout$/);
  });

  it('logs one line for customization success and failure', async () => {
    generateCustomization.mockResolvedValueOnce({ name: BODY_MARKER });
    expect((await post('/v1/flavor-customization', { kind: 'trap' })).status).toBe(200);
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    expect(lines[0]).toMatch(/^agent-service: POST \/v1\/flavor-customization status=200 ms=\d+ outcome=ok$/);
    lines.length = 0;
    const err = new Error(`request failed (503): ${ERR_MARKER} ${KEY}`);
    generateCustomization.mockRejectedValueOnce(err);
    expect((await post('/v1/flavor-customization', { kind: 'trap' })).status).toBe(502);
    const line = await oneLine();
    expect(line).toMatch(/^agent-service: POST \/v1\/flavor-customization status=502 ms=\d+ upstreamStatus=503 outcome=upstream-error$/);
  });

  it('logs one line when the provider cannot be resolved (500 before any provider call)', async () => {
    resolveProvider.mockImplementationOnce(() => { throw new Error(`no provider ${ERR_MARKER} ${KEY}`); });
    const res = await post('/v1/combat-decision', decisionBody);
    expect(res.status).toBe(500);
    const line = await oneLine();
    expect(line).toMatch(/^agent-service: POST \/v1\/combat-decision status=500 ms=\d+ outcome=upstream-error$/);
  });

  it('logs one invalid line for 400 (missing candidates), 400 (bad JSON), 401 and 404', async () => {
    const cases = [
      [() => post('/v1/combat-decision', { note: BODY_MARKER }), /POST \/v1\/combat-decision status=400 ms=\d+ outcome=invalid$/],
      [() => post('/v1/combat-decision', `{ not json ${BODY_MARKER}`), /POST \/v1\/combat-decision status=400 ms=\d+ outcome=invalid$/],
      [() => post('/v1/combat-decision', decisionBody, 'wrong-token-ABC'), /POST \/v1\/combat-decision status=401 ms=\d+ outcome=invalid$/],
      [() => fetch(`${baseUrl}/v1/nope?x=${KEY}`), /GET \/v1\/nope status=404 ms=\d+ outcome=invalid$/]
    ];
    for (const [run, pattern] of cases) {
      lines.length = 0;
      await run();
      const line = await oneLine();
      expect(line).toMatch(pattern);
      expect(line).not.toContain('wrong-token-ABC');
    }
  });

  it('logs one ok line for GET /v1/health', async () => {
    await fetch(`${baseUrl}/v1/health`);
    const line = await oneLine();
    expect(line).toMatch(/^agent-service: GET \/v1\/health status=200 ms=\d+ outcome=ok$/);
  });

  it('logs nothing for a CORS preflight OPTIONS', async () => {
    const res = await fetch(`${baseUrl}/v1/combat-decision`, { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    await new Promise((r) => setTimeout(r, 50));
    expect(lines).toEqual([]);
  });

  it('logs one client-abort line (status -) when the client hangs up mid-request, and no second line later', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    resolveProvider.mockReturnValueOnce(async () => {
      await gate;
      return { candidateId: 'endTurn', rationale: 'rationale text' };
    });
    const payload = JSON.stringify(decisionBody);
    const clientReq = http.request(`${baseUrl}/v1/combat-decision`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    });
    clientReq.on('error', () => {});
    clientReq.end(payload);
    await new Promise((r) => setTimeout(r, 100));
    clientReq.destroy();
    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(0));
    release();
    await new Promise((r) => setTimeout(r, 100));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^agent-service: POST \/v1\/combat-decision status=- ms=\d+ outcome=client-abort$/);
    for (const bad of FORBIDDEN) expect(lines[0]).not.toContain(bad);
  });

  it('writes one line even when both finish and close fire (never two)', async () => {
    await post('/v1/combat-candidates', { vocabulary: 'not-an-array' });
    await new Promise((r) => setTimeout(r, 100));
    expect(lines).toHaveLength(1);
  });

  it('a throwing log function never changes the response', async () => {
    const noisy = createServer({ apiKey: KEY, log: () => { throw new Error('log sink down'); } });
    await new Promise((resolve) => noisy.listen(0, resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${noisy.address().port}/v1/health`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, models: null });
      const missing = await fetch(`http://127.0.0.1:${noisy.address().port}/v1/nope`);
      expect(missing.status).toBe(404);
    } finally {
      noisy.closeAllConnections?.();
      await new Promise((resolve) => noisy.close(resolve));
    }
  });

  it('defaults log to console.log', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const def = createServer({ apiKey: KEY });
    await new Promise((resolve) => def.listen(0, resolve));
    try {
      await fetch(`http://127.0.0.1:${def.address().port}/v1/health`);
      await vi.waitFor(() => expect(spy).toHaveBeenCalledWith(expect.stringMatching(/^agent-service: GET \/v1\/health status=200 /)));
    } finally {
      spy.mockRestore();
      def.closeAllConnections?.();
      await new Promise((resolve) => def.close(resolve));
    }
  });
});
