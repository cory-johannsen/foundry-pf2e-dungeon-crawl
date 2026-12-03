import { describe, it, expect, vi } from 'vitest';
import { fetchCombatDecision, fetchFlavorCustomization, fetchCombatCandidates, AgentServiceError } from '../scripts/agent-service-client.mjs';

function fakeFetch(status, body) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  });
}

describe('agent-service-client', () => {
  it('fetchCombatDecision POSTs the context to /v1/combat-decision with a bearer token', async () => {
    const fetchImpl = fakeFetch(200, { candidateId: 'endTurn', rationale: 'Nothing worth doing.' });
    const context = { self: {}, opponents: [], candidates: [{ id: 'endTurn' }], roundNumber: 1 };
    const result = await fetchCombatDecision({ baseUrl: 'https://agent.example', apiKey: 'k', context, fetchImpl });

    expect(result).toEqual({ candidateId: 'endTurn', rationale: 'Nothing worth doing.' });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://agent.example/v1/combat-decision');
    expect(options.headers.Authorization).toBe('Bearer k');
    expect(JSON.parse(options.body)).toEqual(context);
  });

  it('strips a trailing slash from baseUrl so the path has a single slash', async () => {
    const fetchImpl = fakeFetch(200, { candidateId: 'endTurn' });
    await fetchCombatDecision({ baseUrl: 'https://agent.example/', apiKey: 'k', context: {}, fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://agent.example/v1/combat-decision');
  });

  it('passes an AbortSignal so an unresponsive service times out instead of hanging', async () => {
    const fetchImpl = fakeFetch(200, { candidateId: 'endTurn' });
    await fetchCombatDecision({ baseUrl: 'https://agent.example', apiKey: 'k', context: {}, fetchImpl });
    expect(fetchImpl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('fetchCombatDecision throws with the response status and error on a non-ok response', async () => {
    const fetchImpl = fakeFetch(502, { error: 'provider call failed: boom' });
    await expect(
      fetchCombatDecision({ baseUrl: 'https://agent.example', apiKey: 'k', context: {}, fetchImpl })
    ).rejects.toThrow(/502.*boom/s);
  });

  it('fetchFlavorCustomization POSTs kind plus context to /v1/flavor-customization', async () => {
    const fetchImpl = fakeFetch(200, { name: 'The Weeping Door', description: 'Drips illusory blood.' });
    const result = await fetchFlavorCustomization({
      baseUrl: 'https://agent.example',
      apiKey: 'k',
      kind: 'trap',
      context: { actorId: 'a1' },
      fetchImpl
    });

    expect(result).toEqual({ name: 'The Weeping Door', description: 'Drips illusory blood.' });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://agent.example/v1/flavor-customization');
    expect(JSON.parse(options.body)).toEqual({ kind: 'trap', actorId: 'a1' });
  });
});

describe('fetchCombatCandidates', () => {
  it('posts context and vocabulary to /v1/combat-candidates with a bearer token', async () => {
    const fetchImpl = fakeFetch(200, { picks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' }] });
    const result = await fetchCombatCandidates({
      baseUrl: 'https://agent.example',
      apiKey: 'test-key',
      context: { self: {}, roundNumber: 1 },
      vocabulary: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }],
      fetchImpl
    });
    expect(result).toEqual({ picks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' }] });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://agent.example/v1/combat-candidates');
    expect(options.headers.Authorization).toBe('Bearer test-key');
    expect(JSON.parse(options.body)).toEqual({ self: {}, roundNumber: 1, vocabulary: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }] });
  });

  it("throws with the service's own error message on a non-ok response", async () => {
    const fetchImpl = fakeFetch(502, { error: 'boom' });
    await expect(
      fetchCombatCandidates({ baseUrl: 'https://agent.example', apiKey: 'k', context: {}, vocabulary: [], fetchImpl })
    ).rejects.toThrow(/\/v1\/combat-candidates failed \(502\): boom/);
  });
});

describe('fetchCombatDecision timeout override (#931)', () => {
  it('calls AbortSignal.timeout with the given timeoutMs, not the 35s default', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const fetchImpl = fakeFetch(200, { candidateId: 'x', rationale: null });
      await fetchCombatDecision({
        baseUrl: 'https://agent.example', apiKey: 'k',
        context: { candidates: [{ id: 'x', summary: 'x' }] }, fetchImpl, timeoutMs: 5000,
      });
      expect(spy).toHaveBeenCalledWith(5000);
      expect(spy).not.toHaveBeenCalledWith(35000);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps the existing 35s default when timeoutMs is omitted', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const fetchImpl = fakeFetch(200, { candidateId: 'x', rationale: null });
      await fetchCombatDecision({
        baseUrl: 'https://agent.example', apiKey: 'k',
        context: { candidates: [{ id: 'x', summary: 'x' }] }, fetchImpl,
      });
      expect(spy).toHaveBeenCalledWith(35000);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('fetchCombatCandidates timeout override (#1204)', () => {
  it('calls AbortSignal.timeout with the given timeoutMs', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const fetchImpl = fakeFetch(200, { picks: [] });
      await fetchCombatCandidates({
        baseUrl: 'https://agent.example', apiKey: 'k', context: {}, vocabulary: [], fetchImpl, timeoutMs: 20000,
      });
      expect(spy).toHaveBeenCalledWith(20000);
      expect(spy).not.toHaveBeenCalledWith(35000);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps the 35s default when timeoutMs is omitted', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const fetchImpl = fakeFetch(200, { picks: [] });
      await fetchCombatCandidates({
        baseUrl: 'https://agent.example', apiKey: 'k', context: {}, vocabulary: [], fetchImpl,
      });
      expect(spy).toHaveBeenCalledWith(35000);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('AgentServiceError typing (#1148)', () => {
  const args = (fetchImpl) => ({ baseUrl: 'https://a.example', apiKey: 'k', context: {}, vocabulary: [], fetchImpl });

  it('non-OK response -> http kind, status, serviceMessage, unchanged message', async () => {
    const err = await fetchCombatCandidates(args(fakeFetch(502, { error: 'boom' }))).catch((e) => e);
    expect(err).toBeInstanceOf(AgentServiceError);
    expect(err).toBeInstanceOf(Error);
    expect(err.kind).toBe('http');
    expect(err.status).toBe(502);
    expect(err.serviceMessage).toBe('boom');
    expect(err.message).toBe('agent-service-client: /v1/combat-candidates failed (502): boom');
  });

  it('non-OK without error field keeps the unknown error message', async () => {
    const err = await fetchCombatCandidates(args(fakeFetch(500, {}))).catch((e) => e);
    expect(err.kind).toBe('http');
    expect(err.message).toBe('agent-service-client: /v1/combat-candidates failed (500): unknown error');
  });

  it('TimeoutError rejection -> timeout kind, keeps cause and original text', async () => {
    const orig = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
    const err = await fetchCombatCandidates(args(vi.fn().mockRejectedValue(orig))).catch((e) => e);
    expect(err).toBeInstanceOf(AgentServiceError);
    expect(err.kind).toBe('timeout');
    expect(err.cause).toBe(orig);
    expect(err.message).toContain('The operation timed out');
  });

  it('fetch TypeError -> network kind', async () => {
    const orig = new TypeError('fetch failed');
    const err = await fetchCombatCandidates(args(vi.fn().mockRejectedValue(orig))).catch((e) => e);
    expect(err.kind).toBe('network');
    expect(err.cause).toBe(orig);
    expect(err.message).toContain('fetch failed');
  });

  it('non-JSON body -> malformed kind', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    const err = await fetchCombatCandidates(args(fetchImpl)).catch((e) => e);
    expect(err.kind).toBe('malformed');
    expect(err.message).toContain('Unexpected token');
  });

  it('decision and flavor endpoints inherit the typing', async () => {
    const e1 = await fetchCombatDecision({ baseUrl: 'https://a.example', apiKey: 'k', context: {}, fetchImpl: fakeFetch(500, { error: 'x' }) }).catch((e) => e);
    const e2 = await fetchFlavorCustomization({ baseUrl: 'https://a.example', apiKey: 'k', kind: 'k', context: {}, fetchImpl: vi.fn().mockRejectedValue(new TypeError('down')) }).catch((e) => e);
    expect(e1).toBeInstanceOf(AgentServiceError);
    expect(e2.kind).toBe('network');
  });
});
