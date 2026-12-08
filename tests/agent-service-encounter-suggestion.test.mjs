import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createServer } from '../tools/agent-service/server.mjs';
import { suggestEncounter } from '../tools/agent-service/encounter-suggestion.mjs';

vi.mock('../tools/agent-service/encounter-suggestion.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, suggestEncounter: vi.fn(actual.suggestEncounter) };
});

describe('POST /v1/encounter-suggestion', () => {
  let server;
  let baseUrl;
  const post = (body, key = 'test-key') =>
    fetch(`${baseUrl}/v1/encounter-suggestion`, {
      method: 'POST',
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

  beforeEach(async () => {
    suggestEncounter.mockReset();
    server = createServer({ apiKey: 'test-key' });
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('returns 401 without a bearer token', async () => {
    expect((await post({ text: 'goblins' }, null)).status).toBe(401);
  });

  it.each([[{}], [{ text: 5 }], [{ text: '   \n ' }]])('returns 400 for bad text %j', async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(suggestEncounter).not.toHaveBeenCalled();
  });

  it('returns 200 with the suggestion', async () => {
    const result = { traits: [{ value: 'goblin', reason: 'r' }], excludeTraits: [], environments: [], boss: null, difficulty: null };
    suggestEncounter.mockResolvedValue(result);
    const res = await post({ text: 'Goblins in the cellar' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(result);
    expect(suggestEncounter.mock.calls[0][0]).toBe('Goblins in the cellar');
  });

  it('returns 502 with the message when generation throws', async () => {
    suggestEncounter.mockRejectedValue(new Error('upstream down'));
    const res = await post({ text: 'Goblins' });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'encounter-suggestion: generation failed: upstream down' });
  });
});

describe('suggestEncounter', () => {
  const actualFn = async (...a) => (await vi.importActual('../tools/agent-service/encounter-suggestion.mjs')).suggestEncounter(...a);
  const opts = (fetchImpl) => ({ baseUrl: 'http://x/v1', apiKey: 'k', timeoutMs: 1000, fetchImpl });
  const okResponse = (args) => ({
    ok: true,
    json: async () => ({ choices: [{ message: { tool_calls: [{ function: { arguments: args } }] } }] })
  });

  it('posts model fast with one forced suggest_encounter tool and parses the arguments', async () => {
    const answer = { traits: [], excludeTraits: [], environments: [], boss: null, difficulty: null };
    const fetchImpl = vi.fn().mockResolvedValue(okResponse(JSON.stringify(answer)));
    const out = await actualFn('Goblins attack', opts(fetchImpl));
    expect(out).toEqual(answer);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://x/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer k');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('fast');
    expect(body.tools).toHaveLength(1);
    expect(body.tools[0].function.name).toBe('suggest_encounter');
    expect(body.tool_choice).toEqual({ type: 'function', function: { name: 'suggest_encounter' } });
    expect(JSON.stringify(body.tools[0].function.parameters)).not.toMatch(/creature|loot|treasure/i);
    expect(JSON.stringify(body.messages)).toContain('Goblins attack');
  });

  it('throws on a non-2xx response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => 'busy' });
    await expect(actualFn('t', opts(fetchImpl))).rejects.toThrow(/encounter-suggestion: .*503/);
  });
  it('throws when there is no tool call', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: {} }] }) });
    await expect(actualFn('t', opts(fetchImpl))).rejects.toThrow(/encounter-suggestion: no suggest_encounter/);
  });
  it('throws on non-JSON arguments', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse('not json'));
    await expect(actualFn('t', opts(fetchImpl))).rejects.toThrow(/encounter-suggestion: .*not valid JSON/);
  });
});
